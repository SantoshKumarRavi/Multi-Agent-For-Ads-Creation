import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import sharp from 'sharp';
import { Client, handle_file } from '@gradio/client';
import { download } from './network.js';
import { checked, estimateCost, AmbiguousCall, BeforeSubmissionError, DownloadPending, ProviderBusy, ProviderError, delay, type Calls } from './calls.js';
import { reportProgress } from './progress.js';
import type { CallContext } from './calls.js';
import { Storage } from './storage.js';
import type { Config } from './config.js';
import type { Database } from './database.js';
import type { Budget } from './budget.js';
import type { Agents } from './agents.js';
import { providerQuotas, quotaIsExhausted } from './quotas.js';
import { falModel, falVideo, type VideoModel } from './video-models.js';
import { productMotionPrompt } from './prompts.js';

class VideoQuotaExhausted extends ProviderError {
  constructor() { super('Hugging Face reports no available ZeroGPU capacity. Using motion from the original photo.', 409); }
}

// Promise-based FFmpeg/FFprobe runner; argument arrays avoid shell interpolation of paths and user content.
const run = promisify(execFile);
// Escape paths used inside FFmpeg filter syntax (separate from shell escaping; commands use execFile arrays).
const quote = (p: string) => p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
// Format seconds as an FFmpeg subtitle timestamp with centisecond precision.
const stamp = (s: number) => { const cs = Math.max(0,Math.round(s*100)); return `${Math.floor(cs/360000)}:${String(Math.floor(cs/6000)%60).padStart(2,'0')}:${String(Math.floor(cs/100)%60).padStart(2,'0')}.${String(cs%100).padStart(2,'0')}`; };
// Media adapter instantiated by main.ts; owns image, video, voice, caption, storage, and FFmpeg operations.
export class Media {
  readonly storage: Storage;
  // Construct the media pipeline with its provider, budget, database, and storage dependencies.
  constructor(private c: Config, private db: Database, private calls: Calls, private budget: Budget, private agents: Agents) { this.storage=new Storage(c); }
  // Return/create an isolated working folder; cloud-backed media uses a temporary local render cache.
  async folder(tenant: string, reel: string) { const dir = path.join(this.storage.enabled ? path.join(os.tmpdir(),'grapes-media') : this.c.MEDIA_DIR, tenant, reel); await mkdir(dir,{recursive:true}); return dir; }
  // Resolve a legacy/local DB path and reject relative traversal outside the configured media directory.
  resolveAssetPath(storedPath: string) {
    if (path.isAbsolute(storedPath)) return path.resolve(storedPath);
    const root = path.resolve(this.c.MEDIA_DIR);
    const resolved = path.resolve(root, storedPath);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) throw new Error('Invalid stored media path');
    return resolved;
  }
  // Turn a local or supabase:// reference into a local path for HTTP streaming and FFmpeg.
  async materialize(storedPath: string) {
    if (!storedPath.startsWith('supabase://')) return this.resolveAssetPath(storedPath);
    if (!this.storage.enabled) throw new Error('Supabase Storage is not configured');
    const key=storedPath.slice('supabase://'.length);
    if (!/^[a-zA-Z0-9_./-]+$/.test(key) || key.split('/').includes('..')) throw new Error('Invalid stored media key');
    const file=path.join(os.tmpdir(),'grapes-media',...key.split('/'));
    if (!(await stat(file).catch(()=>null))?.size) {
      const bytes=await this.storage.download(key);
      await mkdir(path.dirname(file),{recursive:true});
      const temporary=file+'.'+randomUUID()+'.part';
      await writeFile(temporary,bytes);
      await rename(temporary,file);
    }
    return file;
  }
  // Persist bytes/cloud key, checksum, ownership, kind, and metadata; return the database asset ID.
  async asset(tenant: string, reel: string, shot: string | null, kind: string, file: string, metadata: object = {}) {
    const bytes = await readFile(file); const id = randomUUID();
    const key=`${tenant}/${reel}/${id}${path.extname(file)}`;
    if (this.storage.enabled) await this.storage.upload(key,bytes,kind==='source'?'image/jpeg':'video/mp4');
    const stored=this.storage.enabled?'supabase://'+key:path.relative(this.c.MEDIA_DIR,file).split(path.sep).join('/');
    await this.db.query('INSERT INTO assets(id,tenant_id,reel_id,shot_id,kind,path,checksum,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [id,tenant,reel,shot,kind,stored,createHash('sha256').update(bytes).digest('hex'),JSON.stringify(metadata)]);
    return id;
  }
  // Startup migration ensures a private bucket and moves local assets/recoverable generated clips into it.
  async migrateExistingAssets() {
    if (!this.storage.enabled) return;
    await this.storage.ensureBucket();
    const assets=await this.db.query("SELECT id,tenant_id,reel_id,shot_id,kind,path FROM assets WHERE path NOT LIKE 'supabase://%'");
    for (const asset of assets) {
      try {
        const file=this.resolveAssetPath(asset.path),bytes=await readFile(file);
        const key=`${asset.tenant_id}/${asset.reel_id}/${asset.id}${path.extname(file)}`;
        await this.storage.upload(key,bytes,asset.kind==='source'?'image/jpeg':'video/mp4');
        await this.db.query('UPDATE assets SET path=$1 WHERE id=$2 AND path=$3',['supabase://'+key,asset.id,asset.path]);
      } catch(error) { console.warn(`Storage migration skipped an unavailable asset (${asset.id}): ${(error as Error).message}`); }
    }
    const calls=await this.db.query("SELECT id,tenant_id,call_key,response FROM ai_calls WHERE operation='image_to_video' AND status='succeeded' AND response->>'path' IS NOT NULL AND response->>'path' NOT LIKE 'supabase://%'");
    for (const call of calls) {
      try {
        const shot=call.call_key.split(':')[1];
        const [stored]=await this.db.query(`SELECT g.path,src.path AS source_path FROM assets g
          JOIN assets src ON src.tenant_id=g.tenant_id AND src.reel_id=g.reel_id AND src.kind='source'
          WHERE g.tenant_id=$1 AND g.shot_id=$2 AND g.kind='generated' ORDER BY g.created_at DESC LIMIT 1`,[call.tenant_id,shot]);
        if(stored) {
          await this.db.query(`UPDATE ai_calls SET response=jsonb_set(jsonb_set(response,'{path}',$1,true),'{source_image}',$2,true) WHERE id=$3`,[JSON.stringify(stored.path),JSON.stringify(stored.source_path),call.id]);
          continue;
        }
        const file=String(call.response.path),bytes=await readFile(file);
        const key=`${call.tenant_id}/${path.basename(path.dirname(file))}/${shot}-generated.mp4`;
        await this.storage.upload(key,bytes,'video/mp4');
        const response={...call.response,path:'supabase://'+key};
        await this.db.query('UPDATE ai_calls SET response=$1 WHERE id=$2',[JSON.stringify(response),call.id]);
      } catch(error) { console.warn(`Storage migration skipped an unavailable generated clip (${call.id}): ${(error as Error).message}`); }
    }
    await this.db.query(`UPDATE ai_calls c SET response=jsonb_set(c.response,'{source_image}',to_jsonb(src.path),true)
      FROM shots s JOIN assets src ON src.tenant_id=s.tenant_id AND src.reel_id=s.reel_id AND src.kind='source'
      WHERE c.tenant_id=s.tenant_id AND c.call_key LIKE c.tenant_id || ':' || s.id || ':i2v:%'
      AND c.operation='image_to_video' AND c.response->>'source_image' IS NOT NULL
      AND c.response->>'source_image' NOT LIKE 'supabase://%'`);
  }
  // Reuse or safely download/normalize the catalog photo used by I2V generation and identity critique.
  async source(tenant: string, reel: string, product: any) {
    const [old] = await this.db.query("SELECT * FROM assets WHERE tenant_id=$1 AND reel_id=$2 AND kind='source' ORDER BY created_at DESC LIMIT 1",[tenant,reel]);
    if (old) return this.materialize(old.path);
    const bytes = await download(product.image_url, 15 * 1024 * 1024);
    const file = path.join(await this.folder(tenant,reel),'source.jpg');
    await sharp(bytes,{limitInputPixels: 40000000}).rotate().flatten({background:'#fff'}).jpeg().toFile(file);
    await this.asset(tenant,reel,null,'source',file,{ source_url: product.image_url });
    return file;
  }
  // Still-photo fallback animation; tracked as cheap_motion so it is never counted as genuine I2V.
  async cheap(source: string, output: string, duration: number) {
    const { RENDER_WIDTH:w, RENDER_HEIGHT:h, RENDER_FPS:fps } = this.c;
    await run(this.c.FFMPEG_PATH,['-y','-loop','1','-i',source,'-vf',`scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=0xf0f1eb,zoompan=z='min(zoom+0.00015,1.035)':d=${duration*fps}:s=${w}x${h}:fps=${fps},format=yuv420p`,'-t',String(duration),'-an','-c:v','libx264','-preset','veryfast',output],{ timeout: 240000, maxBuffer: 1024*1024 });
  }
  // Reserve budget, submit the original image to Gradio, record the provider call, then download its clip.
  // Unknown post-submission outcomes are handled conservatively to avoid silently duplicating generations.
  async genuine(tenant: string, reel: string, shot: any, source: string, retry: number, videoModel: VideoModel = 'huggingface',context?:CallContext) {
    const reservation = `${shot.id}:i2v:${retry}`;
    await reportProgress(this.db,tenant,shot.id,'budget','Checking available video budget and provider capacity.');
    const fal = falModel(videoModel);
    const seconds = fal?.seconds ?? this.c.I2V_MAX_SECONDS;
    const reserved = await this.budget.reserve(tenant,reservation,seconds);
    if (!reserved) {
      const [previous]=await this.db.query('SELECT status FROM reservations WHERE id=$1 AND tenant_id=$2',[reservation,tenant]);
      if(previous?.status==='released') throw new AmbiguousCall('This attempt was rejected and its reservation was released. Start a fresh generation to try again.');
      const limits = await this.budget.snapshot(tenant);
      const insufficient=limits.some(b=>b.remaining_seconds<seconds || b.remaining_credits<this.c.I2V_CREDITS_PER_CALL);
      // A cap that is already fully consumed or reserved will not free itself by waiting: fall back
      // to cheap motion instead of requeueing forever. Only provider-capacity waits are retried.
      if(insufficient) throw new Error('Insufficient available application video budget. Using cheap motion.');
      throw new ProviderBusy('Waiting for a video generation slot. This shot stays queued and will retry automatically.');
    }
    const output = path.join(await this.folder(tenant,reel),`${shot.id}-i2v-${retry}.mp4`);
    const prompt = productMotionPrompt(shot.plan.visual, shot.decision?.fresh_generation ? shot.comment : undefined);
    const promptHash=createHash('sha256').update(prompt).digest('hex');
    const slotHeartbeat=setInterval(()=>{void this.budget.keepProviderSlot(reservation).catch(()=>{});},15000);
    try {
      const result = await this.calls.run({ tenant, key: reservation, provider: fal ? 'fal' : 'huggingface', model: fal?.endpoint ?? this.c.HF_SPACE_ID,
        operation:'image_to_video', resumeSubmitted: !!fal,
        inputUnits:{video_seconds_upper_bound:seconds,credits_upper_bound:this.c.I2V_CREDITS_PER_CALL},promptVersion:`sha256:${promptHash.slice(0,16)}`,context:{...context,reelId:reel,shotId:shot.id,shotVersion:shot.version,graphNode:'image_to_video',agentName:'video_prompt',promptHash} }, async (_attempt, context) => {
        if (fal && (videoModel === 'kling' || videoModel === 'veo')) {
          await reportProgress(this.db,tenant,shot.id,'generation',`Checking ${fal.label} video generation.`);
          const request = await falVideo(this.c,videoModel,source,prompt,context);
          return { value: { url: request.url, path: output, provider: fal.endpoint, source_image: source },
            requestId: request.requestId, outputUnits: { video_seconds_upper_bound: seconds } };
        }
        if (this.c.HF_TOKEN) {
          const [quota] = await providerQuotas(this.db,this.c,true);
          if (quotaIsExhausted(quota)) throw new VideoQuotaExhausted();
        }
        await reportProgress(this.db,tenant,shot.id,'connecting','Connecting to Hugging Face before submitting generation.');
        let client:Client;
        try {
          client = await Client.connect(this.c.HF_SPACE_ID, { token: this.c.HF_TOKEN ? this.c.HF_TOKEN as `hf_${string}` : undefined });
        } catch {
          throw new BeforeSubmissionError('Hugging Face connection failed before generation was submitted. No generation was requested.');
        }
        const bytes = await readFile(source);
        const image = handle_file(new Blob([bytes], {type:'image/jpeg'}));
        const substitute = (v: any): any => v === '$image' ? image : v === '$prompt' ? prompt : v === '$seed' ? Math.floor(Math.random()*2147483647) : Array.isArray(v) ? v.map(substitute) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k,x]) => [k,substitute(x)])) : v;
        const data = substitute(JSON.parse(this.c.HF_INPUT_TEMPLATE));
        await reportProgress(this.db,tenant,shot.id,'generation','Submitting the original product photo for Hugging Face generation.');
        const started=Date.now();
        const progressTimer=setInterval(()=>{void reportProgress(this.db,tenant,shot.id,'generation',`Hugging Face is generating product motion · ${Math.floor((Date.now()-started)/1000)} seconds elapsed.`).catch(()=>{});},10000);
        let timeoutTimer:NodeJS.Timeout|undefined;
        const response=await Promise.race([
          client.predict(this.c.HF_GRADIO_API_NAME as `/${string}`,data).then((result:any)=>result.data),
          new Promise<never>((_,reject)=>{timeoutTimer=setTimeout(()=>reject(new Error('Image-to-video provider timed out after submission')),this.c.PROVIDER_TIMEOUT_MS);}),
        ]).finally(()=>{clearInterval(progressTimer);if(timeoutTimer)clearTimeout(timeoutTimer);client.close();});
        let video: any = response;
        for (const part of JSON.parse(this.c.HF_OUTPUT_PATH)) video = video?.[part];
        const url = typeof video === 'string' ? video : video?.url;
        if (!url) throw new Error('Space output did not contain a video URL');
        const parsed = new URL(url);
        if (parsed.origin !== new URL(this.c.HF_SPACE_URL).origin && !parsed.hostname.endsWith('.hf.space') && !parsed.hostname.endsWith('.huggingface.co')) throw new Error('Untrusted provider video URL');
        return { value: { url, path: output, provider: this.c.HF_SPACE_ID, source_image: source }, outputUnits: { video_seconds_upper_bound:this.c.I2V_MAX_SECONDS } };
      });
      await this.budget.settle(reservation);
      if (result.path.startsWith('supabase://')) return this.materialize(result.path);
      if (!(await stat(result.path).catch(()=>null))?.size) {
        if (!('url' in result) || typeof result.url !== 'string') throw new DownloadPending('The generated clip has no saved download URL. A new generation is required.');
        await this.downloadGenerated(tenant,shot.id,result.url,result.path);
      }
      if (this.storage.enabled) {
        const [saved] = await this.db.query(`SELECT id FROM assets WHERE tenant_id=$1
          AND shot_id=$2 AND kind='generated' AND metadata->>'reservation'=$3 LIMIT 1`,[tenant,shot.id,reservation]);
        const asset = saved?.id ?? await this.asset(tenant,reel,shot.id,'generated',result.path,{ reservation });
        await this.db.query(`UPDATE ai_calls c SET response=jsonb_set(jsonb_set(c.response,'{path}',to_jsonb(a.path),true),'{source_image}',to_jsonb(src.path),true)
          FROM assets a JOIN assets src ON src.tenant_id=a.tenant_id AND src.reel_id=a.reel_id AND src.kind='source'
          WHERE a.tenant_id=$1 AND a.id=$2 AND c.tenant_id=$1 AND c.operation='image_to_video' AND c.response IS NOT NULL
          AND c.call_key LIKE $1 || ':' || $3 || ':%'`,[tenant,asset,reservation]);
      }
      return result.path;
    } catch (error) {
      // Gradio submission can succeed before an error or disconnect. Hold or consume the reservation conservatively.
      if (!(error instanceof AmbiguousCall || (fal && (error instanceof ProviderBusy || error instanceof DownloadPending)))) await this.budget.settle(reservation,error instanceof VideoQuotaExhausted || error instanceof BeforeSubmissionError || (error instanceof ProviderError && error.status===429));
      throw error;
    } finally { clearInterval(slotHeartbeat); }
  }
  // Retry only clip transfer, not generation; the saved provider URL allows download-only recovery.
  async downloadGenerated(tenant: string, shot: string, url: string, output: string) {
    for (let attempt=1;attempt<=3;attempt++) {
      await reportProgress(this.db,tenant,shot,'download',`Downloading the generated video · attempt ${attempt} of 3. The saved generation will be reused if the transfer fails.`);
      try {
        const bytes=await download(url,100*1024*1024,0,attempt-1,240000);
        if (!bytes.length) throw new Error('Provider returned an empty video');
        await writeFile(output+'.part',bytes);
        await rename(output+'.part',output);
        return;
      } catch {
        if (attempt<3) await delay(1500*attempt);
      }
    }
    throw new DownloadPending('Video generation finished, but its download failed after three attempts. Retry resumes the saved download.');
  }
  // Sample three video frames and compare them, with the source photo, through the Critic agent.
  async critic(tenant: string, reel: string, shot: any, product: any, source: string, video: string, attempt: number, model?: string,context?:CallContext) {
    const dir = await this.folder(tenant,reel);
    const frames: Buffer[] = [await readFile(source)];
    const probe=await run(this.c.FFPROBE_PATH,['-v','error','-show_entries','format=duration','-of','json',video],{timeout:30000});
    const duration=Number(JSON.parse(probe.stdout).format.duration);
    if (!Number.isFinite(duration)||duration<=0) throw new Error('Provider returned an invalid video duration');
    for (let i=0;i<3;i++) {
      const file = path.join(dir,`${shot.id}-frame-${attempt}-${i}.jpg`);
      await run(this.c.FFMPEG_PATH,['-y','-ss',String(duration*(i+1)/4),'-i',video,'-frames:v','1','-vf','scale=640:-2',file],{timeout:60000,maxBuffer:1024*1024});
      frames.push(await readFile(file));
    }
    return this.agents.critic(tenant,`${shot.id}:critic:${attempt}`,{title:product.title},frames,model,{...context,reelId:reel,shotId:shot.id,shotVersion:shot.version,graphNode:'critic'});
  }
  // Generate narration with Piper or ElevenLabs, then get Groq Whisper word timings for captions.
  async voice(tenant: string, reel: string, shot: any,context?:CallContext) {
    await reportProgress(this.db,tenant,shot.id,'voice','Creating the voice-over for this shot.');
    const dir = await this.folder(tenant,reel); const audio = path.join(dir,`${shot.id}-voice.wav`);
    const transcript = path.join(dir,`${shot.id}-words.json`);
    if (this.c.TTS_PROVIDER === 'piper') {
      const piperStarted = Date.now();
      await new Promise<void>((resolve,reject) => {
        const process = spawn(this.c.PIPER_EXECUTABLE,['--model',this.c.PIPER_MODEL_PATH,'--output_file',audio],{stdio:['pipe','ignore','pipe']});
        let stderr = ''; process.stderr.on('data',data => { stderr += String(data).slice(0,4096); });
        const timer = setTimeout(() => process.kill(),60000);
        process.on('error',error => { clearTimeout(timer); reject(error); });
        process.on('close',code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error('Piper failed: '+stderr)); });
        process.stdin.end(shot.plan.voiceOver);
      });
      // Piper runs locally (no provider HTTP call), but it is still a model invocation: record it
      // in the AI call ledger with model, units, latency and a $0 local cost so the log is complete.
      const cost = estimateCost('piper', { characters: shot.plan.voiceOver.length });
      await this.db.query(`INSERT INTO ai_calls(id,tenant_id,call_key,provider,model,operation,prompt_version,status,attempt,input_units,output_units,duration_ms,cost_usd,cost_source,run_id,job_id,batch_id,reel_id,shot_id,shot_version,graph_node) VALUES($1,$2,$3,'piper',$4,'text_to_speech','unversioned','succeeded',1,$5,'{}',$6,$7,$8,$9,$10,$11,$12,$13,$14,'voice') ON CONFLICT(call_key) DO NOTHING`,
        [randomUUID(),tenant,`${tenant}:${shot.id}:piper-tts:1`,path.basename(this.c.PIPER_MODEL_PATH||'piper'),JSON.stringify({characters:shot.plan.voiceOver.length}),Date.now()-piperStarted,cost.usd,cost.source,context?.runId||null,context?.jobId||null,context?.batchId||null,reel,shot.id,shot.version]);
    } else {
      const encoded = await this.calls.run({tenant,key:`${shot.id}:tts`,provider:'elevenlabs',model:this.c.ELEVENLABS_MODEL_ID,operation:'text_to_speech',inputUnits:{characters:shot.plan.voiceOver.length},context:{...context,reelId:reel,shotId:shot.id,shotVersion:shot.version,graphNode:'voice'}},async()=>{
        const r = await checked(await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(this.c.ELEVENLABS_VOICE_ID)}`,{method:'POST',headers:{'xi-api-key':this.c.ELEVENLABS_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({text:shot.plan.voiceOver,model_id:this.c.ELEVENLABS_MODEL_ID}),signal:AbortSignal.timeout(60000)}));
        return {value:Buffer.from(await r.arrayBuffer()).toString('base64')};
      });
      const mp3 = path.join(dir,`${shot.id}-voice.mp3`); await writeFile(mp3,Buffer.from(encoded,'base64'));
      await run(this.c.FFMPEG_PATH,['-y','-i',mp3,'-ac','1','-ar','44100',audio],{timeout:60000,maxBuffer:1024*1024});
    }
    await reportProgress(this.db,tenant,shot.id,'captions','Aligning spoken words with captions using Groq.');
    const words = await this.calls.run({tenant,key:`${shot.id}:whisper`,provider:'groq',model:this.c.GROQ_WHISPER_MODEL,operation:'transcription',inputUnits:{audio_bytes:(await readFile(audio)).length},context:{...context,reelId:reel,shotId:shot.id,shotVersion:shot.version,graphNode:'transcription'}},async()=>{
      const form = new FormData(); form.append('file',new Blob([await readFile(audio)],{type:'audio/wav'}),'voice.wav');
      form.append('model',this.c.GROQ_WHISPER_MODEL); form.append('response_format','verbose_json'); form.append('timestamp_granularities[]','word');
      const r = await checked(await fetch('https://api.groq.com/openai/v1/audio/transcriptions',{method:'POST',headers:{Authorization:`Bearer ${this.c.GROQ_API_KEY}`},body:form,signal:AbortSignal.timeout(60000)}));
      const data: any = await r.json(); if (!Array.isArray(data.words) || !data.words.length) throw new Error('Transcription returned no word timings');
      return {value:data.words,outputUnits:{audio_seconds:data.duration ?? null}};
    });
    await writeFile(transcript,JSON.stringify(words)); return {audio,words};
  }
  // Add narration, aligned captions, and the chosen visual into one vertical shot video.
  async composeShot(tenant: string, reel: string, shot: any, visual: string,context?:CallContext) {
    const dir = await this.folder(tenant,reel); const output = path.join(dir,`${shot.id}-composed.mp4`);
    const templateFlow=!!shot.plan?.template&&typeof shot.plan.template==='object'&&['brandName','logoUrl','brandColor','benefitLine'].some(key=>Object.hasOwn(shot.plan.template,key));
    if (this.c.LOCAL_DEMO_MODE === 'true' || templateFlow) {
      const {RENDER_WIDTH:w,RENDER_HEIGHT:h}=this.c;
      const template=shot.plan.template||{};
      const clean=(x:string)=>x.replace(/[{}\\\r]/g,' ').replace(/\n/g,'\\N').slice(0,240);
      const subtitle=path.join(dir,`${shot.id}.ass`);
      // Subtitle sizes and margins scale with the output height (1080x1920 or 720x1280) so headings
      // stay proportional on every render resolution.
      const headingSize=Math.round(h*0.0219), headingMarginV=Math.round(h*0.0898), headingMarginX=Math.round(w*0.0667), headingOutline=Math.max(2,Math.round(h*0.0078));
      const brandHex=/^#[0-9a-fA-F]{6}$/.test(template.brandColor||'')?template.brandColor:'#657c52';
      const assColor=`&H00${brandHex.slice(5,7)}${brandHex.slice(3,5)}${brandHex.slice(1,3)}`;
      await writeFile(subtitle,[`[Script Info]`,`ScriptType: v4.00+`,`PlayResX: ${w}`,`PlayResY: ${h}`,
        `[V4+ Styles]`,`Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding`,
        `Style: Heading,${this.c.CAPTION_FONT},${headingSize},${assColor},&H000000FF,&H00FDFDF8,&H00FDFDF8,-1,0,0,0,100,100,0,0,3,${headingOutline},0,2,${headingMarginX},${headingMarginX},${headingMarginV},1`,
        `[Events]`,`Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`,
        `Dialogue: 0,${stamp(0)},${stamp(shot.plan.durationSeconds)},Heading,,0,0,0,,${clean(shot.plan.onScreenText)}`].join('\n'),'utf8');
      let logoPath='';
      if(typeof template.logoUrl==='string'&&template.logoUrl.trim()) {
        const logoBytes=await download(template.logoUrl.trim(),5*1024*1024);
        logoPath=path.join(dir,`${shot.id}-template-logo.png`);
        await sharp(logoBytes,{limitInputPixels:10000000}).rotate().resize({width:180,height:100,fit:'inside',withoutEnlargement:true}).png().toFile(logoPath);
      }
      await reportProgress(this.db,tenant,shot.id,'composition','Rendering a silent local preview with the supplied product photo and catalog text.');
      const baseFilter=`scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=0xf0f1eb,fps=${this.c.RENDER_FPS},tpad=stop_mode=clone:stop_duration=${shot.plan.durationSeconds},subtitles=filename='${quote(subtitle)}'`;
      const args=['-y','-i',visual];
      if(logoPath) args.push('-loop','1','-i',logoPath,'-filter_complex',`[0:v]${baseFilter}[base];[1:v]format=rgba[logo];[base][logo]overlay=W-w-44:44:shortest=1,format=yuv420p[out]`,'-map','[out]');
      else args.push('-vf',`${baseFilter},format=yuv420p`);
      args.push('-an','-t',String(shot.plan.durationSeconds),'-c:v','libx264','-preset','veryfast','-crf','21','-pix_fmt','yuv420p',output);
      await run(this.c.FFMPEG_PATH,args,{timeout:240000,maxBuffer:1024*1024});
      return output;
    }
    const { audio, words } = await this.voice(tenant,reel,shot,context);
    const probe=await run(this.c.FFPROBE_PATH,['-v','error','-show_entries','format=duration','-of','json',audio],{timeout:30000});
    const speechDuration=Number(JSON.parse(probe.stdout).format.duration);
    const rate=Math.max(1,speechDuration/(shot.plan.durationSeconds-0.15));
    if (rate>2) throw new Error('Voice-over is too long for its shot. Request a shorter line.');
    const subtitle = path.join(dir,`${shot.id}.ass`);
    const clean = (x: string) => x.replace(/[{}\\\r\n]/g,' ').slice(0,120);
    const duration = shot.plan.durationSeconds;
    const captions = words.flatMap((word: { start: number; end: number; word: string }, index: number) => {
      const start = Math.max(0, Number(word.start) / rate);
      const next = words[index + 1];
      const end = Math.min(duration, Number(word.end) / rate, next ? Number(next.start) / rate : duration);
      return Number.isFinite(start) && Number.isFinite(end) && end > start && stamp(start) !== stamp(end)
        ? [`Dialogue: 0,${stamp(start)},${stamp(end)},Caption,,0,0,0,,${clean(word.word)}`] : [];
    });
    const margin = Math.round(this.c.RENDER_HEIGHT * 0.075);
    // Caption and heading typography is derived from the output height so 1080x1920 renders keep
    // the same visual proportions as the earlier 720x1280 previews.
    const {RENDER_WIDTH:captionWidth,RENDER_HEIGHT:captionHeight}=this.c;
    const captionSize=Math.round(captionHeight*0.0375), headingSize=Math.round(captionHeight*0.0297);
    const captionOutline=Math.max(2,Math.round(captionHeight*0.00234));
    const captionMarginX=Math.round(captionWidth*0.0556), headingMarginX=Math.round(captionWidth*0.0625), headingMarginV=Math.round(captionHeight*0.0742);
    const lines = [`[Script Info]`,`ScriptType: v4.00+`,`PlayResX: ${captionWidth}`,`PlayResY: ${captionHeight}`,
      `[V4+ Styles]`,`Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding`,
      `Style: Caption,${this.c.CAPTION_FONT},${captionSize},&H00FFFFFF,&H000000FF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,${captionOutline},1,2,${captionMarginX},${captionMarginX},${margin * 2},1`,
      `Style: Heading,${this.c.CAPTION_FONT},${headingSize},&H00FFFFFF,&H000000FF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,${captionOutline},1,8,${headingMarginX},${headingMarginX},${headingMarginV},1`,
      `[Events]`,`Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`,
      `Dialogue: 0,${stamp(0)},${stamp(shot.plan.durationSeconds)},Heading,,0,0,0,,${clean(shot.plan.onScreenText)}`,
      ...captions];
    await writeFile(subtitle,lines.join('\n'),'utf8');
    const {RENDER_WIDTH:w,RENDER_HEIGHT:h}=this.c;
    await reportProgress(this.db,tenant,shot.id,'composition','Rendering the shot with narration, captions and the music bed.');
    await run(this.c.FFMPEG_PATH,['-y','-i',visual,'-i',audio,'-f','lavfi','-i',`sine=frequency=220:sample_rate=44100:duration=${shot.plan.durationSeconds}`,
      '-filter_complex',`[0:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=0xf0f1eb,fps=${this.c.RENDER_FPS},tpad=stop_mode=clone:stop_duration=${duration},subtitles=filename='${quote(subtitle)}',format=yuv420p[v];[2:a]volume=0.015,afade=t=in:d=0.4,afade=t=out:st=${Math.max(0,shot.plan.durationSeconds-0.5)}:d=0.5[m];[1:a]atempo=${rate.toFixed(5)},apad,volume=1.0[a];[a][m]amix=inputs=2:duration=first:normalize=0[mix]`,
      '-map','[v]','-map','[mix]','-t',String(shot.plan.durationSeconds),'-c:v','libx264','-preset','veryfast','-crf','21','-pix_fmt','yuv420p','-c:a','aac','-ar','44100','-ac','2',output],{timeout:300000,maxBuffer:1024*1024});
    return output;
  }
  // Join the rendered shots in storyboard order to create the final reel file.
  async assemble(tenant: string, reel: string, shots: string[]) {
    const dir = await this.folder(tenant,reel); const list = path.join(dir,`concat-${randomUUID()}.txt`); const output = path.join(dir,`reel-${randomUUID()}.mp4`);
    await writeFile(list,shots.map(file => `file '${file.replace(/\\/g,'/').replace(/'/g,"'\\''")}'`).join('\n'));
    await run(this.c.FFMPEG_PATH,['-y','-f','concat','-safe','0','-i',list,'-c','copy','-movflags','+faststart',output],{timeout:120000,maxBuffer:1024*1024});
    return output;
  }
}
