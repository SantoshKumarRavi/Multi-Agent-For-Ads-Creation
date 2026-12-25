import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { trace, SpanStatusCode } from '@opentelemetry/api';
import { Counter, Histogram, Registry, collectDefaultMetrics } from '@prometheus-io/client';
import type { Config } from './config.js';

const registry = new Registry();
let defaultMetricsInitialized=false;
export function initializeMetrics(){if(!defaultMetricsInitialized){collectDefaultMetrics({register:registry,prefix:'grapes_'});defaultMetricsInitialized=true;}}
export const providerCalls = new Counter({ name:'grapes_provider_calls_total', help:'Provider calls by provider, role and terminal status.', labelNames:['provider','operation','status'], registers:[registry] });
export const providerDuration = new Histogram({ name:'grapes_provider_call_duration_seconds', help:'Provider call duration in seconds.', labelNames:['provider','operation'], buckets:[0.1,0.5,1,2,5,10,30,60,120,300], registers:[registry] });
export const workflowJobs = new Counter({ name:'grapes_workflow_jobs_total', help:'Workflow jobs by kind and terminal outcome.', labelNames:['kind','status'], registers:[registry] });
export const queueWait = new Histogram({ name:'grapes_workflow_queue_wait_seconds', help:'Wait from the current enqueue/availability time to worker claim.', labelNames:['kind'], buckets:[1,5,15,30,60,120,300,600], registers:[registry] });
export const workflowDuration = new Histogram({ name:'grapes_workflow_job_duration_seconds', help:'Workflow job duration in seconds.', labelNames:['kind'], buckets:[1,5,15,30,60,120,300,600,1200], registers:[registry] });
export const renderedReels = new Counter({ name:'grapes_reels_rendered_total', help:'Final reel render results.', labelNames:['status'], registers:[registry] });
export const fallbackShots = new Counter({ name:'grapes_shot_fallbacks_total', help:'Shots that use local source-photo motion instead of generated video.', labelNames:['reason'], registers:[registry] });
export const httpRequests = new Counter({ name:'grapes_http_requests_total', help:'HTTP response counts by method, normalized route and status code.', labelNames:['method','route','status'], registers:[registry] });
export const httpDuration = new Histogram({ name:'grapes_http_request_duration_seconds', help:'HTTP request latency by method and normalized route.', labelNames:['method','route'], buckets:[0.005,0.01,0.025,0.05,0.1,0.25,0.5,1,2,5], registers:[registry] });
export const criticResults = new Counter({ name:'grapes_critic_results_total', help:'Live critic verdict counts.', labelNames:['verdict','model'], registers:[registry] });
export const agentDelegations = new Counter({ name:'grapes_agent_delegations_total', help:'Specialist agent delegation outcomes.', labelNames:['delegator','delegate','status'], registers:[registry] });
export const stageDuration = new Histogram({ name:'grapes_workflow_stage_duration_seconds', help:'Duration by low-cardinality graph stage.', labelNames:['stage','status'], buckets:[0.1,0.5,1,2,5,10,30,60,120,300], registers:[registry] });
let sdk: NodeSDK | undefined;

export async function initializeTelemetry(config: Config) {
  if (!config.OTEL_EXPORTER_OTLP_ENDPOINT) return;
  const base=config.OTEL_EXPORTER_OTLP_ENDPOINT.replace(/\/$/,'');
  const url=base.endsWith('/v1/traces')?base:`${base}/v1/traces`;
  const rawHeaders=process.env.OTEL_EXPORTER_OTLP_TRACES_HEADERS||process.env.OTEL_EXPORTER_OTLP_HEADERS||'';
  const headers=Object.fromEntries(rawHeaders.split(',').map(v=>v.trim()).filter(Boolean).map(v=>{const i=v.indexOf('=');return i<0?['','']:[v.slice(0,i).trim(),decodeURIComponent(v.slice(i+1).trim())];}).filter(([k])=>k));
  sdk=new NodeSDK({
    resource:resourceFromAttributes({'service.name':config.OTEL_SERVICE_NAME,'service.version':process.env.npm_package_version||'0.1.0'}),
    traceExporter:new OTLPTraceExporter({url,headers}),
  });
  await sdk.start();
}
export async function shutdownTelemetry() { await sdk?.shutdown(); }
export async function metricsText() { return registry.metrics(); }
export const telemetryTracer = trace.getTracer('catalog-to-reels');
export { SpanStatusCode };
