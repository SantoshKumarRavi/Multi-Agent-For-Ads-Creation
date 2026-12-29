import type { Config } from './config.js';
import { delay } from './calls.js';

class StorageError extends Error {
  // Preserve status/code so callers can tell a missing bucket from an actual permission/network failure.
  constructor(public status:number,public code:string) { super(`Supabase Storage request failed (HTTP ${status}${code?`, ${code}`:''})`); }
}
// Storage operations are idempotent (uploads upsert, downloads are reads), so transient 5xx/429
// responses and network errors are retried with bounded backoff before failing the caller.
const transient = (error: unknown) => !(error instanceof StorageError) || error.status === 429 || error.status >= 500;

// Private Supabase Storage adapter owned by Media; keeps cloud file access on the backend.
export class Storage {
  // Keep Supabase configuration together so media code does not directly construct authenticated HTTP requests.
  constructor(private config: Config) {}
  // Server-only storage is disabled in tests and unless both project URL and secret credential are configured.
  get enabled() { return this.config.NODE_ENV !== 'test' && this.config.LOCAL_DEMO_MODE !== 'true' && !!this.config.SUPABASE_URL && !!this.config.SUPABASE_SECRET_KEY; }
  // Shared REST boundary validates the Supabase host, attaches the private key, and bounds request duration.
  private async request(path: string, init: RequestInit = {}) {
    const url = new URL(this.config.SUPABASE_URL);
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.supabase.co')) throw new Error('Invalid Supabase project URL');
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await fetch(`${url.origin}/storage/v1/${path}`, {...init, headers: {...init.headers, apikey:this.config.SUPABASE_SECRET_KEY, Authorization:`Bearer ${this.config.SUPABASE_SECRET_KEY}`}, signal:AbortSignal.timeout(120000)});
        if (response.ok) return response;
        const body=await response.json().catch(()=>({})) as {code?:string};
        throw new StorageError(response.status,body.code||'');
      } catch (error) {
        if (attempt >= 3 || !transient(error)) throw error;
        await delay(500 * 2 ** (attempt - 1));
      }
    }
  }
  // Called by media startup migration; create the bucket if absent and reject public visibility.
  async ensureBucket() {
    try { await this.request(`bucket/${encodeURIComponent(this.config.SUPABASE_STORAGE_BUCKET)}`); }
    catch (error) {
      if (!(error instanceof StorageError) || (error.status!==404 && error.code!=='NoSuchBucket')) throw error;
      await this.request('bucket',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:this.config.SUPABASE_STORAGE_BUCKET,name:this.config.SUPABASE_STORAGE_BUCKET,public:false})});
    }
    const info=await (await this.request(`bucket/${encodeURIComponent(this.config.SUPABASE_STORAGE_BUCKET)}`)).json() as {public?:boolean};
    if (info.public) throw new Error('Supabase media bucket must be private');
  }
  // Encode each tenant/reel/object key segment independently for the Storage REST path.
  private objectPath(key: string) { return `object/${encodeURIComponent(this.config.SUPABASE_STORAGE_BUCKET)}/${key.split('/').map(encodeURIComponent).join('/')}`; }
  // Media.asset calls this to upload bytes and then records the supabase:// key in PostgreSQL.
  async upload(key:string,bytes:Buffer,contentType:string) {
    await this.request(this.objectPath(key),{method:'POST',headers:{'Content-Type':contentType,'x-upsert':'true'},body:new Uint8Array(bytes)});
  }
  // Media.materialize calls this when a stored object must be streamed or passed to FFmpeg.
  async download(key:string) {
    const response=await this.request(`object/authenticated/${encodeURIComponent(this.config.SUPABASE_STORAGE_BUCKET)}/${key.split('/').map(encodeURIComponent).join('/')}`);
    return Buffer.from(await response.arrayBuffer());
  }
}
