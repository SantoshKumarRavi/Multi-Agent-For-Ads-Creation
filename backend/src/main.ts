import 'reflect-metadata';
import { All, Controller, HttpException, Module, Req, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import express, { type Request, type Response } from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import { z, ZodError } from 'zod';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { fetchCatalogFromUrl, fetchRemoteImage, PublicFetchError, synthesizeSpeech } from './public.js';
import { loadConfig, readiness } from './config.js';
import { Database } from './database.js';
import { Auth, digest } from './auth.js';
import { Catalog } from './catalog.js';
import { Budget } from './budget.js';
import { Calls } from './calls.js';
import { Agents } from './agents.js';
import { Media } from './media.js';
import { Workflow } from './workflow.js';
import { Worker } from './worker.js';
import { providerQuotas } from './quotas.js';
import { reportProgress } from './progress.js';
import { modelLibrary, modelSelections } from './models.js';
import { videoModelSchema, videoOptions } from './video-models.js';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { MemorySaver } from '@langchain/langgraph';
import { initializeTelemetry, initializeMetrics, metricsText, shutdownTelemetry, httpRequests, httpDuration } from './telemetry.js';
import { appLog, withLogContext } from './logger.js';

// Bootstrap the process: load config, connect data, wire services, reconcile persisted state, then create the worker.
const config = loadConfig();
await initializeTelemetry(config);
initializeMetrics();
const models = modelLibrary(config);
const db = await new Database().open(config);
const checkpointer = db.getNativePool() ? new PostgresSaver(db.getNativePool()!,undefined,{schema:'grapes'}) : new MemorySaver();
if(checkpointer instanceof PostgresSaver) await checkpointer.setup();
const auth = new Auth(db,config), catalog = new Catalog(db), budget = new Budget(db,config), calls = new Calls(db,config);
const agents = new Agents(config,calls), media = new Media(config,db,calls,budget,agents), graph = new Workflow(db,config,agents,budget,media,checkpointer);
await budget.reconcileRejectedReservations();
await media.migrateExistingAssets();
const worker = new Worker(db,config,graph);
const credentials = z.object({username:z.string().regex(/^[a-zA-Z0-9_.-]{3,40}$/),password:z.string().min(8).max(200)});
const registration = credentials.extend({brand:z.string().min(1).max(80).optional()});
const idSchema = z.string().uuid();

// In-memory per-IP throttle for unauthenticated studio routes. It is intentionally simple and
// resets on deploy/sleep; durable storage caps live in the database.
const publicRate = new Map<string, { count: number; until: number }>();
function limitPublic(bucket: string, req: Request, limit: number, windowMs: number) {
  const now = Date.now();
  if (publicRate.size > 20000) for (const [key, entry] of publicRate) if (entry.until < now) publicRate.delete(key);
  const key = `${bucket}:${req.ip || 'unknown'}`;
  const entry = publicRate.get(key) ?? { count: 0, until: now + windowMs };
  if (entry.until < now) { entry.count = 0; entry.until = now + windowMs; }
  entry.count++;
  publicRate.set(key, entry);
  if (entry.count > limit) throw new HttpException('Too many requests from this network. Try again a little later.', 429);
}
function publicOrigin(req: Request) {
  return config.NODE_ENV === 'production' ? new URL(config.FRONTEND_URL).origin : `${req.protocol}://${req.get('host')}`;
}

@Controller('api')
class Api {
  // Catch-all route dispatcher for this compact API; branches validate inputs and use the session-derived tenant.
  @All('{*path}') async handle(@Req() req: Request, @Res() res: Response) {
    try {
      const route = req.path.replace(/^\/api/, '');
      const method = req.method;
      const body = req.body ?? {};
      const send = (data: unknown) => res.json(data);
      // Health and login/register are the only routes handled before resolving an existing authenticated session.
      if (method === 'GET' && route === '/health') return send({ok:true, release:'2026-12-29-autopilot', readiness:readiness(config), capabilities:{publicStudio:true, publicRenderHosting:true, publicCatalogImport:true, publicImageProxy:true, leads:true, narration:true, mockShopImport:true, autopilotAgents:true, mediaStorage:media.storage.enabled}});
      // Public studio routes: catalog URL import, CORS-safe image proxy, lead capture, and rendered video hosting.
      if (method === 'POST' && route === '/leads') {
        limitPublic('leads', req, 20, 3600000);
        const p = z.object({
          name: z.string().trim().min(1).max(100), email: z.string().trim().email().max(200),
          storeUrl: z.string().trim().max(500).default(''), goal: z.string().trim().max(160).default(''),
          message: z.string().trim().max(2000).default(''), source: z.string().trim().max(80).default('landing'),
          skuCount: z.coerce.number().int().min(0).max(100000).default(0),
          catalogCsv: z.string().max(400000).optional(), audit: z.unknown().optional(), studio: z.unknown().optional(),
        }).parse(body);
        const auditText = JSON.stringify(p.audit ?? {}); const studioText = JSON.stringify(p.studio ?? {});
        if (auditText.length > 40000 || studioText.length > 40000) throw new HttpException('Audit payload is too large.', 400);
        let id = randomUUID(); let reference = '';
        for (let attempt = 0; attempt < 5; attempt++) {
          const candidate = `GR-${randomBytes(3).toString('hex').toUpperCase()}`;
          const existing = await db.query('SELECT id FROM leads WHERE reference=$1', [candidate]);
          if (!existing.length) { reference = candidate; break; }
        }
        if (!reference) throw new HttpException('Could not allocate an audit reference. Try again.', 503);
        await db.query(`INSERT INTO leads(id,reference,name,email,store_url,goal,message,source,sku_count,catalog_csv,audit,studio,ip_hash)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [id, reference, p.name, p.email.toLowerCase(), p.storeUrl || null, p.goal || null, p.message || null, p.source, p.skuCount, p.catalogCsv ?? null, auditText, studioText, digest(req.ip || 'unknown')]);
        return send({ok:true, id, reference});
      }
      if (method === 'GET' && route === '/public/tts') {
        limitPublic('tts', req, 120, 3600000);
        const text = typeof req.query.text === 'string' ? req.query.text : '';
        const lang = typeof req.query.lang === 'string' ? req.query.lang : 'en';
        try {
          const audio = await synthesizeSpeech(text, lang);
          res.setHeader('Content-Type', 'audio/mpeg');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          return res.send(audio);
        } catch (error) {
          if (error instanceof PublicFetchError) throw new HttpException(error.message, error.status);
          throw error;
        }
      }
      if (method === 'POST' && route === '/public/catalog/import-url') {
        limitPublic('catalog-import', req, 30, 3600000);
        const p = z.object({ url: z.string().trim().min(8).max(1000) }).parse(body);
        const result = await fetchCatalogFromUrl(p.url);
        return send(result);
      }
      if (method === 'GET' && route === '/public/image') {
        limitPublic('image-proxy', req, 900, 3600000);
        const url = typeof req.query.url === 'string' ? req.query.url.trim() : '';
        if (!url) throw new HttpException('url query parameter is required', 400);
        const { bytes, contentType } = await fetchRemoteImage(url);
        res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        return res.type(contentType).send(bytes);
      }
      if (method === 'POST' && route === '/public/renders') {
        limitPublic('render-upload', req, 24, 3600000);
        const [daily] = await db.query("SELECT count(*)::int AS count FROM public_renders WHERE created_at > now() - interval '24 hours'");
        if (Number(daily?.count ?? 0) >= 360) throw new HttpException('The free public hosting capacity for today is full. Download your MP4s and try again tomorrow.', 429);
        let bytes: Buffer; let filenameHeader = '';
        if (Buffer.isBuffer(body)) {
          bytes = body; filenameHeader = String(req.get('x-render-filename') ?? '');
        } else {
          const p = z.object({ dataBase64: z.string().max(12000000), filename: z.string().max(120).optional() }).parse(body);
          bytes = Buffer.from(p.dataBase64, 'base64'); filenameHeader = p.filename ?? '';
        }
        if (bytes.length < 1024 || bytes.length > 9_000_000) throw new HttpException('Rendered video must be between 1 KB and 9 MB.', 400);
        const isMp4 = bytes.length > 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp';
        const isWebm = bytes.length > 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
        if (!isMp4 && !isWebm) throw new HttpException('Only MP4 or WebM video files are accepted.', 400);
        const mime = isMp4 ? 'video/mp4' : 'video/webm'; const ext = isMp4 ? 'mp4' : 'webm';
        const metaHeader = req.get('x-render-meta') ?? '';
        let meta: Record<string, unknown> = {};
        if (metaHeader) {
          if (metaHeader.length > 12000) throw new HttpException('Render metadata is too large.', 400);
          try {
            const parsedMeta = JSON.parse(Buffer.from(metaHeader, 'base64').toString('utf8'));
            if (parsedMeta && typeof parsedMeta === 'object' && !Array.isArray(parsedMeta)) meta = parsedMeta as Record<string, unknown>;
          } catch { throw new HttpException('Render metadata header is invalid.', 400); }
        }
        if (JSON.stringify(meta).length > 8000) throw new HttpException('Render metadata is too large.', 400);
        const safeName = filenameHeader.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').replace(/\.(mp4|webm)$/i, '') || 'catalog-video';
        const filename = `${safeName.slice(0, 100)}.${ext}`;
        const id = randomUUID(); const token = randomBytes(32).toString('hex');
        let storagePath: string;
        if (media.storage.enabled) {
          const key = `public-renders/${id}.${ext}`;
          await media.storage.upload(key, bytes, mime);
          storagePath = 'supabase://' + key;
        } else {
          const dir = path.join(config.MEDIA_DIR, 'public-renders');
          await mkdir(dir, { recursive: true });
          await writeFile(path.join(dir, `${id}.${ext}`), bytes);
          storagePath = `public-renders/${id}.${ext}`;
        }
        await db.query('INSERT INTO public_renders(id,token_hash,storage_path,filename,mime,bytes,meta,ip_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
          [id, digest(token), storagePath, filename, mime, bytes.length, JSON.stringify(meta), digest(req.ip || 'unknown')]);
        return send({ id, url: `${publicOrigin(req)}/api/public/render/${token}`, bytes: bytes.length, mime, filename });
      }
      if (method === 'GET' && /^\/public\/render\/[a-f0-9]{64}$/.test(route)) {
        const token = route.split('/').at(-1)!;
        const [render] = await db.query('SELECT storage_path,filename,mime FROM public_renders WHERE token_hash=$1', [digest(token)]);
        if (!render) throw new HttpException('Public video not found', 404);
        const file = await media.materialize(render.storage_path);
        res.setHeader('Content-Type', render.mime);
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.setHeader('Content-Disposition', `inline; filename="${render.filename.replace(/[^a-zA-Z0-9._-]+/g, '-')}"`);
        return res.sendFile(file);
      }
      if (method === 'GET' && route === '/metrics') {
        const token=req.get('authorization')?.replace(/^Bearer\s+/i,'');
        if(config.NODE_ENV==='production'&&(!config.METRICS_TOKEN||token!==config.METRICS_TOKEN))return res.status(404).end();
        return res.type('text/plain; version=0.0.4; charset=utf-8').send(await metricsText());
      }
      if (method === 'POST' && (route === '/register' || route === '/login')) {
        if (route === '/register' && config.LOCAL_DEMO_MODE !== 'true' && config.PUBLIC_REGISTRATION_ENABLED !== 'true') {
          throw new HttpException('Hosted sign-up is currently closed.', 403);
        }
        const session = route === '/register'
          ? await (async () => { const p = registration.parse(body); return auth.register(p.username,p.password,p.brand || p.username,req.ip || 'unknown'); })()
          : await (async () => { const p = credentials.parse(body); return auth.login(p.username,p.password,req.ip || 'unknown'); })();
        res.cookie('grapes_session',session.token,{httpOnly:true,sameSite:'strict',secure:config.NODE_ENV==='production',maxAge:86400000,path:'/'});
        return send({ok:true});
      }
      // Feed links are bearer URLs for approved catalog videos; Meta does not need a workspace cookie.
      if (method === 'GET' && /^\/public\/media\/[a-f0-9]{64}$/.test(route)) {
        const token=route.split('/').at(-1)!;
        const [asset]=await db.query(`SELECT a.path FROM public_media_tokens t JOIN assets a ON a.id=t.asset_id
          JOIN reels r ON r.asset_id=a.id AND r.tenant_id=a.tenant_id
          JOIN products p ON p.id=r.product_id AND p.tenant_id=r.tenant_id
          WHERE t.token_hash=$1 AND r.review_status='approved' AND r.status='complete' AND p.available=true`,[digest(token)]);
        if(!asset) throw new HttpException('Approved video link not found',404);
        res.setHeader('Cache-Control','public, max-age=300');
        res.type('video/mp4');
        return res.sendFile(await media.materialize(asset.path));
      }
      const user = await auth.resolve(req.cookies?.grapes_session);
      if (method !== 'GET') {
        const origin = req.get('origin');
        if (origin && origin !== config.FRONTEND_URL && origin !== `${req.protocol}://${req.get('host')}`) throw new HttpException('Origin is not allowed',403);
      }
      if (method === 'POST' && route === '/logout') { await auth.logout(req.cookies.grapes_session); res.clearCookie('grapes_session',{path:'/'}); return send({ok:true}); }
      const canManageBudget = ['development', 'test'].includes(config.NODE_ENV);
      if (method === 'GET' && route === '/workflow') return send(graph.topology());
      if (method === 'GET' && route === '/models') return send({
        ...await models.list(),
        localMode:config.LOCAL_DEMO_MODE==='true',
        videoOptions: videoOptions(config,readiness(config).canGenerateVideo),
        media: {
          video: config.LOCAL_DEMO_MODE==='true'?'Source photo motion':config.HF_SPACE_ID || 'Source photo motion',
          narration: config.LOCAL_DEMO_MODE==='true'?'Silent export':config.TTS_PROVIDER === 'piper' ? 'Piper' : config.ELEVENLABS_MODEL_ID,
          captions: config.LOCAL_DEMO_MODE==='true'?'Catalog text overlays':config.GROQ_WHISPER_MODEL,
        },
      });
      if (method === 'GET' && route === '/me') return send({...user,canManageBudget,localMode:config.LOCAL_DEMO_MODE==='true'});
      if (method === 'POST' && route === '/budget/limits') {
        if (!canManageBudget) throw new HttpException('Budget limits are managed by the operator',403);
        const p=z.object({scope:z.enum(['shared','brand']),seconds:z.number().finite().min(0).max(1000000),credits:z.number().int().min(0).max(1000000)}).parse(body);
        try { await budget.updateLimits(user.tenant_id,p.scope,p.seconds,p.credits); }
        catch(e) { throw new HttpException((e as Error).message,409); }
        return send({ok:true});
      }
      // Tenant-filtered dashboard read model: combine catalog, workflow status, activity, budget, and quota data.
      if (method === 'GET' && route === '/dashboard') {
        const catalogs = await db.query(`SELECT c.*,count(p.id)::int AS product_count FROM catalogs c LEFT JOIN products p ON p.catalog_id=c.id AND p.tenant_id=c.tenant_id WHERE c.tenant_id=$1 GROUP BY c.id ORDER BY c.created_at DESC`,[user.tenant_id]);
        const batches = await db.query('SELECT * FROM batches WHERE tenant_id=$1 ORDER BY created_at DESC',[user.tenant_id]);
        const reels = await db.query(`SELECT r.*,p.title,p.price,p.currency,p.image_url,p.available,p.facts FROM reels r JOIN products p ON p.id=r.product_id AND p.tenant_id=r.tenant_id WHERE r.tenant_id=$1 ORDER BY r.batch_id,r.rank`,[user.tenant_id]);
        const shots = await db.query(`SELECT DISTINCT ON (reel_id,ordinal) id,reel_id,ordinal,version,plan,decision,status,asset_id,actual_mode,critic,comment,progress FROM shots WHERE tenant_id=$1 ORDER BY reel_id,ordinal,version DESC`,[user.tenant_id]);
        const jobs = await db.query(`SELECT j.id,j.batch_id,j.reel_id,j.kind,
          CASE WHEN j.status='needs_person' AND EXISTS(SELECT 1 FROM reels r WHERE r.id=j.reel_id AND r.tenant_id=j.tenant_id AND r.status='complete') THEN 'superseded' ELSE j.status END AS status,
          j.attempts,j.error FROM jobs j WHERE j.tenant_id=$1 ORDER BY j.created_at DESC`,[user.tenant_id]);
        const logs = await db.query('SELECT provider,model,operation,status,attempt,input_units,output_units,duration_ms,cost_usd,cost_source,error,created_at,trace_id,run_id,job_id,batch_id,reel_id,shot_id,shot_version,graph_node,agent_name,prompt_version,prompt_hash FROM ai_calls WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 300',[user.tenant_id]);
        for (const batch of batches) {
          const batchReels = reels.filter(r => r.batch_id === batch.id);
          const finished = batchReels.filter(r => r.status === 'complete');
          batch.finished_reels = finished.length;
          batch.genuine_video_reels = finished.filter(r => shots.some(s => s.reel_id === r.id && s.actual_mode === 'video')).length;
          batch.assignment_complete = batch.finished_reels >= 5 && batch.genuine_video_reels >= 2;
        }
        return send({catalogs,batches,reels,shots,jobs,logs,budgets:await budget.snapshot(user.tenant_id),providerQuotas:await providerQuotas(db,config,req.query.refreshQuota==='1'),readiness:readiness(config)});
      }
      // Import/catalog routes call Catalog and always scope database reads to the authenticated tenant.
      if (method === 'POST' && route === '/catalog/mock') return send(await catalog.mock(user.tenant_id,'default'));
      if (method === 'POST' && route === '/catalog/mock-shop') {
        const p = z.object({ search: z.string().trim().max(80).default('') }).parse(body);
        return send(await catalog.mockShop(user.tenant_id, p.search));
      }
      if (method === 'POST' && route === '/catalog/csv') { const p=z.object({csv:z.string().max(2000000),name:z.string().min(1).max(100)}).parse(body); return send(await catalog.csv(user.tenant_id,p.csv,p.name)); }
      if (method === 'POST' && /^\/catalog\/[a-f0-9-]+\/sync$/.test(route)) {
        const catalogId=idSchema.parse(route.split('/')[2]);
        const p=z.object({csv:z.string().max(2000000)}).parse(body);
        return send(await catalog.syncCsv(user.tenant_id,catalogId,p.csv));
      }
      if (method === 'POST' && route === '/catalog/product') {
        const p = z.object({ catalogId:idSchema.optional(), name:z.string().trim().min(1).max(100),
          title:z.string().trim().min(1).max(200), price:z.number().finite().min(0).max(999999999),
          currency:z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/), image_url:z.string().max(2048),
          description:z.string().trim().max(4000).default(''),
        }).parse(body);
        const { catalogId, name, ...product } = p;
        return send(await catalog.addProduct(user.tenant_id,name,product,catalogId));
      }
      if (method === 'GET' && /^\/catalog\/[^/]+\/products$/.test(route)) {
        const id=idSchema.parse(route.split('/')[2]); return send(await db.query('SELECT id,source_id,title,price,currency,image_url,facts,available FROM products WHERE tenant_id=$1 AND catalog_id=$2 ORDER BY title',[user.tenant_id,id]));
      }
      if (method === 'PATCH' && /^\/products\/[a-f0-9-]+$/.test(route)) {
        const productId=idSchema.parse(route.split('/')[2]);
        const p=z.object({title:z.string().trim().min(1).max(200).optional(),price:z.number().finite().min(0).max(999999999).optional(),currency:z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional()}).refine(value=>Object.keys(value).length>0).parse(body);
        const [updated]=await db.query(`UPDATE products SET title=COALESCE($1,title),price=COALESCE($2,price),currency=COALESCE($3,currency),
          facts=facts || jsonb_strip_nulls(jsonb_build_object('title',$1,'price',$2,'currency',$3))
          WHERE id=$4 AND tenant_id=$5 AND available=true RETURNING id`,[p.title??null,p.price??null,p.currency??null,productId,user.tenant_id]);
        if(!updated)throw new HttpException('Available product not found',404);
        await db.query("UPDATE reels SET review_status='pending' WHERE product_id=$1 AND tenant_id=$2 AND status='complete'",[productId,user.tenant_id]);
        return send({ok:true,productId});
      }
      if (method === 'GET' && route === '/template') {
        const [saved]=await db.query('SELECT template FROM template_settings WHERE tenant_id=$1',[user.tenant_id]);
        return send({template:saved?.template??{brandName:user.brand,logoUrl:'',brandColor:'#657c52',benefitLine:'Shop the collection'}});
      }
      if (method === 'PUT' && route === '/template') {
        const template=z.object({brandName:z.string().trim().max(80),logoUrl:z.string().max(2048).refine(value=>!value||value.startsWith('https://'),'Logo must use HTTPS'),brandColor:z.string().regex(/^#[0-9a-fA-F]{6}$/),benefitLine:z.string().trim().max(100)}).strict().parse(body);
        await db.query(`INSERT INTO template_settings(tenant_id,template) VALUES($1,$2)
          ON CONFLICT(tenant_id) DO UPDATE SET template=EXCLUDED.template,updated_at=now()`,[user.tenant_id,JSON.stringify(template)]);
        return send({template});
      }
      if (method === 'GET' && route === '/feed.csv') {
        const rows=await db.query(`SELECT DISTINCT ON (p.id) p.source_id AS id,p.title,p.price,p.currency,p.available,p.image_url,r.asset_id
          FROM products p JOIN reels r ON r.product_id=p.id AND r.tenant_id=p.tenant_id
          JOIN batches b ON b.id=r.batch_id AND b.tenant_id=r.tenant_id
          WHERE p.tenant_id=$1 AND p.available=true AND r.status='complete' AND r.review_status='approved' AND r.asset_id IS NOT NULL
          ORDER BY p.id,b.created_at DESC`,[user.tenant_id]);
        if(!rows.length) throw new HttpException('Approve at least one finished SKU video before exporting the feed.',409);
        const csvCell=(value:unknown)=>`"${String(value??'').replaceAll('"','""')}"`;
        const base=config.NODE_ENV==='production'?new URL(config.FRONTEND_URL).origin:`${req.protocol}://${req.get('host')}`;
        const records=['id,title,price,availability,image_link,video[0].url'];
        for(const row of rows){
          const token=randomBytes(32).toString('hex');
          await db.query(`INSERT INTO public_media_tokens(asset_id,token_hash) VALUES($1,$2)
            ON CONFLICT(asset_id) DO UPDATE SET token_hash=EXCLUDED.token_hash,created_at=now()`,[row.asset_id,digest(token)]);
          records.push([row.id,row.title,`${Number(row.price).toFixed(2)} ${row.currency}`,'in stock',row.image_url,`${base}/api/public/media/${token}`].map(csvCell).join(','));
        }
        res.setHeader('Cache-Control','private, no-store');
        res.setHeader('Content-Disposition','attachment; filename="catalog-video-supplementary-feed.csv"');
        return res.type('text/csv; charset=utf-8').send(`\uFEFF${records.join('\r\n')}\r\n`);
      }
      // Reel detail combines decisions, provider calls, quota events, jobs, shot versions, and stage history for review.
      if (method === 'GET' && /^\/reels\/[^/]+\/details$/.test(route)) {
        const reelId=idSchema.parse(route.split('/')[2]);
        const [reel]=await db.query(`SELECT r.id,r.batch_id,r.product_id,r.selection,r.status,r.review_status,p.title,p.price,p.currency
          FROM reels r JOIN products p ON p.id=r.product_id AND p.tenant_id=r.tenant_id WHERE r.id=$1 AND r.tenant_id=$2`,[reelId,user.tenant_id]);
        if(!reel) throw new HttpException('Reel not found',404);
        const versions=await db.query('SELECT id,ordinal,version,plan,decision,status,asset_id,actual_mode,critic,comment,progress FROM shots WHERE tenant_id=$1 AND reel_id=$2 ORDER BY ordinal,version',[user.tenant_id,reelId]);
        const reservations=await db.query(`SELECT res.id,res.seconds,res.credits,res.status FROM reservations res
          WHERE res.tenant_id=$1 AND EXISTS(SELECT 1 FROM shots s WHERE s.tenant_id=res.tenant_id AND s.reel_id=$2 AND res.id LIKE s.id || ':i2v:%') ORDER BY res.id`,[user.tenant_id,reelId]);
        const events=await db.query(`SELECT e.reservation_id,e.outcome,e.reason,e.details,e.created_at FROM budget_events e
          WHERE e.tenant_id=$1 AND EXISTS(SELECT 1 FROM shots s WHERE s.tenant_id=e.tenant_id AND s.reel_id=$2 AND e.reservation_id LIKE s.id || ':i2v:%') ORDER BY e.created_at`,[user.tenant_id,reelId]);
        const calls=await db.query(`SELECT c.call_key,c.provider,c.model,c.operation,c.status,c.attempt,c.input_units,c.output_units,c.duration_ms,c.cost_usd,c.cost_source,c.error,c.created_at,c.trace_id,c.run_id,c.job_id,c.batch_id,c.reel_id,c.shot_id,c.shot_version,c.graph_node,c.agent_name,c.prompt_version,c.prompt_hash FROM ai_calls c
          WHERE c.tenant_id=$1 AND (c.call_key LIKE $1 || ':' || $2 || ':%' OR c.call_key LIKE $1 || ':' || $3 || ':planner:%'
          OR EXISTS(SELECT 1 FROM shots s WHERE s.tenant_id=c.tenant_id AND s.reel_id=$2 AND c.call_key LIKE $1 || ':' || s.id || ':%')) ORDER BY c.created_at`,[user.tenant_id,reelId,reel.batch_id]);
        const [source]=await db.query("SELECT id FROM assets WHERE tenant_id=$1 AND reel_id=$2 AND kind='source' ORDER BY created_at DESC LIMIT 1",[user.tenant_id,reelId]);
        const jobs=await db.query('SELECT kind,status,attempts,error,created_at FROM jobs WHERE tenant_id=$1 AND reel_id=$2 ORDER BY created_at',[user.tenant_id,reelId]);
        const shotEvents=await db.query(`SELECT e.shot_id,e.stage,e.state,e.message,e.created_at FROM shot_events e JOIN shots s ON s.id=e.shot_id AND s.tenant_id=e.tenant_id WHERE e.tenant_id=$1 AND s.reel_id=$2 ORDER BY e.id DESC LIMIT 60`,[user.tenant_id,reelId]);
        for (const call of calls) if(call.error) call.error=String(call.error).replace(/[A-Za-z0-9+/=]{160,}/g,'[binary data omitted]').slice(0,500);
        return send({reel,shots:versions,reservations,events,calls,sourceAssetId:source?.id??null,jobs,shotEvents});
      }
      if (method === 'GET' && /^\/shots\/[^/]+\/generated$/.test(route)) {
        const shotId=idSchema.parse(route.split('/')[2]);
        const [shot]=await db.query('SELECT id FROM shots WHERE id=$1 AND tenant_id=$2',[shotId,user.tenant_id]);
        if(!shot) throw new HttpException('Shot not found',404);
        const [generatedAsset]=await db.query("SELECT path FROM assets WHERE tenant_id=$1 AND shot_id=$2 AND kind='generated' ORDER BY created_at DESC LIMIT 1",[user.tenant_id,shotId]);
        if(generatedAsset) return res.sendFile(await media.materialize(generatedAsset.path));
        const [call]=await db.query(`SELECT response FROM ai_calls WHERE tenant_id=$1 AND operation='image_to_video' AND status='succeeded'
          AND call_key LIKE $1 || ':' || $2 || ':i2v:%' ORDER BY created_at DESC LIMIT 1`,[user.tenant_id,shotId]);
        const stored=call?.response?.path;
        if(typeof stored!=='string') throw new HttpException('Generated clip is unavailable',404);
        return res.sendFile(await media.materialize(stored));
      }
      // Batch creation is intentionally fast: persist an idempotent batch and queue job; worker performs slow work later.
      if (method === 'POST' && route === '/batches') {
        const p=z.object({catalogId:z.string().uuid(),idempotencyKey:z.string().uuid(),models:modelSelections.optional(),
          videoModel:videoModelSchema.optional(),
          template:z.object({brandName:z.string().trim().max(80).default(''),logoUrl:z.string().max(2048).refine(value=>!value||value.startsWith('https://'),'Logo must use HTTPS').default(''),brandColor:z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#657c52'),benefitLine:z.string().trim().max(100).default('Shop the collection')}).optional(),
          productIds:z.array(idSchema).min(1).max(3).refine(ids => new Set(ids).size === ids.length).optional(),
        }).parse(body);
        const templateFlow=Boolean(p.template);
        if (!templateFlow && !readiness(config).canRender) throw new HttpException('Provider settings are missing. Check /api/health before starting a batch.',409);
        const [prior] = await db.query('SELECT * FROM batches WHERE tenant_id=$1 AND idempotency_key=$2',[user.tenant_id,p.idempotencyKey]);
        if (prior) {
          if (prior.catalog_id !== p.catalogId) throw new HttpException('Idempotency key already belongs to another catalog',409);
          return send(prior);
        }
        if (!templateFlow && p.videoModel && !videoOptions(config,readiness(config).canGenerateVideo).some(option => option.id === p.videoModel)) {
          throw new HttpException('The selected video model is unavailable',400);
        }
        const selected = templateFlow ? {} : await models.validate(p.models ?? {});
        const result = await db.transaction(async tx => {
          const [cat]=await tx.query(`SELECT c.id, (SELECT count(*)::int FROM products p
            WHERE p.catalog_id=c.id AND p.tenant_id=c.tenant_id) AS product_count
            FROM catalogs c WHERE c.id=$1 AND c.tenant_id=$2`,[p.catalogId,user.tenant_id]);
          if(!cat) throw new HttpException('Catalog not found',404);
          if (p.productIds) {
            const [match] = await tx.query(`SELECT count(*)::int AS total FROM products
              WHERE tenant_id=$1 AND catalog_id=$2 AND available=true AND id=ANY($3::text[])`,[user.tenant_id,p.catalogId,p.productIds]);
            if (match.total !== p.productIds.length) throw new HttpException('Choose products from the selected catalog',400);
          } else if (cat.product_count < 5) throw new HttpException('Select at least one available SKU before rendering',400);
          const id=randomUUID();
          const [created]=await tx.query(`INSERT INTO batches(id,tenant_id,catalog_id,idempotency_key,model_selections,product_ids,video_model,template)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (tenant_id,idempotency_key) DO NOTHING RETURNING *`,[id,user.tenant_id,p.catalogId,p.idempotencyKey,JSON.stringify(selected),p.productIds ? JSON.stringify(p.productIds) : null,p.videoModel ?? null,JSON.stringify(p.template ?? {})]);
          if (!created) {
            const [existing] = await tx.query('SELECT * FROM batches WHERE tenant_id=$1 AND idempotency_key=$2',[user.tenant_id,p.idempotencyKey]);
            if (existing.catalog_id !== p.catalogId) throw new HttpException('Idempotency key already belongs to another catalog',409);
            return existing;
          }
          await tx.query('INSERT INTO jobs(id,tenant_id,batch_id,kind) VALUES($1,$2,$3,$4)',[randomUUID(),user.tenant_id,id,'batch']);
          return created;
        });
        return send(result);
      }
      // Review changes are recorded as events so decisions remain auditable.
      if (method === 'POST' && /^\/reels\/[^/]+\/review$/.test(route)) {
        const reel=idSchema.parse(route.split('/')[2]); const p=z.object({action:z.enum(['approved','rejected']),comment:z.string().max(1000).default('')}).parse(body);
        if(p.action==='rejected' && !p.comment.trim()) throw new HttpException('A rejection needs a reason',400);
        await db.transaction(async tx => {
          const [r]=await tx.query("UPDATE reels SET review_status=$1 WHERE id=$2 AND tenant_id=$3 AND status='complete' RETURNING id",[p.action,reel,user.tenant_id]);
          if(!r) throw new HttpException('Finished reel not found',404);
          await tx.query('INSERT INTO review_events(id,tenant_id,reel_id,user_id,action,comment) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),user.tenant_id,reel,user.id,p.action,p.comment]);
        }); return send({ok:true});
      }
      // Normal shot redo creates a new version and job, preserving the other shots and their asset IDs.
      if (method === 'POST' && /^\/shots\/[^/]+\/redo$/.test(route)) {
        const shotId=idSchema.parse(route.split('/')[2]); const p=z.object({comment:z.string().min(1).max(1000),idempotencyKey:z.string().uuid()}).parse(body);
        await db.transaction(async tx => {
          const [s]=await tx.query('SELECT * FROM shots WHERE id=$1 AND tenant_id=$2 FOR UPDATE',[shotId,user.tenant_id]);
          if(!s) throw new HttpException('Shot not found',404);
          await tx.query('SELECT id FROM reels WHERE id=$1 AND tenant_id=$2 FOR UPDATE',[s.reel_id,user.tenant_id]);
          const [active]=await tx.query("SELECT id FROM jobs WHERE reel_id=$1 AND tenant_id=$2 AND status IN ('queued','running')",[s.reel_id,user.tenant_id]);
          if (active) throw new HttpException('This reel already has work in progress',409);
          const [event]=await tx.query(`INSERT INTO review_events(id,tenant_id,reel_id,shot_id,user_id,action,comment,idempotency_key) VALUES($1,$2,$3,$4,$5,'redo',$6,$7) ON CONFLICT(tenant_id,idempotency_key) DO NOTHING RETURNING id`,[randomUUID(),user.tenant_id,s.reel_id,s.id,user.id,p.comment,p.idempotencyKey]);
          if (!event) return;
          const [latest]=await tx.query('SELECT * FROM shots WHERE reel_id=$1 AND ordinal=$2 ORDER BY version DESC LIMIT 1',[s.reel_id,s.ordinal]);
          if (latest.id!==s.id || s.status!=='complete') throw new HttpException('Shot is already being revised',409);
          const [reel]=await tx.query('SELECT * FROM reels WHERE id=$1 AND tenant_id=$2',[s.reel_id,user.tenant_id]);
          const newId=randomUUID(); const plan=s.plan;
          await tx.query('INSERT INTO shots(id,tenant_id,reel_id,ordinal,version,plan,decision,comment) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[newId,user.tenant_id,s.reel_id,s.ordinal,s.version+1,JSON.stringify(plan),JSON.stringify(s.decision),p.comment]);
          await tx.query("UPDATE reels SET status='queued',review_status='pending' WHERE id=$1 AND tenant_id=$2",[s.reel_id,user.tenant_id]);
          await tx.query("UPDATE batches SET status='running',error=NULL WHERE id=$1 AND tenant_id=$2",[reel.batch_id,user.tenant_id]);
          await tx.query('INSERT INTO jobs(id,tenant_id,batch_id,reel_id,shot_id,kind) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),user.tenant_id,reel.batch_id,s.reel_id,newId,'redo']);
        }); return send({ok:true});
      }
      // Explicit fresh I2V path for an uncertain/failed generation; distinct from retrying a saved workflow result.
      if (method === 'POST' && /^\/shots\/[^/]+\/fresh-generation$/.test(route)) {
        const shotId=idSchema.parse(route.split('/')[2]);
        const p=z.object({comment:z.string().min(1).max(1000),idempotencyKey:z.string().uuid()}).parse(body);
        await db.transaction(async tx=>{
          const [shot]=await tx.query('SELECT * FROM shots WHERE id=$1 AND tenant_id=$2 FOR UPDATE',[shotId,user.tenant_id]);
          if(!shot) throw new HttpException('Shot not found',404);
          const [latest]=await tx.query('SELECT id,version FROM shots WHERE tenant_id=$1 AND reel_id=$2 AND ordinal=$3 ORDER BY version DESC LIMIT 1',[user.tenant_id,shot.reel_id,shot.ordinal]);
          const [reel]=await tx.query("SELECT batch_id,status FROM reels WHERE id=$1 AND tenant_id=$2 FOR UPDATE",[shot.reel_id,user.tenant_id]);
          if(latest.id!==shot.id) throw new HttpException('Only the current shot can be restarted this way',409);
          const recoverFailed=shot.status!=='complete'&&reel.status==='needs_person';
          const regenerateCompleted=shot.status==='complete'&&reel.status==='complete'&&shot.decision?.mode==='video';
          if(!recoverFailed&&!regenerateCompleted) throw new HttpException('This shot cannot start a fresh image-to-video attempt in its current state',409);
          const [active]=await tx.query("SELECT id FROM jobs WHERE reel_id=$1 AND tenant_id=$2 AND status IN ('queued','running')",[shot.reel_id,user.tenant_id]);
          if(active) throw new HttpException('This reel already has work in progress',409);
          const [event]=await tx.query(`INSERT INTO review_events(id,tenant_id,reel_id,shot_id,user_id,action,comment,idempotency_key) VALUES($1,$2,$3,$4,$5,'fresh_generation',$6,$7) ON CONFLICT(tenant_id,idempotency_key) DO NOTHING RETURNING id`,[randomUUID(),user.tenant_id,shot.reel_id,shot.id,user.id,p.comment,p.idempotencyKey]);
          if(!event) return null;
          const newId=randomUUID();
          await tx.query('INSERT INTO shots(id,tenant_id,reel_id,ordinal,version,plan,decision,comment,status,progress) VALUES($1,$2,$3,$4,$5,$6,$7,$8,\'queued\',$9)',[newId,user.tenant_id,shot.reel_id,shot.ordinal,shot.version+1,JSON.stringify(shot.plan),JSON.stringify({...shot.decision,fresh_generation:true}),p.comment,JSON.stringify({stage:'queued',message:'Waiting to retry this shot with a new video generation.',state:'queued',updated_at:new Date().toISOString()})]);
          await tx.query("INSERT INTO shot_events(tenant_id,shot_id,stage,state,message) VALUES($1,$2,'queued','queued','Waiting to retry this shot with a new video generation.')",[user.tenant_id,newId]);
          await tx.query("UPDATE reels SET status='queued',error=NULL WHERE id=$1 AND tenant_id=$2",[shot.reel_id,user.tenant_id]);
          await tx.query("UPDATE batches SET status='running',error=NULL WHERE id=$1 AND tenant_id=$2",[reel.batch_id,user.tenant_id]);
          await tx.query('INSERT INTO jobs(id,tenant_id,batch_id,reel_id,shot_id,kind) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),user.tenant_id,reel.batch_id,shot.reel_id,newId,'redo']);
          return newId;
        });
        return send({ok:true});
      }
      // Retry known-safe jobs; ambiguous provider submissions must be explicitly reconciled via a fresh generation.
      if (method === 'POST' && /^\/jobs\/[^/]+\/retry$/.test(route)) {
        const id=idSchema.parse(route.split('/')[2]);
        const [previous]=await db.query("SELECT error FROM jobs WHERE id=$1 AND tenant_id=$2 AND status='needs_person'",[id,user.tenant_id]);
        if(previous && /uncertain provider|needs reconciliation|reconcile before/i.test(previous.error||'')) throw new HttpException('This generation has an uncertain provider result. Open the unfinished hero shot and use Start a fresh generation to request a new attempt.',409);
        const [job]=await db.query("UPDATE jobs SET status='queued',error=NULL WHERE id=$1 AND tenant_id=$2 AND status='needs_person' RETURNING *",[id,user.tenant_id]);
        if(!job) throw new HttpException('Job not available to retry',404); return send({ok:true});
      }
      if (method === 'GET' && /^\/assets\/[^/]+$/.test(route)) {
        const id=idSchema.parse(route.split('/')[2]); const [asset]=await db.query('SELECT * FROM assets WHERE id=$1 AND tenant_id=$2',[id,user.tenant_id]);
        if(!asset) throw new HttpException('Asset not found',404);
        return res.sendFile(await media.materialize(asset.path));
      }
      throw new HttpException('Not found',404);
    } catch (e) {
      if (e instanceof ZodError) return res.status(400).json({error:e.issues.map(i=>`${i.path.join('.')}: ${i.message}`).join('; ')});
      if (e instanceof PublicFetchError) return res.status(e.status).json({error:e.message});
      if (e instanceof HttpException) return res.status(e.getStatus()).json({error:e.message});
      appLog.error('http.request.failed',{errorType:(e as Error)?.name||'UnknownError'}); return res.status(500).json({error:'Request failed. Check the server log.'});
    }
  }
}
@Module({controllers:[Api]}) class AppModule {}
// Configure Nest/Express middleware, same-origin browser access, built frontend serving, local bind, and worker start.
async function startWeb() {
  const app=await NestFactory.create(AppModule,{bodyParser:false});
  app.getHttpAdapter().getInstance().set('trust proxy',1);
  app.use(express.json({limit:'16mb'}));
  app.use('/api/public/renders', express.raw({type:['video/mp4','video/webm'],limit:'12mb'}));
  app.use(cookieParser());
  app.use((req:Request,res:Response,next:express.NextFunction)=>{
    const started=Date.now(),route=req.path.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi,':id').replace(/\?.*$/,'');
    const requestId=randomUUID();
    res.setHeader('x-request-id',requestId);
    withLogContext({requestId},()=>{
      res.on('finish',()=>{
        const durationMs=Date.now()-started;
        httpRequests.inc({method:req.method,route,status:String(res.statusCode)});httpDuration.observe({method:req.method,route},durationMs/1000);
        appLog.info('http.request.completed',{httpMethod:req.method,httpRoute:route,httpStatus:res.statusCode,durationMs});
      });
      next();
    });
  });
  app.enableCors({origin:config.FRONTEND_URL,credentials:true});
  const frontend=path.resolve('../frontend/dist');
  if (existsSync(frontend)) {
    app.use(express.static(frontend));
    app.use((req:Request,res:Response,next:express.NextFunction) => req.method==='GET' && !req.path.startsWith('/api')
      ? res.sendFile(path.join(frontend,'index.html')) : next());
  }
  await app.listen(config.PORT,config.HOST);
  appLog.info('http.server.started',{host:config.HOST,port:config.PORT,processRole:config.PROCESS_ROLE});
  return app;
}
const app = config.PROCESS_ROLE === 'worker' ? undefined : await startWeb();
if (config.PROCESS_ROLE !== 'web') worker.start();
// Graceful shutdown halts queue polling before closing HTTP and database resources.
async function close() { worker.stop(); await app?.close(); await db.close(); await shutdownTelemetry(); }
process.on('SIGINT',()=>void close().then(()=>process.exit(0)));
process.on('SIGTERM',()=>void close().then(()=>process.exit(0)));
