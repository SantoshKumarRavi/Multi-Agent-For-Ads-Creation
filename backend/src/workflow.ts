import { Annotation, StateGraph, START, END } from '@langchain/langgraph';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Database } from './database.js';
import type { Config } from './config.js';
import { readiness } from './config.js';
import type { Agents } from './agents.js';
import type { Budget } from './budget.js';
import type { Media } from './media.js';
import { AmbiguousCall, DownloadPending, ProviderBusy } from './calls.js';
import { reportProgress } from './progress.js';

const State = Annotation.Root({ tenant: Annotation<string>, batch: Annotation<string>, reel: Annotation<string> });
// LangGraph orchestration instantiated by main.ts and invoked by Worker for batch, reel, retry, and redo jobs.
export class Workflow {
  private batchGraph;
  private reelGraph;
  constructor(private db: Database, private config: Config, private agents: Agents, private budget: Budget, private media: Media) {
    // Compile a batch-selection graph and a sequential reel-production graph for the worker to invoke.
    this.batchGraph = new StateGraph(State).addNode('planner', async s => { await this.plan(s.tenant,s.batch); return {}; })
      .addEdge(START,'planner').addEdge('planner',END).compile();
    this.reelGraph = new StateGraph(State)
      .addNode('director',async s => { await this.direct(s.tenant,s.reel); return {}; })
      .addNode('budget',async s => { await this.allocate(s.tenant,s.reel); return {}; })
      .addNode('make_and_critic',async s => { await this.make(s.tenant,s.reel); return {}; })
      .addNode('assemble',async s => { await this.assemble(s.tenant,s.reel); return {}; })
      .addEdge(START,'director').addEdge('director','budget').addEdge('budget','make_and_critic').addEdge('make_and_critic','assemble').addEdge('assemble',END).compile();
  }
  // Batch job entry point: select products and create the per-reel jobs.
  async batch(tenant: string,batch: string) { return this.batchGraph.invoke({tenant,batch,reel:''}); }
  // Reel/redo job entry point: rerun the production graph, reusing already completed shot assets.
  async reel(tenant: string,batch: string,reel: string) { return this.reelGraph.invoke({tenant,batch,reel}); }
  // Batch graph node: validate catalog size, ask Planner for five picks, and transactionally create reel jobs.
  private async plan(tenant: string,batch: string) {
    const [b] = await this.db.query('SELECT * FROM batches WHERE id=$1 AND tenant_id=$2',[batch,tenant]);
    if (!b) throw new Error('Batch not found');
    const existing = await this.db.query('SELECT id FROM reels WHERE batch_id=$1 AND tenant_id=$2',[batch,tenant]);
    if (existing.length === 5) return;
    const products = await this.db.query('SELECT id,title,price,currency,image_url,facts FROM products WHERE catalog_id=$1 AND tenant_id=$2 ORDER BY id',[b.catalog_id,tenant]);
    if (products.length < 5) throw new Error('Catalog needs at least five products with photos.');
    const selection = await this.agents.planner(tenant,batch,products);
    await this.db.transaction(async tx => {
      for (const [index,pick] of selection.selected.entries()) {
        const reel = randomUUID();
        const [added] = await tx.query(`INSERT INTO reels(id,tenant_id,batch_id,product_id,rank,selection) VALUES($1,$2,$3,$4,$5,$6)
          ON CONFLICT(batch_id,product_id) DO NOTHING RETURNING id`,[reel,tenant,batch,pick.productId,index+1,JSON.stringify(pick)]);
        if (added) await tx.query('INSERT INTO jobs(id,tenant_id,batch_id,reel_id,kind) VALUES($1,$2,$3,$4,$5)',[randomUUID(),tenant,batch,reel,'reel']);
      }
      await tx.query("UPDATE batches SET status='running',error=NULL WHERE id=$1 AND tenant_id=$2",[batch,tenant]);
    });
  }
  // Fetch product facts through a tenant-scoped join; used before directing and media work.
  private async product(tenant: string,reel: string) {
    const [r] = await this.db.query(`SELECT r.*,p.title,p.price,p.currency,p.image_url,p.facts FROM reels r JOIN products p ON p.id=r.product_id AND p.tenant_id=r.tenant_id WHERE r.id=$1 AND r.tenant_id=$2`,[reel,tenant]);
    if (!r) throw new Error('Reel not found'); return r;
  }
  // Director graph node: create exactly three initial shot rows, but skip if this graph was already run.
  private async direct(tenant: string,reel: string) {
    const shots = await this.db.query('SELECT id FROM shots WHERE tenant_id=$1 AND reel_id=$2',[tenant,reel]);
    if (shots.length) return;
    const p = await this.product(tenant,reel);
    await this.db.query("UPDATE reels SET status='directing',error=NULL WHERE id=$1 AND tenant_id=$2",[reel,tenant]);
    const result = await this.agents.director(tenant,reel,{title:p.title,price:p.price,currency:p.currency,facts:p.facts});
    await this.db.transaction(async tx => {
      for (const [i,shot] of result.shots.entries()) await tx.query(`INSERT INTO shots(id,tenant_id,reel_id,ordinal,plan,decision) VALUES($1,$2,$3,$4,$5,'{}') ON CONFLICT(reel_id,ordinal,version) DO NOTHING`,[randomUUID(),tenant,reel,i+1,JSON.stringify(shot)]);
    });
  }
  // Budget graph node: ask for per-shot recommendations and save them with a snapshot for audit/review.
  private async allocate(tenant: string,reel: string) {
    const shots = await this.currentShots(tenant,reel);
    if (shots.every(s => s.decision?.mode)) return;
    const budgetSnapshot=await this.budget.snapshot(tenant);
    const result = await this.agents.budget(tenant,reel,{shots:shots.map(s => ({ordinal:s.ordinal,plan:s.plan})), budgets:budgetSnapshot,video_seconds_per_call:this.config.I2V_MAX_SECONDS});
    for (const shot of shots) {
      const decision = result.decisions.find(d => d.ordinal === shot.ordinal)!;
      await this.db.query('UPDATE shots SET decision=$1 WHERE id=$2 AND tenant_id=$3',[JSON.stringify({...decision,estimated_video_seconds:decision.mode==='video'?this.config.I2V_MAX_SECONDS:0,estimated_app_credits:decision.mode==='video'?this.config.I2V_CREDITS_PER_CALL:0,budget_snapshot:budgetSnapshot,recorded_at:new Date().toISOString()}),shot.id,tenant]);
    }
  }
  // Return only the latest version of each ordinal so redo replaces the active shot without deleting history.
  private async currentShots(tenant:string,reel:string) {
    return this.db.query(`SELECT DISTINCT ON (ordinal) * FROM shots WHERE tenant_id=$1 AND reel_id=$2 ORDER BY ordinal,version DESC`,[tenant,reel]);
  }
  // Produce current shots: reuse completed assets, revise requested versions, generate/check/fallback, then compose.
  private async make(tenant:string,reel:string) {
    const p = await this.product(tenant,reel);
    const source = await this.media.source(tenant,reel,p);
    await this.db.query("UPDATE reels SET status='making' WHERE id=$1 AND tenant_id=$2",[reel,tenant]);
    for (const shot of await this.currentShots(tenant,reel)) {
      if (shot.status === 'complete' && shot.asset_id) {
        if(shot.progress?.state==='needs_person') await reportProgress(this.db,tenant,shot.id,'complete','Reusing this completed shot while the remaining reel work resumes.','complete');
        continue;
      }
      await reportProgress(this.db,tenant,shot.id,'planning','Preparing the shot and its product reference.');
      if (shot.version > 1 && shot.comment && !shot.decision?.fresh_generation) {
        await reportProgress(this.db,tenant,shot.id,'planning','Director is revising this shot using your comment.');
        shot.plan = await this.agents.revise(tenant,shot.id,shot.plan,shot.comment,{title:p.title,price:p.price,currency:p.currency,facts:p.facts});
        await this.db.query('UPDATE shots SET plan=$1 WHERE id=$2 AND tenant_id=$3',[JSON.stringify(shot.plan),shot.id,tenant]);
      }
      let visual = ''; let mode = 'cheap_motion'; let critic: any = null; let warning = '';
      const configured = readiness(this.config).canGenerateVideo;
      if (shot.decision.mode === 'video' && configured) {
        for (let attempt=0;attempt<2;attempt++) {
          try {
            visual = await this.media.genuine(tenant,reel,shot,source,attempt);
            await reportProgress(this.db,tenant,shot.id,'critic','Checking generated frames against the original product photo.');
            critic = await this.media.critic(tenant,reel,shot,p,source,visual,attempt);
            if (critic.verdict === 'pass') { mode = 'video'; break; }
            warning = `Critic ${critic.verdict}: ${critic.explanation}`; visual = '';
          } catch (error) {
            warning = (error as Error).message; visual = '';
            if (error instanceof AmbiguousCall || error instanceof DownloadPending || error instanceof ProviderBusy) throw error;
            break;
          }
        }
      } else if (shot.decision.mode === 'video') warning = 'Image-to-video is not configured; original-photo motion was used.';
      if (!visual) {
        await reportProgress(this.db,tenant,shot.id,'fallback',warning||'Creating still-photo motion.');
        visual = `${source}.${shot.id}.motion.mp4`;
        await this.media.cheap(source,visual,shot.plan.durationSeconds);
      }
      const composed = await this.media.composeShot(tenant,reel,shot,visual);
      const asset = await this.media.asset(tenant,reel,shot.id,'shot',composed,{mode,critic,warning,source_asset:source});
      await this.db.query("UPDATE shots SET status='complete',asset_id=$1,actual_mode=$2,critic=$3 WHERE id=$4 AND tenant_id=$5",[asset,mode,JSON.stringify({result:critic,warning}),shot.id,tenant]);
      await reportProgress(this.db,tenant,shot.id,'complete','Shot complete. Waiting for final reel assembly.','complete');
    }
  }
  // Final node: require all three current shot assets, join them, and save the finished reel metadata.
  private async assemble(tenant:string,reel:string) {
    const shots = await this.currentShots(tenant,reel);
    if (shots.length !== 3 || shots.some(s => !s.asset_id)) throw new Error('Three completed shots are required.');
    const assets = await Promise.all(shots.map(async s => {
      const [asset] = await this.db.query('SELECT path FROM assets WHERE id=$1 AND tenant_id=$2',[s.asset_id,tenant]);
      return asset ? this.media.materialize(asset.path) : null;
    }));
    if (!assets.every((asset): asset is string => typeof asset === 'string')) throw new Error('Shot asset is missing.');
    const output = await this.media.assemble(tenant,reel,assets);
    const asset = await this.media.asset(tenant,reel,null,'reel',output,{shot_ids:shots.map(s=>s.id),genuine_video:shots.some(s=>s.actual_mode==='video')});
    await this.db.query("UPDATE reels SET status='complete',review_status='pending',asset_id=$1,error=NULL WHERE id=$2 AND tenant_id=$3",[asset,reel,tenant]);
  }
}
