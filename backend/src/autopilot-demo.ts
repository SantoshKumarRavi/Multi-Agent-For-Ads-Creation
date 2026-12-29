import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

// Live Autopilot batch runner: signs in as the provisioned brand, imports the real mock.shop
// catalog, submits one batch (Planner picks 5 SKUs) and waits for the worker to finish.
// It then downloads every finished MP4 to evidence/reels/ for the submission bundle.
const root = 'http://127.0.0.1:' + (process.env.PORT || '3000') + '/api';
let cookie = '';
async function request(route: string, body?: unknown, raw = false) {
  const r = await fetch(root + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  if (raw) {
    if (!r.ok) throw new Error(route + ' HTTP ' + r.status);
    return Buffer.from(await r.arrayBuffer());
  }
  const data = await r.json();
  if (!r.ok) throw new Error(route + ' HTTP ' + r.status + ': ' + (data.error || 'request failed'));
  if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie')!.split(';')[0];
  return data;
}

// Defaults to Brand A; set DEMO_BRAND=B..J to run the evidence batch under another seeded brand.
const brand = (process.env.DEMO_BRAND || 'A').toUpperCase();
const username = process.env[`TEST_USER_${brand}_USERNAME`];
const password = process.env[`TEST_USER_${brand}_PASSWORD`];
if (!username || !password) throw new Error(`Set TEST_USER_${brand}_USERNAME / TEST_USER_${brand}_PASSWORD in backend/.env`);
await request('/login', { username, password });
const me = await request('/me');
console.log('Signed in as', username, '· tenant', me.tenant_id);

const catalog = await request('/catalog/mock-shop', {});
console.log('Imported mock.shop catalog', catalog.id, catalog.name);
const products = await request(`/catalog/${catalog.id}/products`);
console.log('Products:', Array.isArray(products) ? products.length : products.products?.length);

const batch = await request('/batches', { catalogId: catalog.id, idempotencyKey: randomUUID(), videoModel: 'huggingface' });
console.log('Batch', batch.id, 'created');

const directory = path.resolve('../evidence');
await mkdir(directory, { recursive: true });
let previous = '';
let terminal: any = null;
for (let i = 0; i < 360; i++) {
  const dashboard = await request('/dashboard');
  const current = dashboard.batches.find((b: any) => b.id === batch.id);
  const reels = dashboard.reels.filter((r: any) => r.batch_id === batch.id);
  const jobs = dashboard.jobs.filter((j: any) => j.batch_id === batch.id);
  const summary = JSON.stringify({
    batch: current?.status,
    reels: reels.map((r: any) => ({ rank: r.rank, title: r.title, status: r.status, error: r.error })),
    jobs: jobs.map((j: any) => ({ kind: j.kind, status: j.status, error: j.error })),
  });
  if (summary !== previous) { console.log(new Date().toISOString(), summary); previous = summary; }
  await writeFile(path.join(directory, 'autopilot-batch.json'), JSON.stringify({
    checkedAt: new Date().toISOString(), batch: current, reels,
    shots: dashboard.shots.filter((s: any) => reels.some((r: any) => r.id === s.reel_id)),
    jobs, logs: dashboard.logs.filter((l: any) => l.batch_id === batch.id), budgets: dashboard.budgets,
  }, null, 2));
  if (jobs.length && jobs.every((j: any) => ['complete', 'needs_person', 'superseded', 'failed'].includes(j.status))) {
    terminal = current;
    console.log('Terminal batch result', JSON.stringify(current));
    break;
  }
  await new Promise(resolve => setTimeout(resolve, 5000));
  if (i === 359) { console.log('Batch still active after 30 minutes; state saved.'); process.exitCode = 1; }
}
if (terminal) {
  const dashboard = await request('/dashboard');
  const reels = dashboard.reels.filter((r: any) => r.batch_id === batch.id && r.status === 'complete' && r.asset_id);
  const reelsDir = path.join(directory, 'reels');
  await mkdir(reelsDir, { recursive: true });
  for (const reel of reels) {
    const bytes = await request(`/assets/${reel.asset_id}`, undefined, true);
    const slug = String(reel.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
    const file = path.join(reelsDir, `reel-${reel.rank}-${slug}.mp4`);
    await writeFile(file, bytes as Buffer);
    console.log('Saved', file, (bytes as Buffer).length, 'bytes');
  }
  const shots = dashboard.shots.filter((s: any) => reels.some((r: any) => r.id === s.reel_id));
  console.log('Genuine I2V shots:', shots.filter((s: any) => s.actual_mode === 'video').length, '· finished reels:', reels.length);
  if (!terminal.assignment_complete) {
    console.log('Batch finished but assignment_complete=false (needs >=5 reels with >=2 genuine I2V).');
    process.exitCode = 2;
  }
}
