import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { z } from 'zod';
import type { Config } from './config.js';
import type { Calls } from './calls.js';

const plannerSchema = z.object({ selected: z.array(z.object({ productId: z.string(), reason: z.string().min(1).max(300), score: z.number().min(0).max(100) })).length(5) });
const shotSchema = z.object({ type: z.enum(['hook', 'hero', 'cta']), durationSeconds: z.number().int().min(1), onScreenText: z.string().min(1).max(100), voiceOver: z.string().min(1).max(160), visual: z.string().min(1).max(300) });
const directorSchema = z.object({ shots: z.array(shotSchema).length(3) });
const budgetSchema = z.object({ decisions: z.array(z.object({ ordinal: z.number().int().min(1).max(3), mode: z.enum(['video', 'cheap_motion']), reason: z.string().min(1).max(300) })).length(3) });
const criticSchema = z.object({ verdict: z.enum(['pass', 'fail', 'uncertain']), confidence: z.number().min(0).max(1),
  shape: z.string(), colour: z.string(), logo: z.string(), text: z.string(), explanation: z.string() });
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

// Facade for the four domain roles; role methods keep prompts/output schemas separate while sharing ask().
export class Agents {
  private model: ChatGoogleGenerativeAI;
  constructor(private config: Config, private calls: Calls) {
    // Reuse one Gemini client; actual calls still pass through Calls for logging, retries, and idempotency.
    this.model = new ChatGoogleGenerativeAI({ apiKey: config.GEMINI_API_KEY || 'unconfigured', model: config.GEMINI_MODEL, temperature: 0.2, maxRetries: 0 });
  }
  // Shared model boundary: check readiness, build text/image input, log the request, and validate structured output.
  private async ask<T>(tenant: string, key: string, role: string, instructions: string, input: unknown, schema: z.ZodType<T>, images: Buffer[] = []): Promise<T> {
    if (!this.config.GEMINI_API_KEY || this.config.FREE_TIER_CONFIRMED !== 'true') throw new Error('Configure Gemini and confirm free tier before running agents.');
    return this.calls.run({ tenant, key, provider: 'gemini', model: this.config.GEMINI_MODEL, operation: role,
      inputUnits: { input_characters: JSON.stringify(input).length, images: images.length }, promptVersion: 'v1', safeRetry:true }, async () => {
      const content: any[] = [{ type: 'text', text: JSON.stringify(input) }, ...images.map(image => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${image.toString('base64')}` } }))];
      const structured = this.model.withStructuredOutput(schema as any,{method:'jsonSchema',name:role,includeRaw:true});
      const response = await structured.invoke([new SystemMessage(instructions), new HumanMessage({ content })]);
      const parsed = schema.parse(parsedModelOutput(response));
      return { value: parsed, outputUnits: (response.raw as any).usage_metadata || {} };
    });
  }
  // Called once by the batch graph to choose five distinct products from the imported catalog.
  async planner(tenant: string, batchId: string, products: any[]) {
    const result = await this.ask(tenant, `${batchId}:planner`, 'planner',
      'Select exactly five distinct product IDs from the supplied catalog to promote. Give a grounded one-line reason and a score 0–100. Do not invent popularity, attributes or discounts. Return {"selected":[{"productId":"...","reason":"...","score":0}]}.', products, plannerSchema);
    const ids = new Set(products.map(p => p.id));
    if (new Set(result.selected.map(p => p.productId)).size !== 5 || result.selected.some(p => !ids.has(p.productId))) throw new Error('Planner returned duplicate or unknown products.');
    return result;
  }
  // Called once per selected product to create the hook, hero, and call-to-action shot plan.
  async director(tenant: string, reelId: string, product: any) {
    const result = await this.ask(tenant, `${reelId}:director`, 'director',
      'Create exactly three shots in order hook, hero, cta with durations 3, 5, 4 seconds respectively. Keep voiceOver to at most 5, 9, 6 words respectively. Use only supplied product facts and avoid invented claims. Visual instructions must refer to the original photo and preserve the product identity. For the hero, describe a visually engaging, physically plausible camera arc or restrained product rotation, appropriate to the product, with stable framing and no zoom in or out. Keep the whole product visible and preserve its shape, colour, logos and text. Return {"shots":[{"type":"hook|hero|cta","durationSeconds":3,"onScreenText":"...","voiceOver":"...","visual":"..."}]}.', product, directorSchema);
    if (result.shots.map(s => s.type).join(',') !== 'hook,hero,cta' || result.shots.reduce((n,s) => n+s.durationSeconds, 0) < 10 || result.shots.reduce((n,s) => n+s.durationSeconds, 0) > 15) throw new Error('Director returned invalid shot sequence or duration.');
    return result;
  }
  // Advises which shots merit genuine video; Budget.reserve remains the authoritative spending control.
  async budget(tenant: string, reelId: string, input: unknown) {
    const result = await this.ask(tenant, `${reelId}:budget`, 'budget',
      'Recommend real image-to-video only when motion is valuable, favor the hero. Use cheap_motion for hook and cta. Explain each decision. Recommendations are subject to a hard budget gate. Return {"decisions":[{"ordinal":1,"mode":"cheap_motion|video","reason":"..."}]}.', input, budgetSchema);
    if (new Set(result.decisions.map(x => x.ordinal)).size !== 3) throw new Error('Budget agent returned duplicate shot decisions.');
    return result;
  }
  // Redo path: revise only one shot from reviewer feedback while preserving its type and duration.
  async revise(tenant: string, shotId: string, plan: ShotPlan, comment: string, product: unknown) {
    const revised = await this.ask(tenant, `${shotId}:revision`, 'director_revision',
      'Revise this single shot to address the reviewer comment. Keep the same type and duration, use only supplied product facts, and do not invent claims. Return the shot as {"type":"hook|hero|cta","durationSeconds":3,"onScreenText":"...","voiceOver":"...","visual":"..."}.',
      { product, plan, comment }, shotSchema);
    if (revised.type !== plan.type || revised.durationSeconds !== plan.durationSeconds) throw new Error('Revision changed the shot role or duration.');
    return revised;
  }
  // Media pipeline calls this with the source image followed by sampled generated frames.
  async critic(tenant: string, key: string, product: unknown, images: Buffer[]) {
    const result = await this.ask(tenant, key, 'critic',
      'The first image is the original product photo. Compare each later frame to it, focusing on shape, colour, logo, printed text and identity. If a detail cannot be verified, verdict is uncertain. Never assume unobservable features are correct. Return {"verdict":"pass|fail|uncertain","confidence":0.0,"shape":"...","colour":"...","logo":"...","text":"...","explanation":"..."}.', product, criticSchema, images);
    if (result.verdict === 'pass' && result.confidence < 0.8) result.verdict = 'uncertain';
    return result;
  }
}
