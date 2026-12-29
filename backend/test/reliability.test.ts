import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { loadConfig } from '../src/config.js';
import { Database } from '../src/database.js';
import { Auth } from '../src/auth.js';
import { Budget } from '../src/budget.js';
import { Calls, ProviderError, AmbiguousCall, ProviderBusy, BeforeSubmissionError } from '../src/calls.js';
import { Catalog } from '../src/catalog.js';
import { Media } from '../src/media.js';
import { Workflow } from '../src/workflow.js';
import { Worker } from '../src/worker.js';
import { Agents } from '../src/agents.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// Shared test harness: fresh in-memory PostgreSQL-compatible DB, test config, auth, and helper to create tenants.
async function fixture(options: Record<string,unknown> = {}) {
  const config=loadConfig({NODE_ENV:'test',DATABASE_URL:'',FREE_TIER_CONFIRMED:'true',LIVE_PROVIDER_CALLS_ENABLED:'true',VIDEO_PROVIDER_CONCURRENCY:'5',PROVIDER_VIDEO_SECONDS:'10',PROVIDER_VIDEO_CREDITS:'2',TENANT_VIDEO_SECONDS:'10',TENANT_VIDEO_CREDITS:'2',...options});
  const db=await new Database().open(config); const auth=new Auth(db,config);
  async function user(name:string) { const session=await auth.register(name,'test-password-123',name); return auth.resolve(session.token); }
  return {config,db,auth,user};
}
// Security regression: tenant identity comes from login session and cross-brand catalog reads are isolated.
test('accounts derive brand from the session and catalog data is isolated',async()=>{
  const f=await fixture(); try {
    const a=await f.user('brand_a'),b=await f.user('brand_b');
    assert.notEqual(a.tenant_id,b.tenant_id);
    const catalog=new Catalog(f.db);
    const created=await catalog.csv(a.tenant_id,'id,title,price,image_url,currency\n1,Sample,19.00,https://example.com/a.jpg,USD','A');
    assert.equal((await f.db.query('SELECT * FROM products WHERE catalog_id=$1 AND tenant_id=$2',[created.id,b.tenant_id])).length,0);
    assert.equal((await f.db.query('SELECT * FROM products WHERE catalog_id=$1 AND tenant_id=$2',[created.id,a.tenant_id])).length,1);
    await assert.rejects(()=>f.auth.resolve('made-up-token'));
  } finally {await f.db.close();}
});
// Concurrency regression: parallel callers must serialize reservations against both shared and tenant caps.
test('five concurrent reservations cannot exceed shared tenant and provider budgets',async()=>{
  const f=await fixture(); try {
    const a=await f.user('budget_brand'),budget=new Budget(f.db,f.config);
    const results=await Promise.all(Array.from({length:5},(_,i)=>budget.reserve(a.tenant_id,'reservation-'+i,5,1)));
    assert.equal(results.filter(Boolean).length,2);
    const events=await f.db.query('SELECT outcome,reason,details FROM budget_events WHERE tenant_id=$1 ORDER BY outcome',[a.tenant_id]);
    assert.equal(events.filter(e=>e.outcome==='approved').length,2);
    assert.equal(events.filter(e=>e.outcome==='denied').length,3);
    assert.ok(events.filter(e=>e.outcome==='denied').every(e=>e.reason==='Insufficient available application budget'));
    const rows=await budget.snapshot(a.tenant_id);
    assert.ok(rows.every(r=>r.remaining_seconds===0 && r.remaining_credits===0));
    assert.equal(await budget.reserve(a.tenant_id,'reservation-0',5,1),true);
    assert.equal((await f.db.query('SELECT * FROM reservations')).length,2);
    await budget.settle('reservation-0'); await budget.settle('reservation-0');
    assert.equal((await f.db.query("SELECT id FROM budget_events WHERE tenant_id=$1 AND outcome='consumed'",[a.tenant_id])).length,1);
    const [r]=await f.db.query("SELECT * FROM budgets WHERE id='provider:huggingface'");
    assert.equal(Number(r.seconds_used),5); assert.equal(Number(r.seconds_reserved),5);
  } finally {await f.db.close();}
});
// Budget edits must not lower configured limits below already consumed or reserved amounts.
test('budget limit changes preserve usage and active reservations',async()=>{
  const f=await fixture(); try {
    const a=await f.user('limit_brand'),budget=new Budget(f.db,f.config);
    assert.equal(await budget.reserve(a.tenant_id,'limit-reservation',3.5,1),true);
    await assert.rejects(()=>budget.updateLimits(a.tenant_id,'shared',3,1),/lower than usage/);
    await budget.updateLimits(a.tenant_id,'shared',20,5);
    await budget.updateLimits(a.tenant_id,'brand',20,5);
    const rows=await budget.snapshot(a.tenant_id);
    assert.ok(rows.every(r=>r.remaining_seconds===16.5 && r.remaining_credits===4));
    await budget.settle('limit-reservation');
    assert.ok((await budget.snapshot(a.tenant_id)).every(r=>r.remaining_seconds===16.5));
  } finally {await f.db.close();}
});
// Expired slot leases permit another provider call without prematurely releasing financial/app-budget reservation.
test('expired provider slots stop blocking capacity while held budget remains counted',async()=>{
  const f=await fixture({VIDEO_PROVIDER_CONCURRENCY:'1',PROVIDER_VIDEO_SECONDS:'50',PROVIDER_VIDEO_CREDITS:'10',TENANT_VIDEO_SECONDS:'50',TENANT_VIDEO_CREDITS:'10'});
  try {
    const user=await f.user('slot_brand'),budget=new Budget(f.db,f.config);
    assert.equal(await budget.reserve(user.tenant_id,'old-slot',3.5,1),true);
    assert.equal(await budget.reserve(user.tenant_id,'next-slot',3.5,1),false);
    assert.equal((await f.db.query("SELECT outcome FROM budget_events WHERE reservation_id='next-slot'"))[0].outcome,'waiting');
    await f.db.query("UPDATE reservations SET provider_slot_until=now()-interval '1 second' WHERE id='old-slot'");
    assert.equal(await budget.reserve(user.tenant_id,'next-slot',3.5,1),true);
    assert.equal(await budget.reserve(user.tenant_id,'old-slot',3.5,1),false);
    assert.ok((await budget.snapshot(user.tenant_id)).every(b=>Number(b.seconds_reserved)===7&&Number(b.credits_reserved)===2));
    await budget.settle('next-slot');
    assert.equal(await budget.reserve(user.tenant_id,'old-slot',3.5,1),true);
    assert.equal((await f.db.query("SELECT count(*)::int AS count FROM reservations WHERE status='reserved' AND provider_slot_until>now()"))[0].count,1);
  } finally {await f.db.close();}
});
// Confirmed quota rejection is known no-use and may safely release a held reservation.
test('confirmed ZeroGPU rejection releases a legacy held reservation without charging usage',async()=>{
  const f=await fixture({VIDEO_PROVIDER_CONCURRENCY:'1'});
  try {
    const user=await f.user('quota_brand'),budget=new Budget(f.db,f.config),calls=new Calls(f.db,f.config);
    assert.equal(await budget.reserve(user.tenant_id,'quota-shot:i2v:0',3.5,1),true);
    await assert.rejects(()=>calls.run({tenant:user.tenant_id,key:'quota-shot:i2v:0',provider:'huggingface',model:'test',operation:'image_to_video'},async()=>{throw new Error('You have exceeded your free ZeroGPU quota (46s requested vs. 13s left).');}),ProviderError);
    const [call]=await f.db.query('SELECT status FROM ai_calls');
    assert.equal(call.status,'failed');
    await f.db.query("UPDATE ai_calls SET status='uncertain',error='You have exceeded your free ZeroGPU quota (46s requested vs. 13s left).'");
    assert.equal(await budget.reconcileRejectedReservations(),1);
    assert.equal(await budget.reconcileRejectedReservations(),0);
    assert.ok((await budget.snapshot(user.tenant_id)).every(b=>Number(b.seconds_reserved)===0&&Number(b.seconds_used)===0));
    assert.equal(await budget.reserve(user.tenant_id,'quota-next',3.5,1),true);
  } finally {await f.db.close();}
});
// Worker capacity waits should reschedule work while keeping the shot incomplete and its progress visible.
test('worker requeues capacity waits and preserves the unfinished shot',async()=>{
  const f=await fixture({WORKER_ENABLED:'true'});
  let worker:Worker|undefined;
  try {
    const user=await f.user('waiting_brand'),catalog=new Catalog(f.db);
    const imported=await catalog.csv(user.tenant_id,'id,title,price,image_url,currency\n1,Product,2,https://example.com/a.jpg,USD','waiting');
    const [product]=await f.db.query('SELECT id FROM products WHERE catalog_id=$1',[imported.id]);
    const batch=randomUUID(),reel=randomUUID(),shot=randomUUID(),job=randomUUID(),completedHook=randomUUID();
    await f.db.query('INSERT INTO batches(id,tenant_id,catalog_id,idempotency_key) VALUES($1,$2,$3,$4)',[batch,user.tenant_id,imported.id,'wait']);
    await f.db.query("INSERT INTO reels(id,tenant_id,batch_id,product_id,rank,selection) VALUES($1,$2,$3,$4,1,'{}')",[reel,user.tenant_id,batch,product.id]);
    await f.db.query("INSERT INTO shots(id,tenant_id,reel_id,ordinal,plan,decision) VALUES($1,$2,$3,2,'{}','{}')",[shot,user.tenant_id,reel]);
    await f.db.query("INSERT INTO shots(id,tenant_id,reel_id,ordinal,plan,decision,status,progress) VALUES($1,$2,$3,1,'{}','{}','complete','{\"stage\":\"complete\",\"state\":\"complete\"}')",[completedHook,user.tenant_id,reel]);
    await f.db.query("INSERT INTO jobs(id,tenant_id,batch_id,reel_id,shot_id,kind) VALUES($1,$2,$3,$4,$5,'redo')",[job,user.tenant_id,batch,reel,completedHook]);
    let attempts=0;
    worker=new Worker(f.db,f.config,{reel:async()=>{attempts++;throw new ProviderBusy('Waiting for a Hugging Face generation slot.');}} as any);
    worker.start();
    let row:any;
    for(let i=0;i<100;i++) {
      [row]=await f.db.query('SELECT status,available_at,attempts FROM jobs WHERE id=$1',[job]);
      if(row.attempts===1&&row.status==='queued') break;
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    worker.stop();
    assert.equal(attempts,1);
    assert.equal(row.status,'queued');
    assert.ok(new Date(row.available_at).getTime()>Date.now());
    const [saved]=await f.db.query('SELECT status,asset_id,progress FROM shots WHERE id=$1',[shot]);
    assert.equal(saved.asset_id,null);
    assert.equal(saved.progress.stage,'waiting_provider');
    assert.equal((await f.db.query('SELECT progress FROM shots WHERE id=$1',[completedHook]))[0].progress.state,'complete');
    assert.equal((await f.db.query('SELECT status FROM reels WHERE id=$1',[reel]))[0].status,'waiting_provider');
  } finally {worker?.stop();await f.db.close();}
});
// A worker that is not allowed to make live provider calls must stay idle instead of claiming jobs
// (two deployments can share one database; the disabled one must never fail authorized work).
test('worker without live provider access never claims queued jobs',async()=>{
  const f=await fixture({WORKER_ENABLED:'true',LIVE_PROVIDER_CALLS_ENABLED:'false'});
  let worker:Worker|undefined;
  try {
    const user=await f.user('idle_brand'),catalog=new Catalog(f.db);
    const imported=await catalog.csv(user.tenant_id,'id,title,price,image_url,currency\n1,Product,2,https://example.com/a.jpg,USD','idle');
    const [product]=await f.db.query('SELECT id FROM products WHERE catalog_id=$1',[imported.id]);
    const batch=randomUUID(),reel=randomUUID(),job=randomUUID();
    await f.db.query('INSERT INTO batches(id,tenant_id,catalog_id,idempotency_key) VALUES($1,$2,$3,$4)',[batch,user.tenant_id,imported.id,'idle']);
    await f.db.query("INSERT INTO reels(id,tenant_id,batch_id,product_id,rank,selection) VALUES($1,$2,$3,$4,1,'{}')",[reel,user.tenant_id,batch,product.id]);
    await f.db.query("INSERT INTO jobs(id,tenant_id,batch_id,reel_id,kind) VALUES($1,$2,$3,$4,'reel')",[job,user.tenant_id,batch,reel]);
    let ran=0;
    worker=new Worker(f.db,f.config,{reel:async()=>{ran++;}} as any);
    worker.start();
    await new Promise(resolve=>setTimeout(resolve,300));
    const [row]=await f.db.query('SELECT status,attempts,locked_by FROM jobs WHERE id=$1',[job]);
    assert.equal(ran,0);
    assert.deepEqual(row,{status:'queued',attempts:0,locked_by:null});
  } finally {worker?.stop();await f.db.close();}
});
// Transient Supabase Storage 5xx responses are retried with bounded backoff instead of failing a reel.
test('storage retries transient 5xx responses and gives up after three attempts',async()=>{
  const { Storage } = await import('../src/storage.js');
  const config={NODE_ENV:'development',LOCAL_DEMO_MODE:'false',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'secret',SUPABASE_STORAGE_BUCKET:'bucket'} as any;
  const storage=new Storage(config), realFetch=globalThis.fetch; let calls=0;
  try {
    globalThis.fetch=(async()=>{calls++; if(calls<3) return new Response('bad gateway',{status:520}); return new Response(new Uint8Array([1,2,3]),{status:200});}) as any;
    const bytes=await storage.download('a/b.mp4');
    assert.deepEqual([...bytes],[1,2,3]); assert.equal(calls,3);
    calls=0;
    globalThis.fetch=(async()=>{calls++; return new Response('boom',{status:503});}) as any;
    await assert.rejects(()=>storage.download('a/b.mp4'),/HTTP 503/); assert.equal(calls,3);
  } finally { globalThis.fetch=realFetch; }
});
// Pre-submission failures can retry because the provider could not have started an untracked generation.
test('connection errors before submission retry safely and do not create uncertain calls',async()=>{
  const f=await fixture();try{
    const user=await f.user('connect_brand'),calls=new Calls(f.db,f.config,async()=>{});
    let attempts=0;
    const spec={tenant:user.tenant_id,key:'connect',provider:'huggingface',model:'test',operation:'image_to_video'};
    const result=await calls.run(spec,async()=>{attempts++;if(attempts<3)throw new BeforeSubmissionError('Connection failed before submission');return {value:{saved:true}};});
    assert.equal(result.saved,true);
    assert.equal(attempts,3);
    assert.equal((await f.db.query("SELECT count(*)::int AS count FROM ai_calls WHERE status='uncertain'"))[0].count,0);
    await assert.rejects(()=>calls.run({...spec,key:'always-offline'},async()=>{throw new BeforeSubmissionError('Connection failed before submission');}),BeforeSubmissionError);
    assert.equal((await f.db.query("SELECT status FROM ai_calls WHERE call_key=$1",[user.tenant_id+':always-offline:3']))[0].status,'failed');
  }finally{await f.db.close();}
});
// Provider-call policy test: honor Retry-After, cap retries, reuse success, and hold ambiguous timeout outcomes.
test('429 retries are capped and successful calls are reused',async()=>{
  const f=await fixture(); try {
    const user=await f.user('retry_brand'), waits:number[]=[]; const calls=new Calls(f.db,f.config,async ms=>{waits.push(ms)}); let n=0;
    const spec={tenant:user.tenant_id,key:'test',provider:'fake',model:'fake',operation:'render',promptVersion:'sha256:short-hash',context:{runId:'run',jobId:'job',batchId:'batch',reelId:'reel',shotId:'shot',shotVersion:2,graphNode:'critic',agentName:'visual_critic',promptHash:'full-hash'}};
    const out=await calls.run(spec,async()=>{n++;if(n<3)throw new ProviderError('rate limited',429,2000);return {value:{ok:true}};});
    assert.equal(out.ok,true);assert.equal(n,3);assert.ok(waits.every(ms=>ms>=2000));
    const repeated=await calls.run(spec,async()=>{throw new Error('must not rerun');}); assert.equal(repeated.ok,true);
    const [logged]=await f.db.query('SELECT run_id,job_id,batch_id,reel_id,shot_id,shot_version,graph_node,agent_name,prompt_version,prompt_hash FROM ai_calls WHERE call_key=$1',[user.tenant_id+':test:1']);
    assert.deepEqual(logged,{run_id:'run',job_id:'job',batch_id:'batch',reel_id:'reel',shot_id:'shot',shot_version:2,graph_node:'critic',agent_name:'visual_critic',prompt_version:'sha256:short-hash',prompt_hash:'full-hash'});
    let failed=0; await assert.rejects(()=>calls.run({...spec,key:'always-429'},async()=>{failed++;throw new ProviderError('rate limited',429);}),/rate limited/); assert.equal(failed,3);
    let submits=0; await assert.rejects(()=>calls.run({...spec,key:'timeout'},async()=>{submits++;throw new Error('socket timeout');}),AmbiguousCall);
    await assert.rejects(()=>calls.run({...spec,key:'timeout'},async()=>{submits++;return {value:{ok:true}};}),AmbiguousCall); assert.equal(submits,1);
  } finally {await f.db.close();}
});
// Audit test: every provider call row carries model, units, latency and an explicit cost estimate.
test('provider calls record model, units, latency and explicit cost estimates',async()=>{
  const f=await fixture(); try {
    const user=await f.user('cost_brand'); const calls=new Calls(f.db,f.config,async()=>{});
    await calls.run({tenant:user.tenant_id,key:'gemini-call',provider:'gemini',model:'gemini-3.5-flash-lite',operation:'planner',inputUnits:{products:5}},async()=>({value:{ok:true},outputUnits:{tokens:12}}));
    await calls.run({tenant:user.tenant_id,key:'hf-call',provider:'huggingface',model:'wan-i2v',operation:'image_to_video',inputUnits:{seconds:3.5}},async()=>({value:{ok:true},outputUnits:{seconds:3.5}}));
    await assert.rejects(()=>calls.run({tenant:user.tenant_id,key:'groq-call',provider:'groq',model:'whisper-large-v3-turbo',operation:'transcription',inputUnits:{audio_bytes:10},safeRetry:true},async()=>{throw new ProviderError('bad request',400);}),/bad request/);
    const rows=await f.db.query('SELECT call_key,status,model,input_units,output_units,duration_ms,cost_usd,cost_source FROM ai_calls WHERE tenant_id=$1 ORDER BY call_key',[user.tenant_id]);
    assert.equal(rows.length,3);
    for (const row of rows) {
      assert.equal(Number(row.cost_usd),0);
      assert.ok(['free_tier','free_tier_zerogpu'].includes(row.cost_source));
      assert.ok(row.model && row.input_units && row.output_units!==undefined && Number(row.duration_ms)>=0);
    }
    assert.equal(rows.find(r=>r.call_key.endsWith('groq-call:1')).status,'failed');
  } finally {await f.db.close();}
});
// Replay test: interrupted workflow work reuses stored selection and completed shots instead of regenerating them.
test('LangGraph replay retains completed product selection and shot assets',async()=>{
  const f=await fixture(); try {
    const user=await f.user('graph_brand'), cat=new Catalog(f.db);
    const csv='id,title,price,image_url,currency\n'+Array.from({length:5},(_,i)=>`${i},Product ${i},10,https://example.com/${i}.jpg,USD`).join('\n');
    const catalog=await cat.csv(user.tenant_id,csv,'test'); const batch=randomUUID();
    await f.db.query('INSERT INTO batches(id,tenant_id,catalog_id,idempotency_key) VALUES($1,$2,$3,$4)',[batch,user.tenant_id,catalog.id,'key']);
    let selections=0,directions=0,makes=0,reviews=0,refinements=0,interrupted=true;
    const fakeAgents:any={planner:async(_t:string,_b:string,ps:any[])=>{selections++;return {selected:ps.map(p=>({productId:p.id,score:80,reason:'Photo and listed price'}))};},director:async()=>{directions++;return {shots:['hook','hero','cta'].map((type,i)=>({type,durationSeconds:[3,5,4][i],visual:'Show product',onScreenText:'Explore',voiceOver:'Explore'}))};},reviewClaims:async()=>{reviews++;return {review:{verdict:reviews===1?'revise':'pass',findings:[1,2,3].map(ordinal=>({ordinal,status:reviews===1&&ordinal===2?'unsupported':'supported',issue:reviews===1&&ordinal===2?'Unsupported claim':''})),summary:'Reviewed against supplied facts'},toolCalls:[{name:'get_product_facts',arguments:{},status:'succeeded',durationMs:1},{name:'get_shot_plans',arguments:{},status:'succeeded',durationMs:1}]};},refineShots:async(_t:string,_r:string,_p:any,shots:any[])=>{refinements++;return shots.map(s=>s.plan);},budget:async()=>({decisions:[1,2,3].map(ordinal=>({ordinal,mode:'cheap_motion',reason:'Use still'}))}),revise:async(_t:string,_id:string,plan:any)=>({...plan,onScreenText:'Revised'})};
    const fakeMedia:any={source:async()=>'/source',materialize:async(v:string)=>v,cheap:async()=>{makes++},composeShot:async(_t:string,_r:string,s:any)=>{if(s.ordinal===2 && interrupted){interrupted=false;throw new Error('simulated process interruption');}return '/'+s.id;},asset:async(t:string,r:string,s:string|null,kind:string,file:string)=>{const id=randomUUID();await f.db.query('INSERT INTO assets(id,tenant_id,reel_id,shot_id,kind,path,checksum,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,t,r,s,kind,file,'sha','{}']);return id},assemble:async()=>'/reel'};
    const graph=new Workflow(f.db,f.config,fakeAgents,new Budget(f.db,f.config),fakeMedia);
    await graph.batch(user.tenant_id,batch);await graph.batch(user.tenant_id,batch);assert.equal(selections,1);
    const reels=await f.db.query('SELECT * FROM reels WHERE batch_id=$1',[batch]);assert.equal(reels.length,5);
    const reel=reels[0].id;
    const reelJobId=randomUUID();
    await assert.rejects(()=>graph.reel(user.tenant_id,batch,reel,reelJobId),/simulated process interruption/);
    assert.equal(reviews,2);assert.equal(refinements,1);
    const [saved]=await f.db.query('SELECT asset_id FROM shots WHERE reel_id=$1 AND ordinal=1',[reel]);
    assert.ok(saved.asset_id);
    await graph.reel(user.tenant_id,batch,reel,reelJobId);
    assert.equal(reviews,3);
    const before=await f.db.query('SELECT ordinal,asset_id FROM shots WHERE reel_id=$1 ORDER BY ordinal',[reel]);
    await graph.reel(user.tenant_id,batch,reel,reelJobId);
    const after=await f.db.query('SELECT ordinal,asset_id FROM shots WHERE reel_id=$1 ORDER BY ordinal',[reel]);
    assert.equal(directions,1);assert.equal(reviews,4);assert.equal(refinements,1);assert.equal(makes,4);assert.deepEqual(after,before);assert.equal(after[0].asset_id,saved.asset_id);
    const delegationRows=await f.db.query('SELECT id,tool_calls FROM agent_events WHERE tenant_id=$1 AND reel_id=$2',[user.tenant_id,reel]);
    assert.equal(delegationRows.length,2);assert.deepEqual(delegationRows[0].tool_calls.map((tool:any)=>tool.name),['get_product_facts','get_shot_plans']);
    const [original]=await f.db.query('SELECT * FROM shots WHERE reel_id=$1 AND ordinal=2',[reel]);
    await f.db.query('INSERT INTO shots(id,tenant_id,reel_id,ordinal,version,plan,decision,comment) VALUES($1,$2,$3,2,2,$4,$5,$6)',[randomUUID(),user.tenant_id,reel,JSON.stringify(original.plan),JSON.stringify(original.decision),'Change the text']);
    await graph.reel(user.tenant_id,batch,reel);
    const current=await f.db.query('SELECT DISTINCT ON (ordinal) ordinal,asset_id,plan FROM shots WHERE reel_id=$1 ORDER BY ordinal,version DESC',[reel]);
    assert.equal(current[0].asset_id,before[0].asset_id);assert.notEqual(current[1].asset_id,before[1].asset_id);assert.equal(current[2].asset_id,before[2].asset_id);assert.equal(current[1].plan.onScreenText,'Revised');
  } finally {await f.db.close();}
});
// Critic drift contract: a generated hero clip that drifts from the source photo is retried once
// with a new seed and, if it still fails, falls back to source-photo motion instead of passing.
test('critic drift retries once with a new seed then falls back to source-photo motion',async()=>{
  const f=await fixture({GEMINI_API_KEY:'test-key',GROQ_API_KEY:'test-key',TTS_PROVIDER:'piper',PIPER_EXECUTABLE:'piper',PIPER_MODEL_PATH:'voice.onnx',HF_SPACE_ID:'space',HF_SPACE_URL:'https://example.hf.space',HF_GRADIO_API_NAME:'/generate_video',HF_SCHEMA_VERIFIED:'true'});
  try {
    const user=await f.user('critic_fallback'),cat=new Catalog(f.db);
    const csv='id,title,price,image_url,currency\n'+Array.from({length:5},(_,i)=>`${i},Sunglasses ${i},50,https://example.com/${i}.jpg,USD`).join('\n');
    const catalog=await cat.csv(user.tenant_id,csv,'test');
    const products=await f.db.query('SELECT id FROM products WHERE catalog_id=$1 AND tenant_id=$2 ORDER BY id',[catalog.id,user.tenant_id]);
    const batch=randomUUID();
    await f.db.query('INSERT INTO batches(id,tenant_id,catalog_id,idempotency_key,product_ids,video_model) VALUES($1,$2,$3,$4,$5,$6)',[batch,user.tenant_id,catalog.id,'critic-fallback',JSON.stringify(products.map(p=>p.id)),'huggingface']);
    const genuineAttempts:number[]=[],criticAttempts:number[]=[]; let cheapCalls=0;
    const fakeAgents:any={
      director:async()=>({shots:[{type:'hook',durationSeconds:3,visual:'Show sunglasses',onScreenText:'Modern Black Sunnies',voiceOver:'Modern black sunnies'},{type:'hero',durationSeconds:5,visual:'Rotate the sunglasses',onScreenText:'UV400 Protection',voiceOver:'Built with UV400 protection'},{type:'cta',durationSeconds:4,visual:'Show sunglasses again',onScreenText:'Shop now',voiceOver:'Shop the collection today'}]}),
      reviewClaims:async()=>({review:{verdict:'pass',findings:[1,2,3].map(ordinal=>({ordinal,status:'supported',issue:''})),summary:'ok'},toolCalls:[{name:'get_product_facts',arguments:{},status:'succeeded',durationMs:1},{name:'get_shot_plans',arguments:{},status:'succeeded',durationMs:1}]}),
      refineShots:async()=>{throw new Error('refineShots must not be called when the claims review passes');},
      budget:async(_t:string,_r:string,{shots}:any)=>({decisions:shots.map((s:any)=>({ordinal:s.ordinal,mode:s.plan.type==='hero'?'video':'cheap_motion',reason:s.plan.type==='hero'?'Hero motion matters most':'Still photo motion is enough'}))}),
    };
    const fakeMedia:any={
      source:async()=>'/source.jpg',materialize:async(v:string)=>v,
      genuine:async(_t:string,_r:string,_s:any,_src:string,attempt:number)=>{genuineAttempts.push(attempt);return `/generated-${attempt}.mp4`;},
      critic:async(_t:string,_r:string,_s:any,_p:any,_src:string,_v:any,attempt:number)=>{criticAttempts.push(attempt);return {verdict:'fail',confidence:0.99,explanation:'The product colour changed from black to red.',colour:'Red frame instead of black',shape:'matches',logo:'N/A',text:'N/A'};},
      cheap:async()=>{cheapCalls++;},
      composeShot:async(_t:string,_r:string,s:any)=>`/${s.id}.mp4`,
      asset:async(t:string,r:string,s:string|null,kind:string,file:string)=>{const id=randomUUID();await f.db.query('INSERT INTO assets(id,tenant_id,reel_id,shot_id,kind,path,checksum,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,t,r,s,kind,file,'sha','{}']);return id;},
      assemble:async()=>'/reel.mp4',
    };
    const graph=new Workflow(f.db,f.config,fakeAgents,new Budget(f.db,f.config),fakeMedia);
    await graph.batch(user.tenant_id,batch);
    const [reel]=await f.db.query('SELECT id FROM reels WHERE batch_id=$1 ORDER BY rank LIMIT 1',[batch]);
    await graph.reel(user.tenant_id,batch,reel.id);
    assert.deepEqual(genuineAttempts,[0,1]);assert.deepEqual(criticAttempts,[0,1]);assert.equal(cheapCalls,3);
    const [hero]=await f.db.query('SELECT id,actual_mode,critic,status FROM shots WHERE reel_id=$1 AND ordinal=2',[reel.id]);
    assert.equal(hero.status,'complete');assert.equal(hero.actual_mode,'cheap_motion');
    assert.match(hero.critic.warning,/^Critic fail: The product colour changed/);assert.equal(hero.critic.result.verdict,'fail');
    const [fallback]=await f.db.query("SELECT message FROM shot_events WHERE shot_id=$1 AND stage='fallback'",[hero.id]);
    assert.match(fallback.message,/^Critic fail:/);
    const [savedReel]=await f.db.query('SELECT status,asset_id FROM reels WHERE id=$1',[reel.id]);
    assert.equal(savedReel.status,'complete');assert.ok(savedReel.asset_id);
  } finally {await f.db.close();}
});
// Hosted template path must render through FFmpeg while every cloud provider switch is off.
test('hosted catalog template renders without model, voice, or video-provider calls',async()=>{
  const folder=await mkdtemp(path.join(os.tmpdir(),'grapes-template-hosted-'));
  const f=await fixture({MEDIA_DIR:folder,RENDER_WIDTH:'180',RENDER_HEIGHT:'320',FREE_TIER_CONFIRMED:'false',LIVE_PROVIDER_CALLS_ENABLED:'false',GEMINI_API_KEY:'',GROQ_API_KEY:'',ELEVENLABS_API_KEY:'',ELEVENLABS_VOICE_ID:''});
  try {
    const user=await f.user('template_hosted');
    const catalog=await new Catalog(f.db).csv(user.tenant_id,'id,title,price,image_url,currency\nFORME-101,Daily Dew Moisturizer,26,https://example.com/daily.svg,USD','FORME sample');
    const [product]=await f.db.query('SELECT id FROM products WHERE catalog_id=$1 AND tenant_id=$2',[catalog.id,user.tenant_id]);
    const batch=randomUUID(),template={brandName:'FORME',logoUrl:'',brandColor:'#657c52',benefitLine:'Shop the collection'};
    await f.db.query('INSERT INTO batches(id,tenant_id,catalog_id,idempotency_key,product_ids,template) VALUES($1,$2,$3,$4,$5,$6)',[batch,user.tenant_id,catalog.id,'hosted-template-flow',JSON.stringify([product.id]),JSON.stringify(template)]);
    const calls=new Calls(f.db,f.config),agents=new Agents(f.config,calls),media=new Media(f.config,f.db,calls,new Budget(f.db,f.config),agents);
    const source=path.join(folder,'sample-source.png');
    await sharp({create:{width:320,height:400,channels:3,background:'#e1d5bd'}}).png().toFile(source);
    media.source=async()=>source;
    const graph=new Workflow(f.db,f.config,agents,new Budget(f.db,f.config),media);
    await graph.batch(user.tenant_id,batch);
    const [reel]=await f.db.query('SELECT id FROM reels WHERE batch_id=$1',[batch]);
    await graph.reel(user.tenant_id,batch,reel.id);
    const [complete]=await f.db.query("SELECT status,review_status FROM reels WHERE id=$1",[reel.id]);
    assert.equal(complete.status,'complete');assert.equal(complete.review_status,'pending');
    assert.equal((await f.db.query('SELECT id FROM ai_calls')).length,0,'template rendering must not record or send provider calls');
  } finally {await f.db.close();await rm(folder,{recursive:true,force:true});}
});
// Media fallback contract: output is portrait video derived from the input image and stays distinct from I2V mode.
test('FFmpeg creates vertical still motion using the real source photo',async()=>{
  const folder=await mkdtemp(path.join(os.tmpdir(),'grapes-media-')); const f=await fixture({MEDIA_DIR:folder,RENDER_WIDTH:'180',RENDER_HEIGHT:'320'});
  try { const source=path.join(folder,'source.jpg'),out=path.join(folder,'motion.mp4');await sharp({create:{width:400,height:400,channels:3,background:'#c5dfe9'}}).jpeg().toFile(source);
    const media=new Media(f.config,f.db,new Calls(f.db,f.config),new Budget(f.db,f.config),{} as any);
    await media.cheap(source,out,1);assert.ok((await readFile(out)).length>500);
  } finally {await f.db.close();await rm(folder,{recursive:true,force:true});}
});
// Composition contract: sampled word timestamps drive captions while audio and a generated local music bed are mixed.
test('FFmpeg composes word-timed captions, narration and a music bed',async()=>{
  const folder=await mkdtemp(path.join(os.tmpdir(),'grapes-compose-')); const f=await fixture({MEDIA_DIR:folder,RENDER_WIDTH:'180',RENDER_HEIGHT:'320'});
  try {
    const source=path.join(folder,'source.jpg'),visual=path.join(folder,'visual.mp4'),audio=path.join(folder,'voice.wav');
    await sharp({create:{width:400,height:400,channels:3,background:'#c5dfe9'}}).jpeg().toFile(source);
    const media=new Media(f.config,f.db,new Calls(f.db,f.config),new Budget(f.db,f.config),{} as any);
    await media.cheap(source,visual,2);
    await promisify(execFile)(f.config.FFMPEG_PATH,['-y','-f','lavfi','-i','sine=frequency=500:duration=1','-ar','44100',audio]);
    media.voice=async()=>({audio,words:[{word:'Hello',start:0,end:.5},{word:'there',start:.5,end:1}]});
    const result=await media.composeShot('tenant','reel',{id:'shot',plan:{durationSeconds:2,onScreenText:'Product',voiceOver:'Hello there'}} ,visual);
    assert.ok((await readFile(result)).length>500);
    const reel=await media.assemble('tenant','reel',[result,result,result]);
    assert.ok((await readFile(reel)).length>500);
  } finally {await f.db.close();await rm(folder,{recursive:true,force:true});}
});
// Path safety regression: relative saved assets must continue resolving under MEDIA_DIR after relocation.
test('media asset keys resolve under a relocated media directory',async()=>{
  const dbdir=await mkdtemp(path.join(os.tmpdir(),'grapes-relocate-'));
  const oldDir=path.join(dbdir,'old-media'),newDir=path.join(dbdir,'new-media');
  const f=await fixture({MEDIA_DIR:oldDir});
  try {
    const user=await f.user('move_brand'),catalog=new Catalog(f.db);
    const imported=await catalog.csv(user.tenant_id,'id,title,price,image_url,currency\n1,Product,2,https://example.com/a.jpg,USD','one');
    const batch=randomUUID(),reel=randomUUID();
    await f.db.query('INSERT INTO batches(id,tenant_id,catalog_id,idempotency_key) VALUES($1,$2,$3,$4)',[batch,user.tenant_id,imported.id,'move']);
    const product=(await f.db.query('SELECT id FROM products WHERE catalog_id=$1',[imported.id]))[0];
    await f.db.query('INSERT INTO reels(id,tenant_id,batch_id,product_id,rank,selection) VALUES($1,$2,$3,$4,1,$5)',[reel,user.tenant_id,batch,product.id,'{}']);
    const file=path.join(oldDir,user.tenant_id,reel,'asset.mp4');
    const fs=await import('node:fs/promises');await fs.mkdir(path.dirname(file),{recursive:true});await writeFile(file,'clip');
    const media=new Media(f.config,f.db,new Calls(f.db,f.config),new Budget(f.db,f.config),{} as any);
    const asset=await media.asset(user.tenant_id,reel,null,'reel',file);
    const [row]=await f.db.query('SELECT path FROM assets WHERE id=$1',[asset]);
    assert.equal(row.path,path.relative(oldDir,file).split(path.sep).join('/'));
    const config=loadConfig({NODE_ENV:'test',MEDIA_DIR:newDir});
    const relocated=new Media(config,f.db,new Calls(f.db,config),new Budget(f.db,config),{} as any);
    assert.equal(relocated.resolveAssetPath(row.path),path.join(newDir,user.tenant_id,reel,'asset.mp4'));
    assert.throws(()=>relocated.resolveAssetPath('../outside'),/Invalid stored media path/);
  } finally {await f.db.close();await rm(dbdir,{recursive:true,force:true});}
});
