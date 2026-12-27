import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeCsvCatalog, normalizeShopifyCatalog, assertPublicHttpsUrl } from '../src/public.js';

test('shopify catalog normalization keeps discounts, availability and image links', () => {
  const result = normalizeShopifyCatalog({ products: [
    { id: 101, handle: 'rush-bundle', title: 'Rush <b>Bundle</b>', vendor: 'Rush', product_type: 'Bundle', body_html: '<p>Great kit</p>',
      variants: [{ price: '80.00', compare_at_price: '100.00', available: true }], images: [{ src: 'https://cdn.shopify.com/a.jpg' }] },
    { id: 102, handle: 'sold-out', title: 'Sold Out', variants: [{ price: '20.00', available: false }], images: [{ src: 'https://cdn.shopify.com/b.jpg' }] },
    { id: 103, handle: 'no-image', title: 'No Image', variants: [{ price: '10.00', available: true }], images: [] },
  ] }, 'https://shop.example');
  assert.equal(result.products.length, 2);
  assert.equal(result.skipped, 1);
  assert.equal(result.products[0].title, 'Rush Bundle');
  assert.equal(result.products[0].compareAtPrice, 100);
  assert.equal(result.products[0].storeUrl, 'https://shop.example/products/rush-bundle');
  assert.equal(result.products[1].available, false);
});

test('csv normalization accepts shopify export columns and flags unavailable rows', () => {
  const csv = [
    'Handle,Title,Variant Price,Variant Compare At Price,Image Src,Variant SKU,Status,Variant Inventory Qty,Variant Inventory Policy',
    'kit-1,Rush Kit,80,100,https://cdn.shopify.com/kit.jpg,SKU-1,active,5,deny',
    'kit-2,Sold Kit,30,40,https://cdn.shopify.com/sold.jpg,SKU-2,active,0,deny',
    ',,,,https://cdn.shopify.com/extra.jpg,,,',
  ].join('\n');
  const result = normalizeCsvCatalog(csv, 'https://shop.example');
  assert.equal(result.products.length, 2);
  assert.equal(result.skipped, 0);
  assert.equal(result.products[0].compareAtPrice, 100);
  assert.equal(result.products[0].available, true);
  assert.equal(result.products[1].available, false);
});

test('public URL guard rejects private and non-HTTPS targets', async () => {
  await assert.rejects(() => assertPublicHttpsUrl('http://example.com/catalog'), /HTTPS/i);
  await assert.rejects(() => assertPublicHttpsUrl('https://127.0.0.1/catalog'), /Private/i);
  await assert.rejects(() => assertPublicHttpsUrl('https://localhost/catalog'), /Private|local/i);
  await assert.rejects(() => assertPublicHttpsUrl('https://10.0.0.5/catalog'), /Private/i);
  const ok = await assertPublicHttpsUrl('https://example.com/products.json');
  assert.equal(ok.hostname, 'example.com');
});

test('public studio stores leads, hosts rendered videos and rejects malformed uploads', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'grapes-public-'));
  const port = 21000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: '', FREE_TIER_CONFIRMED: 'false', PUBLIC_REGISTRATION_ENABLED: 'false',
      MEDIA_DIR: path.join(dir, 'media'), PORT: String(port), WORKER_ENABLED: 'false', SUPABASE_URL: '', SUPABASE_SECRET_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = ''; child.stdout.on('data', b => output += b); child.stderr.on('data', b => output += b);
  const root = `http://127.0.0.1:${port}/api`;
  try {
    let ready = false;
    for (let i = 0; i < 300; i++) { try { const r = await fetch(root + '/health'); if (r.ok) { ready = true; break; } } catch {} await new Promise(r => setTimeout(r, 150)); }
    assert.ok(ready, output);
    const health = await (await fetch(root + '/health')).json() as any;
    assert.equal(health.capabilities.publicStudio, true);
    assert.equal(health.capabilities.publicRenderHosting, true);

    const leadRes = await fetch(root + '/leads', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Test Buyer', email: 'buyer@example.com', storeUrl: 'https://shop.example', goal: 'catalog video', skuCount: 12, audit: { ready: 10 } }) });
    assert.equal(leadRes.status, 200);
    const lead = await leadRes.json() as any;
    assert.match(lead.reference, /^GR-[A-F0-9]{6}$/);
    assert.equal(lead.ok, true);

    const video = Buffer.alloc(4096, 0x2a);
    video.writeUInt32BE(0x18, 0); video.write('ftypisom', 4, 'ascii');
    const meta = Buffer.from(JSON.stringify({ productId: '101', title: 'Rush Kit' })).toString('base64');
    const upload = await fetch(root + '/public/renders', { method: 'POST', headers: { 'content-type': 'video/mp4', 'x-render-filename': 'rush-kit.mp4', 'x-render-meta': meta }, body: video });
    assert.equal(upload.status, 200);
    const uploadBody = await upload.json() as any;
    assert.match(uploadBody.url, /\/api\/public\/render\/[a-f0-9]{64}$/);
    assert.equal(uploadBody.filename, 'rush-kit.mp4');
    const token = uploadBody.url.split('/').pop();
    const served = await fetch(`${root}/public/render/${token}`);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'video/mp4');
    assert.deepEqual(Buffer.from(await served.arrayBuffer()), video);

    const badUpload = await fetch(root + '/public/renders', { method: 'POST', headers: { 'content-type': 'video/mp4' }, body: Buffer.from('not a real video file'.repeat(100)) });
    assert.equal(badUpload.status, 400);
    const missing = await fetch(`${root}/public/render/${'0'.repeat(64)}`);
    assert.equal(missing.status, 404);
    const badImport = await fetch(root + '/public/catalog/import-url', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'http://127.0.0.1/catalog' }) });
    assert.equal(badImport.status, 400);
    const privateImage = await fetch(root + '/public/image?url=' + encodeURIComponent('https://127.0.0.1/secret.png'));
    assert.equal(privateImage.status, 400);
    const badLead = await fetch(root + '/leads', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'No Email' }) });
    assert.equal(badLead.status, 400);
  } finally {
    child.kill();
    await new Promise<void>(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', () => resolve()); });
    await rm(dir, { recursive: true, force: true });
  }
});
