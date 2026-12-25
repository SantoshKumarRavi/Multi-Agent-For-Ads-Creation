import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { loadConfig, readiness } from './config.js';
import { Storage } from './storage.js';

// Preflight CLI used by npm run doctor; reports configuration and DB/TLS status without printing secrets or calling AI.
const c=loadConfig(), r=readiness(c);
console.log('Configuration check');
console.log('Database:',c.LOCAL_DEMO_MODE==='true'?`persistent local PGlite (${c.LOCAL_DB_DIR})`:c.DATABASE_URL?'Supabase PostgreSQL session pooler, TLS certificate verification enabled':'in-memory test database');
console.log('Hosted registration:',c.LOCAL_DEMO_MODE==='true'||c.PUBLIC_REGISTRATION_ENABLED==='true'?'enabled':'closed');
console.log('Live provider calls:',c.LIVE_PROVIDER_CALLS_ENABLED==='true'&&c.FREE_TIER_CONFIRMED==='true'?'enabled by operator switches':'blocked by operator switches');
const storage=new Storage(c);
console.log('Media storage:',storage.enabled?`private Supabase Storage bucket ${c.SUPABASE_STORAGE_BUCKET}`:`local directory ${c.MEDIA_DIR}`);
if(storage.enabled) console.log('Temporary media work cache:',path.join(process.env.TEMP||process.env.TMP||'system temp','grapes-media'));
console.log('Missing voice, transcription or agent configuration:',r.missing.length?r.missing.join(', '):'none');
console.log('Missing image-to-video configuration:',r.videoMissing.length?r.videoMissing.join(', '):'none');
for (const [name,cmd] of [['FFmpeg',c.FFMPEG_PATH],['FFprobe',c.FFPROBE_PATH]]) {
  try { const {stdout}=await promisify(execFile)(cmd,['-version']); console.log(name+':',stdout.split('\n')[0]); }
  catch { console.log(name+': not found at',cmd); process.exitCode=1; }
}
if (c.DATABASE_URL && c.LOCAL_DEMO_MODE !== 'true') {
  try {
    const ca = c.DATABASE_SSL_CA_FILE ? await readFile(c.DATABASE_SSL_CA_FILE,'utf8') : undefined;
    const url = new URL(c.DATABASE_URL);
    for (const key of ['sslmode','sslcert','sslkey','sslrootcert','uselibpqcompat']) url.searchParams.delete(key);
    const pool = new pg.Pool({connectionString:url.href,max:1,connectionTimeoutMillis:10000,
      ssl:{rejectUnauthorized:true,...(ca?{ca}:{})}});
    try {
      const result=await pool.query("SELECT current_database() AS database, to_regclass('grapes.tenants') IS NOT NULL AS schema_initialized");
      console.log('Supabase TLS connection: verified');
      console.log('Private application schema initialized:',result.rows[0].schema_initialized);
    } finally { await pool.end(); }
  } catch (error) {
    const e=error as NodeJS.ErrnoException;
    let message=e.message||String(error);
    for(const secret of [c.DATABASE_URL,c.SUPABASE_SECRET_KEY,c.GEMINI_API_KEY,c.OPENROUTER_API_KEY,c.HF_TOKEN,c.FAL_KEY]) {
      if(secret) message=message.replaceAll(secret,'[REDACTED]');
    }
    message=message.replace(/[A-Za-z0-9+/=]{120,}/g,'[long token omitted]').slice(0,500);
    console.log('Supabase connection check failed:',e.code||'unknown',message);
    if (e.code==='ENOENT') console.log('Download the database CA from Supabase Database > Settings > SSL Configuration and set DATABASE_SSL_CA_FILE.');
    process.exitCode=1;
  }
}
console.log('This check does not contact providers or verify free usage, account quota, API schemas or credentials.');
