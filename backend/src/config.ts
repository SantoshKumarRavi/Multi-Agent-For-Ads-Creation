import 'dotenv/config';
import { z } from 'zod';
import path from 'node:path';

const positive = (fallback: number) => z.coerce.number().positive().default(fallback);
const nonnegative = (fallback: number) => z.coerce.number().nonnegative().default(fallback);
// Central environment contract; Zod coerces numeric settings and supplies documented defaults.
export const configSchema = z.object({
  DATABASE_URL: z.string().default(''), DATABASE_SSL_CA_FILE: z.string().default(''), PORT: positive(3000),
  LOCAL_DEMO_MODE: z.enum(['true','false']).default('false'), LOCAL_DB_DIR: z.string().default('./data/local-db'),
  HOST: z.string().default('127.0.0.1'), PROCESS_ROLE: z.enum(['web','worker','all']).default('all'),
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),
  NODE_ENV: z.string().default('development'),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().default(''), OTEL_SERVICE_NAME: z.string().default('catalog-to-reels'),
  METRICS_TOKEN: z.string().default(''),
  MEDIA_DIR: z.string().default('./media'), WORKER_CONCURRENCY: positive(2),
  WORKER_ENABLED: z.string().default('true'), FREE_TIER_CONFIRMED: z.string().default('false'),
  LIVE_PROVIDER_CALLS_ENABLED: z.enum(['true','false']).default('false'), PUBLIC_REGISTRATION_ENABLED: z.enum(['true','false']).default('false'),
  GEMINI_API_KEY: z.string().default(''), GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  OPENROUTER_API_KEY: z.string().default(''), OPENROUTER_ENABLED: z.enum(['true', 'false']).default('false'),
  HF_TOKEN: z.string().default(''), HF_SPACE_ID: z.string().default(''),
  FAL_ENABLED: z.enum(['true', 'false']).default('false'), FAL_KEY: z.string().default(''),
  SUPABASE_URL: z.string().default(''), SUPABASE_SECRET_KEY: z.string().default(''), SUPABASE_STORAGE_BUCKET: z.string().default('grapes-media'),
  HF_SPACE_URL: z.string().default(''), HF_GRADIO_API_NAME: z.string().default(''),
  HF_INPUT_TEMPLATE: z.string().default('{}'), HF_OUTPUT_PATH: z.string().default('[0]'),
  HF_SCHEMA_VERIFIED: z.string().default('false'), I2V_MAX_SECONDS: positive(5),
  I2V_CREDITS_PER_CALL: positive(1), TENANT_VIDEO_SECONDS: nonnegative(10),
  TENANT_VIDEO_CREDITS: nonnegative(2), PROVIDER_VIDEO_SECONDS: nonnegative(10),
  PROVIDER_VIDEO_CREDITS: nonnegative(2), VIDEO_PROVIDER_CONCURRENCY: positive(1),
  PROVIDER_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(3).default(3),
  PROVIDER_TIMEOUT_MS: positive(180000), TTS_PROVIDER: z.enum(['elevenlabs','piper']).default('elevenlabs'),
  ELEVENLABS_API_KEY: z.string().default(''), ELEVENLABS_VOICE_ID: z.string().default(''),
  ELEVENLABS_MODEL_ID: z.string().default('eleven_multilingual_v2'),
  PIPER_EXECUTABLE: z.string().default(''), PIPER_MODEL_PATH: z.string().default(''),
  GROQ_API_KEY: z.string().default(''), GROQ_WHISPER_MODEL: z.string().default('whisper-large-v3-turbo'),
  FFMPEG_PATH: z.string().default('ffmpeg'), FFPROBE_PATH: z.string().default('ffprobe'),
  RENDER_WIDTH: z.coerce.number().int().positive().default(1080),
  RENDER_HEIGHT: z.coerce.number().int().positive().default(1920), CAPTION_FONT: z.string().default('Arial'),
  RENDER_FPS: z.coerce.number().int().min(15).max(60).default(30),
});
export type Config = z.infer<typeof configSchema>;
// Used by the server and utility scripts; validates required DB/TLS/render settings and resolves local paths.
export function loadConfig(overrides: Record<string, unknown> = {}): Config {
  const c = configSchema.parse({ ...process.env, ...overrides });
  if (!c.DATABASE_URL && c.NODE_ENV !== 'test' && c.LOCAL_DEMO_MODE !== 'true') {
    throw new Error('Set DATABASE_URL for hosted mode or LOCAL_DEMO_MODE=true for a persistent, single-machine local workspace.');
  }
  if (c.DATABASE_URL && c.LOCAL_DEMO_MODE !== 'true') {
    let url: URL;
    try { url = new URL(c.DATABASE_URL); } catch { throw new Error('DATABASE_URL must be a valid PostgreSQL connection URI.'); }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || !url.password || /\[YOUR[-_]PASSWORD\]/i.test(c.DATABASE_URL)) {
      throw new Error('DATABASE_URL needs the PostgreSQL host, database username and actual database password.');
    }
    if (url.searchParams.get('sslmode') === 'disable') throw new Error('Cloud PostgreSQL requires TLS. Remove sslmode=disable.');
  }
  if (c.LOCAL_DEMO_MODE === 'true' && c.NODE_ENV === 'production') throw new Error('LOCAL_DEMO_MODE is for a single-machine development workspace only.');
  c.MEDIA_DIR = path.resolve(process.cwd(), c.MEDIA_DIR);
  c.LOCAL_DB_DIR = path.resolve(process.cwd(), c.LOCAL_DB_DIR);
  if (c.DATABASE_SSL_CA_FILE) c.DATABASE_SSL_CA_FILE = path.resolve(process.cwd(), c.DATABASE_SSL_CA_FILE);
  if (c.RENDER_WIDTH * 16 !== c.RENDER_HEIGHT * 9 || c.RENDER_WIDTH % 2 || c.RENDER_HEIGHT % 2) {
    throw new Error('Render dimensions must be even and 9:16.');
  }
  return c;
}
// Used by /api/health and the UI to explain which cloud rendering capabilities are currently enabled.
export function readiness(c: Config) {
  if (c.LOCAL_DEMO_MODE === 'true') return { missing: [], videoMissing: ['Local mode uses source-photo motion; hosted video generation is disabled.'], canRender: true, canGenerateVideo: false, canRegister: true };
  const missing: string[] = [];
  if (c.LIVE_PROVIDER_CALLS_ENABLED !== 'true') missing.push('LIVE_PROVIDER_CALLS_ENABLED');
  if (c.FREE_TIER_CONFIRMED !== 'true') missing.push('FREE_TIER_CONFIRMED');
  if (!c.GEMINI_API_KEY && !(c.OPENROUTER_ENABLED === 'true' && c.OPENROUTER_API_KEY)) missing.push('An agent model provider');
  if (!c.GROQ_API_KEY) missing.push('GROQ_API_KEY');
  if (c.TTS_PROVIDER === 'elevenlabs') {
    for (const key of ['ELEVENLABS_API_KEY','ELEVENLABS_VOICE_ID'] as const) if (!c[key]) missing.push(key);
  } else {
    for (const key of ['PIPER_EXECUTABLE','PIPER_MODEL_PATH'] as const) if (!c[key]) missing.push(key);
  }
  const videoMissing: string[] = [];
  for (const key of ['HF_SPACE_ID','HF_SPACE_URL','HF_GRADIO_API_NAME'] as const) if (!c[key]) videoMissing.push(key);
  if (c.HF_SCHEMA_VERIFIED !== 'true') videoMissing.push('HF_SCHEMA_VERIFIED');
  try {
    const template = JSON.parse(c.HF_INPUT_TEMPLATE);
    const serialized = JSON.stringify(template);
    if (Array.isArray(template) || !template || typeof template !== 'object' || !serialized.includes('"input_image":"$image"') || !serialized.includes('"prompt":"$prompt"') || !serialized.includes('"seed":"$seed"')) videoMissing.push('HF_INPUT_TEMPLATE must be a Gradio named-argument object with $image, $prompt and $seed');
    if (!Array.isArray(JSON.parse(c.HF_OUTPUT_PATH))) videoMissing.push('HF_OUTPUT_PATH');
    if (c.HF_SPACE_URL && !/^https:\/\/[a-z0-9-]+\.hf\.space\/?$/.test(c.HF_SPACE_URL)) videoMissing.push('HF_SPACE_URL must be a hf.space HTTPS origin');
  } catch { videoMissing.push('HF_INPUT_TEMPLATE / HF_OUTPUT_PATH JSON'); }
  return { missing, videoMissing, canRender: !missing.length, canGenerateVideo: !missing.length && !videoMissing.length, canRegister: c.PUBLIC_REGISTRATION_ENABLED === 'true' };
}
