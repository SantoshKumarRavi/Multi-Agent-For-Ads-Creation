import { randomUUID } from 'node:crypto';
import type { Database } from './database.js';
import type { Config } from './config.js';
import { telemetryTracer, providerCalls, providerDuration, SpanStatusCode } from './telemetry.js';
import { appLog } from './logger.js';

// Marker errors guide Worker/Media decisions without relying on provider-specific message parsing.
export class AmbiguousCall extends Error {}
export class DownloadPending extends Error {}
export class ProviderBusy extends Error {}
export class BeforeSubmissionError extends Error {}
export class ProviderError extends Error {
  constructor(message: string, public status: number, public retryAfterMs = 0) { super(message); }
}
// Retry helper shared by provider call handling and media download recovery.
export const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
// Normalize HTTP status and Retry-After before provider-specific code handles the failure.
export async function checked(response: Response) {
  if (!response.ok) {
    const retry = response.headers.get('retry-after');
    const retryMs = retry ? (/^\d+(\.\d+)?$/.test(retry) ? Number(retry) * 1000 : Math.max(0, Date.parse(retry) - Date.now())) : 0;
    // Avoid returning provider bodies which may echo credentials or private URLs.
    throw new ProviderError('Provider returned HTTP ' + response.status, response.status, retryMs);
  }
  return response;
}
export type CallContext = { runId?: string; jobId?: string; batchId?: string; reelId?: string; shotId?: string; shotVersion?: number; graphNode?: string; agentName?: string; promptHash?: string };
export type CallSpec = { tenant: string; key: string; provider: string; model: string; operation: string; inputUnits?: object; promptVersion?: string; safeRetry?: boolean; resumeSubmitted?: boolean; rateLimit?: 'switch-model' | 'fail-fast'; context?: CallContext };
// Provider-call ledger instantiated once at startup and shared by every AI/media adapter.
export class Calls {
  constructor(private db: Database, private config: Config, private sleep = delay) {}
  // All external AI/media API calls pass here for audit rows, stable idempotency keys, and bounded safe retries.
  async run<T>(spec: CallSpec, perform: (attempt: number, context: {
    requestId?: string; startedAt: number; saveRequestId: (requestId: string) => Promise<void>;
  }) => Promise<{ value: T; outputUnits?: object; requestId?: string }>): Promise<T> {
    if (this.config.LIVE_PROVIDER_CALLS_ENABLED !== 'true' || this.config.FREE_TIER_CONFIRMED !== 'true') {
      throw new Error('Live provider calls are disabled. Enable them only after verifying the selected account and its usage limits.');
    }
    const started=Date.now();
    return telemetryTracer.startActiveSpan('provider.call',{attributes:{'provider.name':spec.provider,'gen_ai.operation.name':spec.operation,'gen_ai.request.model':spec.model,'app.run_id':spec.context?.runId||'','app.job_id':spec.context?.jobId||'','app.graph_node':spec.context?.graphNode||''}},async span=>{
      let status='succeeded';
      let errorType:string|undefined;
      try { return await this.runCall(spec,perform,span.spanContext().traceId); }
      catch(error) { status=error instanceof AmbiguousCall?'uncertain':error instanceof ProviderBusy?'waiting':'failed'; errorType=(error as Error)?.name||'UnknownError'; span.recordException(error as Error); if(status!=='waiting')span.setStatus({code:SpanStatusCode.ERROR,message:(error as Error).message}); throw error; }
      finally {
        const durationMs=Date.now()-started,labels={provider:spec.provider,operation:spec.operation,status};
        providerCalls.inc(labels); providerDuration.observe({provider:spec.provider,operation:spec.operation},durationMs/1000); span.setAttribute('app.outcome',status);
        appLog[status==='failed'||status==='uncertain'?'error':status==='waiting'?'warn':'info']('ai.provider_call.finished',{
          provider:spec.provider,model:spec.model,operation:spec.operation,status,errorType,durationMs,promptVersion:spec.promptVersion||'unversioned',
          ...spec.context,
        });
        span.end();
      }
    });
  }
  private async runCall<T>(spec: CallSpec, perform: (attempt: number, context: {
    requestId?: string; startedAt: number; saveRequestId: (requestId: string) => Promise<void>;
  }) => Promise<{ value: T; outputUnits?: object; requestId?: string }>, traceId: string, manualRetry = false): Promise<T> {
    for (let attempt = 1; attempt <= this.config.PROVIDER_MAX_ATTEMPTS; attempt++) {
      const key = spec.tenant + ':' + spec.key + ':' + attempt;
      let id = randomUUID();
      let requestId: string | undefined;
      let startedAt = Date.now();
      const c=spec.context||{};
      const [inserted] = await this.db.query(`INSERT INTO ai_calls(id,tenant_id,call_key,provider,model,operation,prompt_version,status,attempt,input_units,cost_usd,cost_source,trace_id,run_id,job_id,batch_id,reel_id,shot_id,shot_version,graph_node,agent_name,prompt_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,'started',$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) ON CONFLICT(call_key) DO NOTHING RETURNING id`,
        [id,spec.tenant,key,spec.provider,spec.model,spec.operation,spec.promptVersion || 'unversioned',attempt,JSON.stringify(spec.inputUnits || {}),null,'unavailable',traceId,c.runId||null,c.jobId||null,c.batchId||null,c.reelId||null,c.shotId||null,c.shotVersion??null,c.graphNode||null,c.agentName||null,c.promptHash||null]);
      if (!inserted) {
        const [old] = await this.db.query('SELECT * FROM ai_calls WHERE call_key=$1', [key]);
        if (old.status === 'succeeded') return old.response as T;
        if (old.status === 'retryable') continue;
        if (old.status === 'failed') {
          const error = old.error || 'Previous provider failure';
          const rateLimited = /^Provider returned HTTP 429\b/.test(error);
          // A user can retry a rejected Gemini request after the server configuration has been corrected.
          const geminiRejected = spec.provider === 'gemini' && /^Provider returned HTTP 400\b/.test(error);
          const switchModel = rateLimited && spec.rateLimit === 'switch-model';
          const jobId = spec.context?.jobId;
          if (!manualRetry && spec.safeRetry && jobId && (geminiRejected || rateLimited || /^Provider returned HTTP 5\d{2}\b/.test(error))) {
            const [job] = await this.db.query('SELECT manual_retries FROM jobs WHERE tenant_id=$1 AND id=$2',[spec.tenant,jobId]);
            if (job?.manual_retries > 0) {
              const [recovered] = await this.db.query(`SELECT response FROM ai_calls
                WHERE tenant_id=$1 AND job_id=$2 AND starts_with(call_key,$3) AND status='succeeded'
                ORDER BY created_at DESC LIMIT 1`,[spec.tenant,jobId,spec.tenant+':'+spec.key+':manual-retry:']);
              if (recovered) return recovered.response as T;
              if (!switchModel) return this.runCall<T>({...spec,key:spec.key+':manual-retry:'+job.manual_retries},perform,traceId,true);
            }
          }
          if (rateLimited && spec.rateLimit) throw new ProviderError(error,429);
          throw new Error(error);
        }
        if (!spec.resumeSubmitted || old.status !== 'started' || !old.request_id) {
          throw new AmbiguousCall('Provider outcome needs reconciliation for ' + spec.operation + '. Existing call will be preserved.');
        }
        id = old.id;
        requestId = old.request_id;
        startedAt = new Date(old.created_at).getTime();
      }
      const start = Date.now();
      try {
        const result = await perform(attempt, { requestId, startedAt, saveRequestId: async value => {
          await this.db.query('UPDATE ai_calls SET request_id=$1 WHERE id=$2',[value,id]);
          requestId = value;
        } });
        await this.db.query(`UPDATE ai_calls SET status='succeeded',duration_ms=$1,response=$2,output_units=$3,request_id=$4 WHERE id=$5`,
          [Date.now()-start,JSON.stringify(result.value),JSON.stringify(result.outputUnits || {}),result.requestId || null,id]);
        return result.value;
      } catch (error) {
        if (spec.resumeSubmitted && requestId && (error instanceof ProviderBusy || error instanceof DownloadPending)) throw error;
        let e = error instanceof Error ? error : new Error(String((error as any)?.message || JSON.stringify(error)));
        if (/exceeded your free ZeroGPU quota/i.test(e.message)) e = new ProviderError('Hugging Face rejected generation because its ZeroGPU quota is exhausted. Wait for the provider quota reset.',429,61000);
        // LangChain and Gradio may surface HTTP status through their SDK error objects.
        const status = Number((error as any)?.status ?? (error as any)?.statusCode ?? (error as any)?.response?.status);
        if (!(e instanceof ProviderError) && Number.isInteger(status) && status >= 400 && status <= 599) {
          let detail = '';
          if (spec.provider === 'gemini' && status === 400) {
            if (/user location|country or region|location is not supported|unsupported (?:server )?(?:location|region)/i.test(e.message)) detail = ' (Gemini does not support this server location)';
            else if (/api.key|API_KEY_INVALID/i.test(e.message)) detail = ' (Gemini rejected the API key)';
            else if (/response.schema|responseschema|response_json_schema|invalid schema/i.test(e.message)) detail = ' (Gemini rejected the structured response schema)';
            else if (/billing|paid tier|free tier/i.test(e.message)) detail = ' (check Gemini billing and tier settings)';
            else if (/model.{0,90}(?:not found|not supported|not available|not enabled)/i.test(e.message)) detail = ' (Gemini rejected the selected model)';
            appLog.warn('ai.gemini_request_rejected',{operation:spec.operation,model:spec.model,reason:detail||'unknown',jobId:c.jobId,reelId:c.reelId});
          }
          e = new ProviderError('Provider returned HTTP ' + status + detail, status);
        }
        const rejected = e instanceof ProviderError && e.status === 429;
        const canRetry = attempt < this.config.PROVIDER_MAX_ATTEMPTS && (e instanceof BeforeSubmissionError || (rejected && !spec.rateLimit) || (spec.safeRetry && e instanceof ProviderError && e.status >= 500)) && (!(e instanceof ProviderError) || e.retryAfterMs<=60000);
        const ambiguous = !(e instanceof ProviderError) && !(e instanceof BeforeSubmissionError) && !spec.safeRetry;
        const message=e.message.replace(/[A-Za-z0-9+/=]{160,}/g,'[binary data omitted]').slice(0,1000);
        await this.db.query('UPDATE ai_calls SET status=$1,duration_ms=$2,error=$3 WHERE id=$4',
          [ambiguous ? 'uncertain' : canRetry ? 'retryable' : 'failed', Date.now()-start,message,id]);
        if (canRetry) {
          const wait = Math.max(e instanceof ProviderError ? e.retryAfterMs : 0, 1000 * 2**(attempt-1) + Math.floor(Math.random()*250));
          // A long Retry-After leaves work visible for a person instead of holding a worker indefinitely.
          if (wait > 60000) throw e;
          await this.sleep(wait);
          continue;
        }
        if (ambiguous) throw new AmbiguousCall('Uncertain provider result for ' + spec.operation + '. Reconcile before retrying.');
        throw e;
      }
    }
    throw new Error('Provider retry cap reached');
  }
}
