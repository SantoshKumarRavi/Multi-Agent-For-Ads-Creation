import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { agentPrompts } from './prompts.js';
import type { Config } from './config.js';
import { checked, type CallContext, type Calls } from './calls.js';
import { criticResults } from './telemetry.js';

const plannerSchema = z.object({ selected: z.array(z.object({ productId: z.string(), reason: z.string().min(1).max(300), score: z.number().min(0).max(100) })).length(5) });
const shotSchema = z.object({ type: z.enum(['hook', 'hero', 'cta']), durationSeconds: z.number().int().min(1), onScreenText: z.string().min(1).max(100), voiceOver: z.string().min(1).max(160), visual: z.string().min(1).max(300) });
const directorSchema = z.object({ shots: z.array(shotSchema).length(3) });
const budgetSchema = z.object({ decisions: z.array(z.object({ ordinal: z.number().int().min(1).max(3), mode: z.enum(['video', 'cheap_motion']), reason: z.string().min(1).max(300) })).length(3) });
const criticSchema = z.object({ verdict: z.enum(['pass', 'fail', 'uncertain']), confidence: z.number().min(0).max(1),
  shape: z.string(), colour: z.string(), logo: z.string(), text: z.string(), explanation: z.string() });
const claimsReviewSchema = z.object({ verdict:z.enum(['pass','revise','uncertain']), findings:z.array(z.object({ordinal:z.number().int().min(1).max(3),status:z.enum(['supported','unsupported','uncertain']),issue:z.string().max(300)})).length(3), summary:z.string().max(500) });
const claimsReviewStepSchema=z.object({action:z.enum(['tool','final']),toolName:z.enum(['get_product_facts','get_shot_plans']).nullable(),ordinal:z.number().int().min(1).max(3).nullable(),review:claimsReviewSchema.nullable(),reason:z.string().max(300)}).strict();
const hasCatalogTemplate=(value:any)=>!!value&&typeof value==='object'&&['brandName','logoUrl','brandColor','benefitLine'].some(key=>Object.hasOwn(value,key));
// Normalize LangChain's possible response shapes; ask() then validates the result before workflow use.
function parsedModelOutput(response:any) {
  if(response.parsed!=null) return response.parsed;
  const raw=response.raw;
  const candidates=[raw?.content,...(raw?.tool_calls||[]).map((call:any)=>call.args),...(raw?.additional_kwargs?.tool_calls||[]).map((call:any)=>call.function?.arguments),raw?.additional_kwargs?.function_call?.arguments];
  for(const candidate of candidates){
    if(typeof candidate==='object'&&candidate!==null)return candidate;
    if(typeof candidate!=='string')continue;
    const text=candidate.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
    try{return JSON.parse(text);}catch{}
  }
  throw new Error('The model response did not contain a structured plan.');
}
export type ShotPlan = z.infer<typeof shotSchema>;
export type CriticResult = z.infer<typeof criticSchema>;
export type ClaimsReview = z.infer<typeof claimsReviewSchema>;
export type ClaimsReviewTools={getProductFacts:()=>Promise<unknown>;getShotPlans:()=>Promise<unknown>};
export type AgentToolEvent={name:string;arguments:Record<string,unknown>;status:'succeeded'|'failed';durationMs:number;resultHash?:string};
const promptHash=(role:string,prompt:string,schema:z.ZodTypeAny)=>createHash('sha256').update(`${role}\n${prompt}\n${JSON.stringify(z.toJSONSchema(schema))}`).digest('hex');
function imageMime(image:Buffer){
  if(image.length>=8&&image.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(image.length>=3&&image[0]===0xff&&image[1]===0xd8&&image[2]===0xff)return 'image/jpeg';
  if(image.length>=12&&image.toString('ascii',0,4)==='RIFF'&&image.toString('ascii',8,12)==='WEBP')return 'image/webp';
  return 'application/octet-stream';
}

// Facade for the four domain roles; role methods keep prompts/output schemas separate while sharing ask().
export class Agents {
  private model: ChatGoogleGenerativeAI;
  constructor(private config: Config, private calls: Calls) {
    // Reuse one Gemini client; actual calls still pass through Calls for logging, retries, and idempotency.
    this.model = new ChatGoogleGenerativeAI({ apiKey: config.GEMINI_API_KEY || 'unconfigured', model: config.GEMINI_MODEL, temperature: 0.2, maxRetries: 0 });
  }
  // Shared model boundary: check readiness, build text/image input, log the request, and validate structured output.
  private async ask<T>(tenant: string, key: string, role: string, instructions: string, input: unknown, schema: z.ZodType<T>, images: Buffer[] = [], selection?: string, context?:CallContext): Promise<T> {
    const gateway = selection?.startsWith('openrouter:');
    const model = gateway ? selection!.slice('openrouter:'.length) : (selection?.slice('gemini:'.length) || this.config.GEMINI_MODEL);
    const configured = gateway ? this.config.OPENROUTER_ENABLED === 'true' && this.config.OPENROUTER_API_KEY : this.config.GEMINI_API_KEY;
    if (!configured || this.config.FREE_TIER_CONFIRMED !== 'true') throw new Error('Enable provider calls and configure the selected model provider.');
    const hash=promptHash(role,instructions,schema);
    return this.calls.run({ tenant, key, provider: gateway ? 'openrouter' : 'gemini', model, operation: role,
      inputUnits: { input_characters: JSON.stringify(input).length, images: images.length }, promptVersion: `sha256:${hash.slice(0,16)}`, safeRetry:true, context:{...context,agentName:role,promptHash:hash} }, async () => {
      const content: any[] = [{ type: 'text', text: JSON.stringify(input) }, ...images.map(image => ({ type: 'image_url', image_url: { url: `data:${imageMime(image)};base64,${image.toString('base64')}` } }))];
      if (gateway) {
        const response = await checked(await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST', signal: AbortSignal.timeout(this.config.PROVIDER_TIMEOUT_MS),
          headers: { Authorization: `Bearer ${this.config.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, max_tokens: 4096, provider: { require_parameters: true },
            messages: [{ role: 'system', content: instructions }, { role: 'user', content }],
            response_format: { type: 'json_schema', json_schema: { name: role, strict: true, schema: z.toJSONSchema(schema) } },
          }),
        }));
        const body = await response.json();
        const result = body.choices?.[0]?.message?.content;
        if (typeof result !== 'string') throw new Error('The model did not return a structured response.');
        let parsed: unknown;
        try { parsed = JSON.parse(result); } catch { throw new Error('The model did not return valid JSON.'); }
        return { value: schema.parse(parsed), outputUnits: body.usage ?? {}, requestId: body.id };
      }
      const client = model === this.config.GEMINI_MODEL ? this.model : new ChatGoogleGenerativeAI({
        apiKey: this.config.GEMINI_API_KEY, model, temperature: 0.2, maxRetries: 0,
      });
      const structured = client.withStructuredOutput(schema as any,{method:'jsonSchema',name:role,includeRaw:true});
      const response = await structured.invoke([new SystemMessage(instructions), new HumanMessage({ content })],{signal:AbortSignal.timeout(this.config.PROVIDER_TIMEOUT_MS)});
      const parsed = schema.parse(parsedModelOutput(response));
      return { value: parsed, outputUnits: (response.raw as any).usage_metadata || {} };
    });
  }
  // Called once by the batch graph to choose five distinct products from the imported catalog.
  async planner(tenant: string, batchId: string, products: any[], model?: string,context?:CallContext) {
    if (this.config.LOCAL_DEMO_MODE === 'true') return { selected: products.slice(0,5).map((product,index)=>({productId:product.id,reason:'Included in the local sample batch.',score:100-index})) };
    const result = await this.ask(tenant, `${batchId}:planner`, 'planner',
      agentPrompts.planner, products, plannerSchema, [], model,context);
    const ids = new Set(products.map(p => p.id));
    if (new Set(result.selected.map(p => p.productId)).size !== 5 || result.selected.some(p => !ids.has(p.productId))) throw new Error('Planner returned duplicate or unknown products.');
    return result;
  }
  // A single-template catalog batch uses a deterministic product-card plan and never needs an AI call.
  async director(tenant: string, reelId: string, product: any, model?: string,context?:CallContext) {
    if (this.config.LOCAL_DEMO_MODE === 'true' || hasCatalogTemplate(product.template)) {
      const title=String(product.title||'Product').trim().slice(0,80);
      const price=Number(product.price);
      const currency=String(product.currency||'').toUpperCase();
      const priceLabel=Number.isFinite(price)&&currency?`${currency} ${price.toFixed(2)}`:'';
      const compareAt=Number(product.facts?.compare_at_price);
      const discount=Number.isFinite(compareAt)&&compareAt>price&&compareAt>0?`${Math.round((compareAt-price)/compareAt*100)}% off`:'';
      const template=product.template||{};
      const display=[String(template.brandName||'').slice(0,32),title.slice(0,48),`${priceLabel}${discount?` · ${discount}`:''}`,String(template.benefitLine||'').slice(0,60)].filter(Boolean).join('\n').slice(0,180);
      return { shots: [
        ...[1,2,3].map((_,index)=>({type:(['hook','hero','cta'][index]) as 'hook'|'hero'|'cta',durationSeconds:4,onScreenText:display,voiceOver:'',visual:'Apply the saved catalog video template to the original product photo.',template})),
      ] };
    }
    const result = await this.ask(tenant, `${reelId}:director`, 'director',
      agentPrompts.director, product, directorSchema, [], model,context);
    if (result.shots.map(s => s.type).join(',') !== 'hook,hero,cta' || result.shots.reduce((n,s) => n+s.durationSeconds, 0) < 10 || result.shots.reduce((n,s) => n+s.durationSeconds, 0) > 15) throw new Error('Director returned invalid shot sequence or duration.');
    return result;
  }
  // Advises which shots merit genuine video; Budget.reserve remains the authoritative spending control.
  async budget(tenant: string, reelId: string, input: unknown, model?: string,context?:CallContext) {
    if (this.config.LOCAL_DEMO_MODE === 'true') return { decisions:[1,2,3].map(ordinal=>({ordinal,mode:'cheap_motion' as const,reason:'Local mode renders source-photo motion and makes no paid provider calls.'})) };
    const result = await this.ask(tenant, `${reelId}:budget`, 'budget',
      agentPrompts.budget, input, budgetSchema, [], model,context);
    if (new Set(result.decisions.map(x => x.ordinal)).size !== 3) throw new Error('Budget agent returned duplicate shot decisions.');
    return result;
  }
  // Redo path: revise only one shot from reviewer feedback while preserving its type and duration.
  async revise(tenant: string, shotId: string, plan: ShotPlan, comment: string, product: unknown, model?: string,context?:CallContext) {
    if (this.config.LOCAL_DEMO_MODE === 'true') return plan;
    const revised = await this.ask(tenant, `${shotId}:revision`, 'director_revision',
      agentPrompts.director_revision,
      { product, plan, comment }, shotSchema, [], model,context);
    if (revised.type !== plan.type || revised.durationSeconds !== plan.durationSeconds) throw new Error('Revision changed the shot role or duration.');
    return revised;
  }
  // Media pipeline calls this with the source image followed by sampled generated frames.
  async critic(tenant: string, key: string, product: unknown, images: Buffer[], model?: string,context?:CallContext) {
    const result = await this.ask(tenant, key, 'critic',
      agentPrompts.critic, product, criticSchema, images, model,context);
    if (result.verdict === 'pass' && result.confidence < 0.8) result.verdict = 'uncertain';
    criticResults.inc({verdict:result.verdict,model:model||this.config.GEMINI_MODEL});
    return result;
  }
  async reviewClaims(tenant:string,reelId:string,tools:ClaimsReviewTools,model?:string,context?:CallContext,reviewRound=0,templateFlow=false):Promise<{review:ClaimsReview;toolCalls:AgentToolEvent[]}>{
    if (this.config.LOCAL_DEMO_MODE === 'true' || templateFlow) return {review:{verdict:'pass',findings:[1,2,3].map(ordinal=>({ordinal,status:'supported' as const,issue:'Template text uses only the catalog title, price and brand fields.'})),summary:'The fixed product-card template uses catalog fields and a generic benefit line.'},toolCalls:[]};
    const toolCalls:AgentToolEvent[]=[],toolResults:Record<string,unknown>={};
    const availableTools=[{name:'get_product_facts',description:'Read the tenant-scoped catalog facts for the product being reviewed; takes no arguments.'},{name:'get_shot_plans',description:'Read the three current shot plans in ordinal order; takes no arguments.'}];
    const maxSteps=5;
    for(let step=0;step<maxSteps;step++){
      const action=await this.ask(tenant,`${reelId}:claims-review:${context?.jobId||'run'}:${reviewRound}:step:${step}`,'claims_reviewer',agentPrompts.claims_reviewer,
        {task:'Check whether every product claim in each shot is supported by product facts.',available_tools:availableTools,tool_results:toolResults,previous_tool_calls:toolCalls.map(({name,arguments:args})=>({name,arguments:args}))},claimsReviewStepSchema,[],model,context);
      if(action.action==='final'){
        if(!action.review||action.toolName!==null||action.ordinal!==null)throw new Error('Claims Reviewer returned an invalid final action.');
        if(!toolResults.get_product_facts||!toolResults.get_shot_plans)throw new Error('Claims Reviewer must inspect both product facts and shot plans before deciding.');
        const result=action.review;
        const unsupported=result.findings.some(f=>f.status==='unsupported');
        const uncertain=result.findings.some(f=>f.status==='uncertain');
        if(unsupported&&result.verdict==='pass')result.verdict='revise';
        if(uncertain&&result.verdict==='pass')result.verdict='uncertain';
        return {review:result,toolCalls};
      }
      if(action.review!==null||action.ordinal!==null)throw new Error('Claims Reviewer returned tool arguments outside the allow-listed schema.');
      const name=action.toolName;
      if(!name||name in toolResults)throw new Error('Claims Reviewer requested an unavailable or repeated tool.');
      const started=Date.now();
      try{
        const result=name==='get_product_facts'?await tools.getProductFacts():await tools.getShotPlans();
        toolResults[name]=result;
        toolCalls.push({name,arguments:{},status:'succeeded',durationMs:Date.now()-started,resultHash:createHash('sha256').update(JSON.stringify(result)).digest('hex')});
      }catch(error){
        toolCalls.push({name,arguments:{},status:'failed',durationMs:Date.now()-started});
        throw error;
      }
    }
    throw new Error(`Claims Reviewer exceeded its ${maxSteps}-step tool-use limit.`);
  }
  async refineShots(tenant:string,reelId:string,product:unknown,shots:{ordinal:number;plan:ShotPlan}[],review:ClaimsReview,model?:string,context?:CallContext){
    if (this.config.LOCAL_DEMO_MODE === 'true' || hasCatalogTemplate((product as any)?.template)) return shots.map(shot=>shot.plan);
    const result=await this.ask(tenant,`${reelId}:director-refine:${context?.jobId||'run'}`,'director_refinement',agentPrompts.director_refinement,{product,shots,review},directorSchema,[],model,context);
    const ordered=[...result.shots].sort((a,b)=>['hook','hero','cta'].indexOf(a.type)-['hook','hero','cta'].indexOf(b.type));
    if(ordered.map(s=>s.type).join(',')!=='hook,hero,cta'||ordered.some((s,i)=>s.durationSeconds!==shots[i]?.plan.durationSeconds)||ordered.reduce((n,s)=>n+s.durationSeconds,0)<10||ordered.reduce((n,s)=>n+s.durationSeconds,0)>15)throw new Error('Director refinement changed shot roles or duration constraints.');
    return ordered;
  }
}
