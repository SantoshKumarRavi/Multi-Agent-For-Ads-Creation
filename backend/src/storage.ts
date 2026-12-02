import type { Config } from './config.js';

class StorageError extends Error {
  constructor(public status:number,public code:string) { super(`Supabase Storage request failed (HTTP ${status}${code?`, ${code}`:''})`); }
}

export class Storage {
  constructor(private config: Config) {}
  get enabled() { return this.config.NODE_ENV !== 'test' && !!this.config.SUPABASE_URL && !!this.config.SUPABASE_SECRET_KEY; }
  private async request(path: string, init: RequestInit = {}) {
    const url = new URL(this.config.SUPABASE_URL);
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.supabase.co')) throw new Error('Invalid Supabase project URL');
    const response = await fetch(`${url.origin}/storage/v1/${path}`, {...init, headers: {...init.headers, apikey:this.config.SUPABASE_SECRET_KEY, Authorization:`Bearer ${this.config.SUPABASE_SECRET_KEY}`}, signal:AbortSignal.timeout(120000)});
    if (!response.ok) {
      const body=await response.json().catch(()=>({})) as {code?:string};
      throw new StorageError(response.status,body.code||'');
    }
    return response;
  }
  async ensureBucket() {
    try { await this.request(`bucket/${encodeURIComponent(this.config.SUPABASE_STORAGE_BUCKET)}`); }
    catch (error) {
      if (!(error instanceof StorageError) || (error.status!==404 && error.code!=='NoSuchBucket')) throw error;
      await this.request('bucket',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:this.config.SUPABASE_STORAGE_BUCKET,name:this.config.SUPABASE_STORAGE_BUCKET,public:false})});
    }
    const info=await (await this.request(`bucket/${encodeURIComponent(this.config.SUPABASE_STORAGE_BUCKET)}`)).json() as {public?:boolean};
    if (info.public) throw new Error('Supabase media bucket must be private');
  }
  private objectPath(key: string) { return `object/${encodeURIComponent(this.config.SUPABASE_STORAGE_BUCKET)}/${key.split('/').map(encodeURIComponent).join('/')}`; }
  async upload(key:string,bytes:Buffer,contentType:string) {
    await this.request(this.objectPath(key),{method:'POST',headers:{'Content-Type':contentType,'x-upsert':'true'},body:new Uint8Array(bytes)});
  }
  async download(key:string) {
    const response=await this.request(`object/authenticated/${encodeURIComponent(this.config.SUPABASE_STORAGE_BUCKET)}/${key.split('/').map(encodeURIComponent).join('/')}`);
    return Buffer.from(await response.arrayBuffer());
  }
}
