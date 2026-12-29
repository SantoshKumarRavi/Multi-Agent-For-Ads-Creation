import { randomUUID } from 'node:crypto';
import type { Database } from './database.js';
import type { Config } from './config.js';
import type { Workflow } from './workflow.js';
import { reportProgress } from './progress.js';
import { ProviderBusy } from './calls.js';
import { workflowDuration, workflowJobs, queueWait } from './telemetry.js';
import { telemetryTracer, SpanStatusCode } from './telemetry.js';
import { appLog } from './logger.js';

// In-process queue consumer instantiated by main.ts; it coordinates durable job rows with the LangGraph workflow.
export class Worker {
  private running = false;
  private active = 0;
  private timer?: NodeJS.Timeout;
  private id = randomUUID();
  constructor(private db: Database,private c: Config,private graph: Workflow) {}
  // main.ts starts polling after startup checks; tick immediately, then poll every 1.5 seconds.
  start() {
    if (this.c.WORKER_ENABLED !== 'true') return;
    // A deployment that is not allowed to make live provider calls must never claim queued jobs:
    // it would fail work that another authorized worker (sharing the same database) can process.
    if (this.c.LIVE_PROVIDER_CALLS_ENABLED !== 'true' || this.c.FREE_TIER_CONFIRMED !== 'true') {
      appLog.warn('worker.skipped', { reason: 'live_provider_calls_disabled' });
      return;
    }
    this.running = true; this.timer = setInterval(() => void this.tick(),1500); void this.tick();
  }
  // Stop future polling during graceful server shutdown.
  stop() { this.running = false; if (this.timer) clearInterval(this.timer); }
  // Atomically claim a queued/expired job, renew a lease while running, invoke a graph, and record outcomes.
  // Provider-capacity waits are requeued; uncertain or unrecoverable states are surfaced for human action.
  private async tick() {
    if (!this.running || this.active >= this.c.WORKER_CONCURRENCY) return;
    this.active++;
    try {
      const [job] = await this.db.transaction(async tx => {
        const [j] = await tx.query(`SELECT j.* FROM jobs j WHERE ((j.status='queued' AND j.available_at<=now()) OR (j.status='running' AND j.locked_until<now()))
          AND (j.reel_id IS NULL OR NOT EXISTS (SELECT 1 FROM jobs active WHERE active.reel_id=j.reel_id AND active.id<>j.id AND active.status='running' AND active.locked_until>=now()))
          ORDER BY j.created_at FOR UPDATE SKIP LOCKED LIMIT 1`);
        if (!j) return [];
        return tx.query(`UPDATE jobs SET status='running',locked_by=$1,locked_until=now()+interval '90 seconds',attempts=attempts+1 WHERE id=$2 RETURNING *`,[this.id,j.id]);
      });
      if (!job) return;
      const jobStarted=Date.now();
      appLog.info('workflow.job.started',{jobId:job.id,batchId:job.batch_id,reelId:job.reel_id||undefined,kind:job.kind,attempt:job.attempts+1});
      queueWait.observe({kind:job.kind},Math.max(0,(jobStarted-new Date(job.available_at).getTime())/1000));
      const heartbeat = setInterval(() => { void this.db.query("UPDATE jobs SET locked_until=now()+interval '90 seconds' WHERE id=$1 AND locked_by=$2 AND status='running'",[job.id,this.id]); },30000);
      await telemetryTracer.startActiveSpan('workflow.job',{attributes:{'app.job_id':job.id,'app.batch_id':job.batch_id,'app.reel_id':job.reel_id||'','workflow.kind':job.kind,'workflow.attempt':job.attempts+1}},async span=>{ try {
        if (job.kind === 'batch') await this.graph.batch(job.tenant_id,job.batch_id,job.id);
        else await this.graph.reel(job.tenant_id,job.batch_id,job.reel_id,job.id);
        if(job.reel_id) await this.db.query("UPDATE jobs SET status='superseded' WHERE reel_id=$1 AND tenant_id=$2 AND id<>$3 AND status='needs_person'",[job.reel_id,job.tenant_id,job.id]);
        await this.db.query("UPDATE jobs SET status='complete',locked_by=NULL,locked_until=NULL,error=NULL WHERE id=$1 AND locked_by=$2",[job.id,this.id]);
        workflowJobs.inc({kind:job.kind,status:'complete'});workflowDuration.observe({kind:job.kind},(Date.now()-jobStarted)/1000);
        appLog.info('workflow.job.completed',{jobId:job.id,batchId:job.batch_id,reelId:job.reel_id||undefined,kind:job.kind,durationMs:Date.now()-jobStarted});
      } catch (e) {
        if(!(e instanceof ProviderBusy)){span.recordException(e as Error);span.setStatus({code:SpanStatusCode.ERROR,message:(e as Error).message});}
        const message = (e as Error).message.slice(0,500);
        const [unfinished]=await this.db.query(`SELECT id FROM (
          SELECT DISTINCT ON(ordinal) id,ordinal,status FROM shots WHERE tenant_id=$1 AND reel_id=$2 ORDER BY ordinal,version DESC
          ) latest WHERE status<>'complete' ORDER BY ordinal LIMIT 1`,[job.tenant_id,job.reel_id]);
        if(e instanceof ProviderBusy) {
          appLog.warn('workflow.job.waiting_for_provider',{jobId:job.id,batchId:job.batch_id,reelId:job.reel_id||undefined,kind:job.kind,errorType:(e as Error).name});
          if(unfinished) await reportProgress(this.db,job.tenant_id,unfinished.id,'waiting_provider',message,'queued');
          await this.db.transaction(async tx=>{
            await tx.query("UPDATE jobs SET status='queued',available_at=now()+interval '15 seconds',locked_by=NULL,locked_until=NULL,error=NULL WHERE id=$1 AND locked_by=$2",[job.id,this.id]);
            await tx.query("UPDATE reels SET status='waiting_provider',error=NULL WHERE id=$1 AND tenant_id=$2",[job.reel_id,job.tenant_id]);
          });
          workflowJobs.inc({kind:job.kind,status:'waiting_provider'});workflowDuration.observe({kind:job.kind},(Date.now()-jobStarted)/1000);
          return;
        }
        if (unfinished) await reportProgress(this.db,job.tenant_id,unfinished.id,'attention',message,'needs_person');
        appLog.error('workflow.job.needs_attention',{jobId:job.id,batchId:job.batch_id,reelId:job.reel_id||undefined,kind:job.kind,errorType:(e as Error).name});
        await this.db.query("UPDATE jobs SET status='needs_person',locked_by=NULL,locked_until=NULL,error=$1 WHERE id=$2 AND locked_by=$3",[message,job.id,this.id]);
        if (job.reel_id) await this.db.query("UPDATE reels SET status='needs_person',error=$1 WHERE id=$2 AND tenant_id=$3",[message,job.reel_id,job.tenant_id]);
        else await this.db.query("UPDATE batches SET status='needs_person',error=$1 WHERE id=$2 AND tenant_id=$3",[message,job.batch_id,job.tenant_id]);
        workflowJobs.inc({kind:job.kind,status:'needs_person'});workflowDuration.observe({kind:job.kind},(Date.now()-jobStarted)/1000);
      } finally { clearInterval(heartbeat); span.end(); }
      });
      const [counts]=await this.db.query(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE r.status='complete')::int AS finished
        FROM reels r WHERE r.batch_id=$1 AND r.tenant_id=$2`,[job.batch_id,job.tenant_id]);
      const [pending]=await this.db.query("SELECT count(*)::int AS count FROM jobs WHERE batch_id=$1 AND tenant_id=$2 AND status IN ('queued','running')",[job.batch_id,job.tenant_id]);
      const [batch]=await this.db.query('SELECT product_ids FROM batches WHERE id=$1 AND tenant_id=$2',[job.batch_id,job.tenant_id]);
      if (counts.total===(batch?.product_ids?.length ?? 5) && counts.finished===counts.total && pending.count===0) {
        await this.db.query("UPDATE batches SET status='complete',error=NULL WHERE id=$1 AND tenant_id=$2",[job.batch_id,job.tenant_id]);
      }
    } catch (e) { appLog.error('worker.tick.failed',{workerId:this.id,errorType:(e as Error)?.name||'UnknownError'}); }
    finally { this.active--; }
  }
}
