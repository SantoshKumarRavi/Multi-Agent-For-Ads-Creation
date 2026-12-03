import 'reflect-metadata';
import { All, Controller, HttpException, Module, Req, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import express, { type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { z, ZodError } from 'zod';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { loadConfig, readiness } from './config.js';
import { Database } from './database.js';
import { Auth } from './auth.js';
import { Catalog } from './catalog.js';
import { Budget } from './budget.js';
import { Calls } from './calls.js';
import { Agents } from './agents.js';
import { Media } from './media.js';
import { Workflow } from './workflow.js';
import { Worker } from './worker.js';
import { providerQuotas } from './quotas.js';
import { reportProgress } from './progress.js';

// Bootstrap the process: load config, connect data, wire services, reconcile persisted state, then create the worker.
const config = loadConfig();
const db = await new Database().open(config);
const auth = new Auth(db,config), catalog = new Catalog(db), budget = new Budget(db,config), calls = new Calls(db,config);
const agents = new Agents(config,calls), media = new Media(config,db,calls,budget,agents), graph = new Workflow(db,config,agents,budget,media);
await budget.reconcileRejectedReservations();
await media.migrateExistingAssets();
const worker = new Worker(db,config,graph);
const credentials = z.object({username:z.string().regex(/^[a-zA-Z0-9_.-]{3,40}$/),password:z.string().min(8).max(200)});
const registration = credentials.extend({brand:z.string().min(1).max(80).optional()});
const idSchema = z.string().uuid();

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
      if (method === 'GET' && route === '/health') return send({ok:true, readiness:readiness(config)});
      if (method === 'POST' && (route === '/register' || route === '/login')) {
        const session = route === '/register'
          ? await (async () => { const p = registration.parse(body); return auth.register(p.username,p.password,p.brand || p.username); })()
          : await (async () => { const p = credentials.parse(body); return auth.login(p.username,p.password,req.ip || 'unknown'); })();
        res.cookie('grapes_session',session.token,{httpOnly:true,sameSite:'strict',secure:config.NODE_ENV==='production',maxAge:86400000,path:'/'});
        return send({ok:true});
      }
      const user = await auth.resolve(req.cookies?.grapes_session);
      if (method !== 'GET') {
        const origin = req.get('origin');
        if (origin && origin !== config.FRONTEND_URL && origin !== `${req.protocol}://${req.get('host')}`) throw new HttpException('Origin is not allowed',403);
      }
      if (method === 'POST' && route === '/logout') { await auth.logout(req.cookies.grapes_session); res.clearCookie('grapes_session',{path:'/'}); return send({ok:true}); }
      if (method === 'GET' && route === '/me') return send({...user,canManageBudget:true});
      if (method === 'POST' && route === '/budget/limits') {
        const p=z.object({scope:z.enum(['shared','brand']),seconds:z.number().finite().min(0).max(1000000),credits:z.number().int().min(0).max(1000000)}).parse(body);
        try { await budget.updateLimits(user.tenant_id,p.scope,p.seconds,p.credits); }
        catch(e) { throw new HttpException((e as Error).message,409); }
        return send({ok:true});
      }
      // Tenant-filtered dashboard read model: combine catalog, workflow status, activity, budget, and quota data.
      if (method === 'GET' && route === '/dashboard') {
        const catalogs = await db.query(`SELECT c.*,count(p.id)::int AS product_count FROM catalogs c LEFT JOIN products p ON p.catalog_id=c.id AND p.tenant_id=c.tenant_id WHERE c.tenant_id=$1 GROUP BY c.id ORDER BY c.created_at DESC`,[user.tenant_id]);
        const batches = await db.query('SELECT * FROM batches WHERE tenant_id=$1 ORDER BY created_at DESC',[user.tenant_id]);
        const reels = await db.query(`SELECT r.*,p.title,p.price,p.currency,p.image_url FROM reels r JOIN products p ON p.id=r.product_id AND p.tenant_id=r.tenant_id WHERE r.tenant_id=$1 ORDER BY r.batch_id,r.rank`,[user.tenant_id]);
        const shots = await db.query(`SELECT DISTINCT ON (reel_id,ordinal) id,reel_id,ordinal,version,plan,decision,status,asset_id,actual_mode,critic,comment,progress FROM shots WHERE tenant_id=$1 ORDER BY reel_id,ordinal,version DESC`,[user.tenant_id]);
        const jobs = await db.query(`SELECT j.id,j.batch_id,j.reel_id,j.kind,
          CASE WHEN j.status='needs_person' AND EXISTS(SELECT 1 FROM reels r WHERE r.id=j.reel_id AND r.tenant_id=j.tenant_id AND r.status='complete') THEN 'superseded' ELSE j.status END AS status,
          j.attempts,j.error FROM jobs j WHERE j.tenant_id=$1 ORDER BY j.created_at DESC`,[user.tenant_id]);
        const logs = await db.query('SELECT provider,model,operation,status,attempt,input_units,output_units,duration_ms,cost_usd,cost_source,error,created_at FROM ai_calls WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 50',[user.tenant_id]);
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
      if (method === 'POST' && route === '/catalog/csv') { const p=z.object({csv:z.string().max(2000000),name:z.string().min(1).max(100)}).parse(body); return send(await catalog.csv(user.tenant_id,p.csv,p.name)); }
      if (method === 'GET' && /^\/catalog\/[^/]+\/products$/.test(route)) {
        const id=idSchema.parse(route.split('/')[2]); return send(await db.query('SELECT id,title,price,currency,image_url,facts FROM products WHERE tenant_id=$1 AND catalog_id=$2',[user.tenant_id,id]));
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
        const calls=await db.query(`SELECT c.call_key,c.provider,c.model,c.operation,c.status,c.attempt,c.input_units,c.output_units,c.duration_ms,c.cost_usd,c.cost_source,c.error,c.created_at FROM ai_calls c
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
        if (!readiness(config).canRender) throw new HttpException('Cloud calls are paused or provider settings are missing. Check /api/health before starting a batch.',409);
        const p=z.object({catalogId:z.string().uuid(),idempotencyKey:z.string().uuid()}).parse(body);
        const result = await db.transaction(async tx => {
          const [cat]=await tx.query('SELECT id FROM catalogs WHERE id=$1 AND tenant_id=$2',[p.catalogId,user.tenant_id]);
          if(!cat) throw new HttpException('Catalog not found',404);
          const [same]=await tx.query('SELECT * FROM batches WHERE tenant_id=$1 AND (idempotency_key=$2 OR catalog_id=$3)',[user.tenant_id,p.idempotencyKey,p.catalogId]);
          if(same) { if (same.catalog_id !== p.catalogId) throw new HttpException('Idempotency key already belongs to another catalog',409); return same; }
          const id=randomUUID();
          const [created]=await tx.query(`INSERT INTO batches(id,tenant_id,catalog_id,idempotency_key) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING *`,[id,user.tenant_id,p.catalogId,p.idempotencyKey]);
          if (!created) return (await tx.query('SELECT * FROM batches WHERE tenant_id=$1 AND (idempotency_key=$2 OR catalog_id=$3)',[user.tenant_id,p.idempotencyKey,p.catalogId]))[0];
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
          await tx.query('INSERT INTO shots(id,tenant_id,reel_id,ordinal,version,plan,decision,comment,status,progress) VALUES($1,$2,$3,$4,$5,$6,$7,$8,\'queued\',$9)',[newId,user.tenant_id,shot.reel_id,shot.ordinal,shot.version+1,JSON.stringify(shot.plan),JSON.stringify({...shot.decision,fresh_generation:true}),p.comment,JSON.stringify({stage:'queued',message:'Waiting to retry this shot with a new Hugging Face generation.',state:'queued',updated_at:new Date().toISOString()})]);
          await tx.query("INSERT INTO shot_events(tenant_id,shot_id,stage,state,message) VALUES($1,$2,'queued','queued','Waiting to retry this shot with a new Hugging Face generation.')",[user.tenant_id,newId]);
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
      if (e instanceof HttpException) return res.status(e.getStatus()).json({error:e.message});
      console.error('Request failed:',(e as Error).message); return res.status(500).json({error:'Request failed. Check the server log.'});
    }
  }
}
@Module({controllers:[Api]}) class AppModule {}
// Configure Nest/Express middleware, same-origin browser access, built frontend serving, local bind, and worker start.
const app=await NestFactory.create(AppModule,{bodyParser:false});
app.use(express.json({limit:'3mb'})); app.use(cookieParser());
app.enableCors({origin:config.FRONTEND_URL,credentials:true});
const frontend=path.resolve('../frontend/dist');
if (existsSync(frontend)) { app.use(express.static(frontend)); app.use((req:Request,res:Response,next:express.NextFunction) => req.method==='GET' && !req.path.startsWith('/api') ? res.sendFile(path.join(frontend,'index.html')) : next()); }
await app.listen(config.PORT,'127.0.0.1'); worker.start();
console.log(`Catalog to Reels running at http://127.0.0.1:${config.PORT}`);
// Graceful shutdown halts queue polling before closing HTTP and database resources.
async function close() { worker.stop(); await app.close(); await db.close(); }
process.on('SIGINT',()=>void close().then(()=>process.exit(0)));
process.on('SIGTERM',()=>void close().then(()=>process.exit(0)));
