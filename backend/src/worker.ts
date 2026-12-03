import { randomUUID } from 'node:crypto';
import type { Database } from './database.js';
import type { Config } from './config.js';
import type { Workflow } from './workflow.js';
import { reportProgress } from './progress.js';
import { ProviderBusy } from './calls.js';

// In-process queue consumer instantiated by main.ts; it coordinates durable job rows with the LangGraph workflow.
export class Worker {
  private running = false;
  private active = 0;
  private timer?: NodeJS.Timeout;
  private id = randomUUID();
  constructor(private db: Database,private c: Config,private graph: Workflow) {}
  // main.ts starts polling after startup checks; tick immediately, then poll every 1.5 seconds.
  start() { if (this.c.WORKER_ENABLED !== 'true') return; this.running = true; this.timer = setInterval(() => void this.tick(),1500); void this.tick(); }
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
      const heartbeat = setInterval(() => { void this.db.query("UPDATE jobs SET locked_until=now()+interval '90 seconds' WHERE id=$1 AND locked_by=$2 AND status='running'",[job.id,this.id]); },30000);
      try {
        if (job.kind === 'batch') await this.graph.batch(job.tenant_id,job.batch_id);
        else await this.graph.reel(job.tenant_id,job.batch_id,job.reel_id);
        if(job.reel_id) await this.db.query("UPDATE jobs SET status='superseded' WHERE reel_id=$1 AND tenant_id=$2 AND id<>$3 AND status='needs_person'",[job.reel_id,job.tenant_id,job.id]);
        await this.db.query("UPDATE jobs SET status='complete',locked_by=NULL,locked_until=NULL,error=NULL WHERE id=$1 AND locked_by=$2",[job.id,this.id]);
      } catch (e) {
        const message = (e as Error).message.slice(0,500);
        const [unfinished]=await this.db.query(`SELECT id FROM (
          SELECT DISTINCT ON(ordinal) id,ordinal,status FROM shots WHERE tenant_id=$1 AND reel_id=$2 ORDER BY ordinal,version DESC
          ) latest WHERE status<>'complete' ORDER BY ordinal LIMIT 1`,[job.tenant_id,job.reel_id]);
        if(e instanceof ProviderBusy) {
          if(unfinished) await reportProgress(this.db,job.tenant_id,unfinished.id,'waiting_provider',message,'queued');
          await this.db.transaction(async tx=>{
            await tx.query("UPDATE jobs SET status='queued',available_at=now()+interval '15 seconds',locked_by=NULL,locked_until=NULL,error=NULL WHERE id=$1 AND locked_by=$2",[job.id,this.id]);
            await tx.query("UPDATE reels SET status='waiting_provider',error=NULL WHERE id=$1 AND tenant_id=$2",[job.reel_id,job.tenant_id]);
          });
          return;
        }
        if (unfinished) await reportProgress(this.db,job.tenant_id,unfinished.id,'attention',message,'needs_person');
        await this.db.query("UPDATE jobs SET status='needs_person',locked_by=NULL,locked_until=NULL,error=$1 WHERE id=$2 AND locked_by=$3",[message,job.id,this.id]);
        if (job.reel_id) await this.db.query("UPDATE reels SET status='needs_person',error=$1 WHERE id=$2 AND tenant_id=$3",[message,job.reel_id,job.tenant_id]);
        else await this.db.query("UPDATE batches SET status='needs_person',error=$1 WHERE id=$2 AND tenant_id=$3",[message,job.batch_id,job.tenant_id]);
      } finally { clearInterval(heartbeat); }
      const [counts]=await this.db.query(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE r.status='complete')::int AS finished,
        count(*) FILTER (WHERE r.status='complete' AND EXISTS (
          SELECT 1 FROM shots s WHERE s.reel_id=r.id AND s.actual_mode='video'
          AND s.version=(SELECT max(s2.version) FROM shots s2 WHERE s2.reel_id=s.reel_id AND s2.ordinal=s.ordinal)
        ))::int AS video_reels FROM reels r WHERE r.batch_id=$1 AND r.tenant_id=$2`,[job.batch_id,job.tenant_id]);
      const [pending]=await this.db.query("SELECT count(*)::int AS count FROM jobs WHERE batch_id=$1 AND tenant_id=$2 AND status IN ('queued','running')",[job.batch_id,job.tenant_id]);
      if (counts.total===5 && counts.finished===5 && pending.count===0) {
        await this.db.query('UPDATE batches SET status=$1,error=$2 WHERE id=$3 AND tenant_id=$4',
          [counts.video_reels>=2?'complete':'needs_person',counts.video_reels>=2?null:'Fewer than two finished reels contain accepted image-to-video shots.',job.batch_id,job.tenant_id]);
      }
    } catch (e) { console.error('Worker error:', (e as Error).message); }
    finally { this.active--; }
  }
}
