import { Annotation, StateGraph, START, END, MemorySaver, type BaseCheckpointSaver } from '@langchain/langgraph';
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
import { videoOptions, type VideoModel } from './video-models.js';
import type { ClaimsReview } from './agents.js';
import { agentDelegations, fallbackShots, renderedReels, stageDuration, telemetryTracer, SpanStatusCode } from './telemetry.js';

const State = Annotation.Root({ tenant: Annotation<string>, batch: Annotation<string>, reel: Annotation<string>, jobId:Annotation<string>, runId:Annotation<string>, review:Annotation<ClaimsReview|null>({reducer:(_current,next)=>next,default:()=>null}), reviewRound:Annotation<number>({reducer:(_current,next)=>next,default:()=>0}) });
const hasCatalogTemplate=(value:any)=>!!value&&typeof value==='object'&&['brandName','logoUrl','brandColor','benefitLine'].some(key=>Object.hasOwn(value,key));
// LangGraph orchestration instantiated by main.ts and invoked by Worker for batch, reel, retry, and redo jobs.
export class Workflow {
  private batchGraph;
  private reelGraph;
  constructor(private db: Database, private config: Config, private agents: Agents, private budget: Budget, private media: Media, private checkpointer:BaseCheckpointSaver=new MemorySaver()) {
    // Compile a batch-selection graph and a sequential reel-production graph for the worker to invoke.
    this.batchGraph = new StateGraph(State).addNode('planner', async s => this.traceStage('planner',s.jobId,async()=>{ await this.plan(s.tenant,s.batch,s.jobId,s.runId); return {}; }))
      .addEdge(START,'planner').addEdge('planner',END).compile({checkpointer:this.checkpointer});
    this.reelGraph = new StateGraph(State)
      .addNode('director',async s => this.traceStage('director',s.jobId,async()=>{ await this.direct(s.tenant,s.reel,s.batch,s.jobId,s.runId); return {}; }))
      .addNode('claims_review',async s => this.traceStage('claims_review',s.jobId,async()=>({review:await this.reviewClaims(s.tenant,s.reel,s.batch,s.jobId,s.runId,s.reviewRound)})))
      .addNode('director_refine',async s => this.traceStage('director_refine',s.jobId,async()=>({reviewRound:1,review:null,...await this.refine(s.tenant,s.reel,s.batch,s.jobId,s.runId,s.review!)})))
      .addNode('claims_rejected',async _s => { throw new Error('Product Claims Reviewer did not approve the shot plan after one revision; human review is required.'); })
      .addNode('budget',async s => this.traceStage('budget',s.jobId,async()=>{ await this.allocate(s.tenant,s.reel,s.batch,s.jobId,s.runId); return {}; }))
      .addNode('make_and_critic',async s => this.traceStage('make_and_critic',s.jobId,async()=>{ await this.make(s.tenant,s.reel,s.batch,s.jobId,s.runId); return {}; }))
      .addNode('assemble',async s => this.traceStage('assemble',s.jobId,async()=>{ await this.assemble(s.tenant,s.reel); return {}; }))
      .addEdge(START,'director').addEdge('director','claims_review')
      .addConditionalEdges('claims_review',s=>s.review?.verdict==='pass'?'budget':s.reviewRound>=1?'claims_rejected':'director_refine',{
        budget:'budget',director_refine:'director_refine',claims_rejected:'claims_rejected',
      })
      .addEdge('director_refine','claims_review').addEdge('budget','make_and_critic').addEdge('make_and_critic','assemble').addEdge('assemble',END).compile({checkpointer:this.checkpointer});
  }
  topology() {
    const describe = (graph: ReturnType<typeof this.batchGraph.getGraph>) => ({
      nodes: Object.keys(graph.nodes), edges: graph.edges.map(({ source, target }) => ({ source, target })),
    });
    return { batch: describe(this.batchGraph.getGraph()), reel: describe(this.reelGraph.getGraph()), checkpointer:'PostgresSaver in configured app; MemorySaver in in-memory test mode', agentDelegation:'Director -> Product Claims Reviewer -> optional one-shot Director refinement' };
  }
  private async traceStage<T>(stage:string,jobId:string,run:()=>Promise<T>):Promise<T>{
    const started=Date.now();
    return telemetryTracer.startActiveSpan(`workflow.${stage}`,{attributes:{'workflow.stage':stage,'app.job_id':jobId}},async span=>{
      let status='ok';
      try{return await run();}catch(error){status='error';span.recordException(error as Error);span.setStatus({code:SpanStatusCode.ERROR,message:(error as Error).message});throw error;}
      finally{stageDuration.observe({stage,status},(Date.now()-started)/1000);span.end();}
    });
  }
  // Batch job entry point: select products and create the per-reel jobs.
  async batch(tenant: string,batch: string,jobId=randomUUID()) { return this.batchGraph.invoke({tenant,batch,reel:'',jobId,runId:jobId},{configurable:{thread_id:jobId}}); }
  // Reel/redo job entry point: rerun the production graph, reusing already completed shot assets.
  async reel(tenant: string,batch: string,reel: string,jobId=randomUUID()) { return this.reelGraph.invoke({tenant,batch,reel,jobId,runId:jobId},{configurable:{thread_id:jobId}}); }
  // Batch graph node: validate catalog size, ask Planner for five picks, and transactionally create reel jobs.
  private async plan(tenant: string,batch: string,jobId:string,runId:string) {
    const [b] = await this.db.query('SELECT * FROM batches WHERE id=$1 AND tenant_id=$2',[batch,tenant]);
    if (!b) throw new Error('Batch not found');
    const existing = await this.db.query('SELECT id FROM reels WHERE batch_id=$1 AND tenant_id=$2',[batch,tenant]);
    const pickedIds = b.product_ids as string[] | null;
    if (existing.length === (pickedIds?.length ?? 5)) return;
    const products = await this.db.query('SELECT id,title,price,currency,image_url,facts FROM products WHERE catalog_id=$1 AND tenant_id=$2 AND available=true ORDER BY id',[b.catalog_id,tenant]);
    if (!pickedIds && products.length < 5) throw new Error('Catalog needs at least five products with photos.');
    if (pickedIds?.some(id => !products.some(product => product.id === id))) throw new Error('A selected product is no longer in the catalog.');
    const selection = pickedIds
      ? { selected: pickedIds.map(productId => ({ productId, reason: 'Selected by the workspace', score: null })) }
      : await this.agents.planner(tenant,batch,products,b.model_selections?.planner,{runId,jobId,batchId:batch,graphNode:'planner'});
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
    const [r] = await this.db.query(`SELECT r.*,p.title,p.price,p.currency,p.image_url,p.facts,b.model_selections,b.video_model,b.template FROM reels r JOIN products p ON p.id=r.product_id AND p.tenant_id=r.tenant_id JOIN batches b ON b.id=r.batch_id AND b.tenant_id=r.tenant_id WHERE r.id=$1 AND r.tenant_id=$2`,[reel,tenant]);
    if (!r) throw new Error('Reel not found'); return r;
  }
  // Director graph node: create exactly three initial shot rows, but skip if this graph was already run.
  private async direct(tenant: string,reel: string,batch:string,jobId:string,runId:string) {
    const shots = await this.db.query('SELECT id FROM shots WHERE tenant_id=$1 AND reel_id=$2',[tenant,reel]);
    if (shots.length) return;
    const p = await this.product(tenant,reel);
    await this.db.query("UPDATE reels SET status='directing',error=NULL WHERE id=$1 AND tenant_id=$2",[reel,tenant]);
    const result = await this.agents.director(tenant,reel,{title:p.title,price:p.price,currency:p.currency,facts:p.facts,template:p.template},p.model_selections?.director,{runId,jobId,batchId:batch,reelId:reel,graphNode:'director'});
    await this.db.transaction(async tx => {
      for (const [i,shot] of result.shots.entries()) await tx.query(`INSERT INTO shots(id,tenant_id,reel_id,ordinal,plan,decision) VALUES($1,$2,$3,$4,$5,'{}') ON CONFLICT(reel_id,ordinal,version) DO NOTHING`,[randomUUID(),tenant,reel,i+1,JSON.stringify(shot)]);
    });
  }
  private async reviewClaims(tenant:string,reel:string,batch:string,jobId:string,runId:string,reviewRound:number){
    reviewRound=reviewRound??0;
    const context={runId,jobId,batchId:batch,reelId:reel,graphNode:'claims_review'};
    const started=Date.now();
    const [product] = await this.db.query(`SELECT p.title,p.price,p.currency,p.facts,b.template FROM reels r JOIN products p ON p.id=r.product_id AND p.tenant_id=r.tenant_id JOIN batches b ON b.id=r.batch_id AND b.tenant_id=r.tenant_id WHERE r.id=$1 AND r.tenant_id=$2`,[reel,tenant]);
    if(!product)throw new Error('Reel not found while Product Claims Reviewer was collecting tool results.');
    const modelSelections=await this.db.query(`SELECT b.model_selections FROM reels r JOIN batches b ON b.id=r.batch_id AND b.tenant_id=r.tenant_id WHERE r.id=$1 AND r.tenant_id=$2`,[reel,tenant]);
    const result=await this.agents.reviewClaims(tenant,reel,{
      getProductFacts:async()=>({title:product.title,price:product.price,currency:product.currency,facts:product.facts}),
      getShotPlans:async()=>(await this.currentShots(tenant,reel)).map(s=>({ordinal:s.ordinal,plan:s.plan})),
    },modelSelections[0]?.model_selections?.director,context,reviewRound,hasCatalogTemplate(product.template));
    const [call]=await this.db.query("SELECT trace_id FROM ai_calls WHERE tenant_id=$1 AND job_id=$2 AND reel_id=$3 AND operation='claims_reviewer' ORDER BY created_at DESC LIMIT 1",[tenant,jobId,reel]);
    await this.db.query(`INSERT INTO agent_events(id,tenant_id,trace_id,run_id,job_id,batch_id,reel_id,review_round,delegator,delegate,task,status,findings,tool_calls,duration_ms)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'director','product_claims_reviewer','review_shot_plan',$9,$10,$11,$12)
      ON CONFLICT(tenant_id,job_id,review_round,delegator,delegate,task) DO UPDATE SET trace_id=EXCLUDED.trace_id,findings=EXCLUDED.findings,tool_calls=EXCLUDED.tool_calls,status=EXCLUDED.status,duration_ms=EXCLUDED.duration_ms,created_at=now()`,
      [randomUUID(),tenant,call?.trace_id||null,runId,jobId,batch,reel,reviewRound,result.review.verdict,JSON.stringify(result.review),JSON.stringify(result.toolCalls),Date.now()-started]);
    agentDelegations.inc({delegator:'director',delegate:'product_claims_reviewer',status:result.review.verdict});
    return result.review;
  }
  private async refine(tenant:string,reel:string,batch:string,jobId:string,runId:string,review:ClaimsReview){
    const product=await this.product(tenant,reel), shots=await this.currentShots(tenant,reel);
    const updated=await this.agents.refineShots(tenant,reel,{title:product.title,price:product.price,currency:product.currency,facts:product.facts,template:product.template},shots.map(s=>({ordinal:s.ordinal,plan:s.plan})),review,product.model_selections?.director,{runId,jobId,batchId:batch,reelId:reel,graphNode:'director_refine'});
    await this.db.transaction(async tx=>{for(const shot of shots)await tx.query('UPDATE shots SET plan=$1 WHERE id=$2 AND tenant_id=$3',[JSON.stringify(updated[shot.ordinal-1]),shot.id,tenant]);});
    return {};
  }
  // Budget graph node: ask for per-shot recommendations and save them with a snapshot for audit/review.
  private async allocate(tenant: string,reel: string,batch:string,jobId:string,runId:string) {
    const shots = await this.currentShots(tenant,reel);
    if (shots.every(s => s.decision?.mode)) return;
    const product = await this.product(tenant,reel);
    const budgetSnapshot=await this.budget.snapshot(tenant);
    const result = hasCatalogTemplate(product.template)
      ? {decisions:shots.map(s=>({ordinal:s.ordinal,mode:'cheap_motion' as const,reason:'Catalog template renders with local FFmpeg and makes no model or video-provider calls.'}))}
      : await this.agents.budget(tenant,reel,{shots:shots.map(s => ({ordinal:s.ordinal,plan:s.plan})), budgets:budgetSnapshot,video_seconds_per_call:this.config.I2V_MAX_SECONDS},product.model_selections?.budget,{runId,jobId,batchId:batch,reelId:reel,graphNode:'budget'});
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
  private async make(tenant:string,reel:string,batch:string,jobId:string,runId:string) {
    const p = await this.product(tenant,reel);
    const source = await this.media.source(tenant,reel,p);
    await this.db.query("UPDATE reels SET status='making' WHERE id=$1 AND tenant_id=$2",[reel,tenant]);
    for (const shot of await this.currentShots(tenant,reel)) {
      if (shot.status === 'complete' && shot.asset_id) {
        if(shot.progress?.state==='needs_person') await reportProgress(this.db,tenant,shot.id,'complete','Reusing this completed shot while the remaining reel work resumes.','complete');
        continue;
      }
      await reportProgress(this.db,tenant,shot.id,'planning','Preparing the shot and its product reference.');
      const templateFlow=hasCatalogTemplate(p.template);
      if (!templateFlow && shot.version > 1 && shot.comment && !shot.decision?.fresh_generation) {
        await reportProgress(this.db,tenant,shot.id,'planning','Director is revising this shot using your comment.');
        shot.plan = await this.agents.revise(tenant,shot.id,shot.plan,shot.comment,{title:p.title,price:p.price,currency:p.currency,facts:p.facts},p.model_selections?.director);
        await this.db.query('UPDATE shots SET plan=$1 WHERE id=$2 AND tenant_id=$3',[JSON.stringify(shot.plan),shot.id,tenant]);
      }
      let visual = ''; let mode = 'cheap_motion'; let critic: any = null; let warning = '';
      // Every downstream provider call (I2V, critic, TTS, transcription) inherits the batch/reel/shot
      // context so the AI call log and dashboard can attribute cost and latency to the exact shot.
      const callContext = { runId, jobId, batchId: batch, reelId: reel, shotId: shot.id, shotVersion: shot.version };
      const videoModel: VideoModel = p.video_model ?? 'huggingface';
      const configured = videoModel !== 'photo' && videoOptions(this.config,readiness(this.config).canGenerateVideo)
        .some(option => option.id === videoModel);
      if (!templateFlow && shot.decision.mode === 'video' && configured) {
        for (let attempt=0;attempt<2;attempt++) {
          try {
            visual = await this.media.genuine(tenant,reel,shot,source,attempt,videoModel,{...callContext,graphNode:'image_to_video'});
            await reportProgress(this.db,tenant,shot.id,'critic','Checking generated frames against the original product photo.');
            critic = await this.media.critic(tenant,reel,shot,p,source,visual,attempt,p.model_selections?.critic,callContext);
            if (critic.verdict === 'pass') { mode = 'video'; break; }
            warning = `Critic ${critic.verdict}: ${critic.explanation}`; visual = '';
          } catch (error) {
            warning = (error as Error).message; visual = '';
            if (error instanceof AmbiguousCall || error instanceof DownloadPending || error instanceof ProviderBusy) throw error;
            break;
          }
        }
      } else if (!templateFlow && shot.decision.mode === 'video' && videoModel !== 'photo') warning = 'Image-to-video is not configured; original-photo motion was used.';
      if (!visual) {
        fallbackShots.inc({reason:warning?'generation_or_identity_review':'budget_or_photo_mode'});
        await reportProgress(this.db,tenant,shot.id,'fallback',warning||'Creating still-photo motion.');
        visual = `${source}.${shot.id}.motion.mp4`;
        await this.media.cheap(source,visual,shot.plan.durationSeconds);
      }
      const composed = await this.media.composeShot(tenant,reel,shot,visual,{...callContext,graphNode:'compose_shot'});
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
    renderedReels.inc({status:'complete'});
  }
}
