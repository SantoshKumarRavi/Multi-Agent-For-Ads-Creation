import { AsyncLocalStorage } from 'node:async_hooks';
import pino from 'pino';

export type LogContext={requestId?:string;runId?:string;jobId?:string;batchId?:string;reelId?:string;shotId?:string;shotVersion?:number;graphNode?:string;agentName?:string};
const context=new AsyncLocalStorage<LogContext>();
const sink=pino({
  level:process.env.LOG_LEVEL||'info',
  base:{service:'catalog-to-reels'},
  redact:{paths:['apiKey','api_key','authorization','password','token','DATABASE_URL','database_url'],censor:'[REDACTED]'},
});

export function withLogContext<T>(value:LogContext,run:()=>T):T{return context.run({...context.getStore(),...value},run);}
function write(level:'info'|'warn'|'error',event:string,fields:Record<string,unknown>={}){
  sink[level]({event,...(context.getStore()||{}),...fields});
}
export const appLog={
  info:(event:string,fields?:Record<string,unknown>)=>write('info',event,fields),
  warn:(event:string,fields?:Record<string,unknown>)=>write('warn',event,fields),
  error:(event:string,fields?:Record<string,unknown>)=>write('error',event,fields),
};
