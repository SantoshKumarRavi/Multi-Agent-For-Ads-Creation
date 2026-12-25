import type { Config } from './config.js';
import type { Database } from './database.js';

export async function providerQuotas(db:Database,config:Config,forceRefresh=false){
  // Dashboard quota reader: refresh/caches Hugging Face data when available and marks other provider balances unavailable.
  if(config.LOCAL_DEMO_MODE==='true')return[
    {provider:'local-rendering',unit:'FFmpeg render jobs',source:'local',remaining:null,note:'Local source-photo motion does not use AI provider credits.'},
  ];
  const [cached]=await db.query('SELECT * FROM provider_snapshots WHERE provider=$1',['huggingface']);
  let hf=cached?.snapshot;
  let syncedAt=cached?.synced_at;
  let refreshError: string | null=null;
  if(config.HF_TOKEN&&(forceRefresh||!cached||Date.now()-new Date(cached.synced_at).getTime()>60000)){
    try{
      const response=await fetch('https://huggingface.co/api/spaces/zero-gpu/quota',{headers:{Authorization:'Bearer '+config.HF_TOKEN},signal:AbortSignal.timeout(10000)});
      if(response.ok){
        hf=await response.json();syncedAt=new Date().toISOString();
        await db.query('INSERT INTO provider_snapshots(provider,snapshot,synced_at) VALUES($1,$2,$3) ON CONFLICT(provider) DO UPDATE SET snapshot=excluded.snapshot,synced_at=excluded.synced_at',['huggingface',JSON.stringify(hf),syncedAt]);
      } else refreshError=`Quota request returned HTTP ${response.status}`;
    }catch{refreshError='Quota request failed';}
  }
  const stale=!!syncedAt && Date.now()-new Date(syncedAt).getTime()>120000;
  return [
    {provider:'huggingface',unit:'GPU seconds',source:hf?'provider_api':'unavailable',allowance:hf?.base??null,remaining:hf?.remaining??hf?.current??null,runsRemaining:hf?.runs?.remaining??null,resetAt:hf?.resetsAt??hf?.resets_at??null,syncedAt:syncedAt??null,stale,refreshError},
    {provider:'gemini',unit:'requests/tokens',source:'unavailable',remaining:null,note:'See AI Studio for account limits. Individual token usage is in the call ledger.'},
    {provider:'groq',unit:'audio seconds',source:'unavailable',remaining:null,note:'Word-timing usage is in the call ledger. See Groq for remaining account quota.'},
    {provider:'piper',unit:'local compute',source:'local',remaining:null,note:'Local voice generation uses no cloud voice credits.'},
  ];
}

export function quotaIsExhausted(quota: { remaining?: unknown; runsRemaining?: unknown; stale?: boolean; refreshError?: unknown }) {
  if (quota.stale || quota.refreshError) return false;
  return [quota.remaining, quota.runsRemaining].some(value =>
    (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number(value) <= 0);
}
