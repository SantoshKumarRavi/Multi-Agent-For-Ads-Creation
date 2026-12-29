import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request as httpsRequest } from 'node:https';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import type { Transform } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { parse } from 'csv-parse/sync';

// Bounded, SSRF-aware network helpers for the public self-serve studio. These routes never attach
// workspace cookies, so they only ever fetch public HTTPS resources and cap every response size.
export class PublicFetchError extends Error {
  constructor(message: string, public status = 422) { super(message); }
}

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

function privateAddress(ip: string): boolean {
  const address = ip.toLowerCase();
  if (address.startsWith('::ffff:')) return privateAddress(address.slice(7));
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  return address === '::' || address === '::1' || address.startsWith('fc') || address.startsWith('fd') ||
    address.startsWith('fe8') || address.startsWith('fe9') || address.startsWith('fea') || address.startsWith('feb') ||
    address.startsWith('ff');
}

// Require HTTPS, reject embedded credentials/non-standard ports, and resolve DNS so a public hostname
// cannot point at loopback, link-local, or RFC1918 infrastructure.
export async function assertPublicHttpsUrl(raw: string): Promise<URL> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new PublicFetchError('Enter a valid public HTTPS URL.', 400); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new PublicFetchError('Only public HTTPS URLs without credentials are supported.', 400);
  if (url.port && url.port !== '443') throw new PublicFetchError('Only standard HTTPS port 443 is supported.', 400);
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost') || host === 'metadata.google.internal') {
    throw new PublicFetchError('Private or local hostnames are not allowed.', 400);
  }
  if (isIP(host)) {
    if (privateAddress(host)) throw new PublicFetchError('Private network addresses are not allowed.', 400);
    return url;
  }
  let addresses: { address: string }[];
  try { addresses = await lookup(host, { all: true }); }
  catch { throw new PublicFetchError('The host could not be resolved. Check the URL and try again.', 422); }
  if (!addresses.length || addresses.some(entry => privateAddress(entry.address))) throw new PublicFetchError('Private network addresses are not allowed.', 400);
  return url;
}

type BoundedFetch = { bytes: Buffer; contentType: string; finalUrl: string; headers: Headers };

type RawHttpsResponse = { status: number; headers: IncomingHttpHeaders; stream: IncomingMessage };

// Uses node:https with browser navigation headers (instead of undici's fetch fingerprint) because
// several Shopify storefront WAFs reject Node's default fetch client with HTTP 429.
function requestHttps(url: URL, accept: string, timeoutMs: number): Promise<RawHttpsResponse> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(url, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': accept,
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept-Encoding': 'gzip, deflate, br',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'none',
        'Sec-Fetch-User': '?1',
        'Upgrade-Insecure-Requests': '1',
      },
    }, response => resolve({ status: response.statusCode ?? 0, headers: response.headers, stream: response }));
    req.setTimeout(timeoutMs, () => { const error = new Error('Request timed out'); error.name = 'TimeoutError'; req.destroy(error); });
    req.on('error', reject);
    req.end();
  });
}

function decoderFor(encoding: string | undefined): Transform | null {
  const value = (encoding || '').toLowerCase().trim();
  if (!value || value === 'identity') return null;
  if (value === 'gzip' || value === 'x-gzip') return createGunzip();
  if (value === 'br') return createBrotliDecompress();
  if (value === 'deflate') return createInflate();
  return null;
}

// Follow a short redirect chain manually so every hop is re-validated; cap body size while streaming.
export async function fetchPublicResource(raw: string, options: { maxBytes: number; accept: string; timeoutMs?: number; maxRedirects?: number }): Promise<BoundedFetch> {
  const maxRedirects = options.maxRedirects ?? 3;
  let current = await assertPublicHttpsUrl(raw);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    let response: RawHttpsResponse;
    try {
      response = await requestHttps(current, options.accept, options.timeoutMs ?? 12000);
    } catch (error) {
      const name = (error as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new PublicFetchError('The remote server timed out. Try again or upload a CSV instead.', 422);
      throw new PublicFetchError('The remote server could not be reached. Try again or upload a CSV instead.', 422);
    }
    const header = (name: string) => { const value = response.headers[name.toLowerCase()]; return Array.isArray(value) ? value[0] ?? '' : value ?? ''; };
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      response.stream.resume();
      const location = header('location');
      if (!location || hop === maxRedirects) throw new PublicFetchError('Too many redirects while fetching the URL.', 422);
      try { current = await assertPublicHttpsUrl(new URL(location, current).href); }
      catch (error) { if (error instanceof PublicFetchError) throw error; throw new PublicFetchError('The URL redirected to an unsupported address.', 422); }
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      response.stream.resume();
      throw new PublicFetchError(response.status === 429 ? 'The store is rate-limiting catalog reads right now (HTTP 429). Wait a minute and try again, or upload a CSV export instead.' : `The remote server returned HTTP ${response.status}.`, 422);
    }
    const declared = Number(header('content-length') || '0');
    if (declared > options.maxBytes) { response.stream.destroy(); throw new PublicFetchError('The remote response is too large to import.', 413); }
    const contentType = header('content-type').split(';')[0].trim().toLowerCase();
    const decoder = decoderFor(header('content-encoding'));
    const stream = decoder ? response.stream.pipe(decoder) : response.stream;
    const chunks: Buffer[] = []; let total = 0;
    try {
      for await (const chunk of stream) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        total += buffer.byteLength;
        if (total > options.maxBytes) { response.stream.destroy(); stream.destroy(); throw new PublicFetchError('The remote response is too large to import.', 413); }
        chunks.push(buffer);
      }
    } catch (error) {
      if (error instanceof PublicFetchError) throw error;
      const name = (error as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new PublicFetchError('The remote server timed out. Try again or upload a CSV instead.', 422);
      throw new PublicFetchError('The remote server closed the connection unexpectedly.', 422);
    }
    return { bytes: Buffer.concat(chunks, total), contentType, finalUrl: current.href, headers: new Headers() };
  }
  throw new PublicFetchError('Too many redirects while fetching the URL.', 422);
}

export type PublicProduct = {
  id: string; handle: string; title: string; price: number; compareAtPrice: number | null;
  currency: string; available: boolean; imageUrl: string; imageLink: string;
  vendor: string; productType: string; description: string; storeUrl: string;
};

function cleanText(value: unknown, max: number): string {
  return String(value ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function publicImage(raw: unknown): string {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (value.startsWith('//')) return `https:${value}`;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : '';
  } catch { return ''; }
}

// Convert a Shopify products.json payload into the compact product model the studio renders.
export function normalizeShopifyCatalog(payload: unknown, origin: string): { products: PublicProduct[]; skipped: number } {
  if (!payload || typeof payload !== 'object' || !Array.isArray((payload as { products?: unknown }).products)) {
    throw new PublicFetchError('That URL did not return a Shopify products.json catalog. Use a store URL or upload its CSV export.', 422);
  }
  const raw = (payload as { products: any[] }).products.slice(0, 80);
  const products: PublicProduct[] = []; let skipped = 0;
  for (const item of raw) {
    if (!item || typeof item !== 'object') { skipped++; continue; }
    const variants = Array.isArray(item.variants) ? item.variants : [];
    const variant = variants.find((candidate: any) => candidate?.available) ?? variants[0];
    const title = cleanText(item.title, 200);
    const image = publicImage(item.images?.find((entry: any) => entry?.src)?.src ?? item.image?.src);
    const price = Number(variant?.price);
    if (!title || !image || !variant || !Number.isFinite(price) || price < 0) { skipped++; continue; }
    const compareRaw = Number(variant.compare_at_price);
    const compareAtPrice = Number.isFinite(compareRaw) && compareRaw > price ? compareRaw : null;
    const handle = cleanText(item.handle, 160) || String(item.id ?? products.length + 1);
    const imageUrl = image;
    products.push({
      id: String(item.id ?? handle), handle, title, price, compareAtPrice, currency: 'USD',
      available: Boolean(variant.available), imageUrl, imageLink: imageUrl,
      vendor: cleanText(item.vendor, 120), productType: cleanText(item.product_type, 120),
      description: cleanText(item.body_html, 400),
      storeUrl: new URL(`/products/${encodeURIComponent(handle)}`, origin).href,
    });
  }
  if (!products.length) throw new PublicFetchError('No renderable products were found in that catalog feed.', 422);
  return { products, skipped };
}

// Parse Shopify's product export or a generic CSV (title, price, image_url) into the same model.
export function normalizeCsvCatalog(text: string, origin = ''): { products: PublicProduct[]; skipped: number } {
  let rows: Record<string, string>[];
  try {
    rows = parse(text, { columns: true, skip_empty_lines: true, trim: true, bom: true, max_record_size: 100000, relax_column_count: true });
  } catch { throw new PublicFetchError('The CSV could not be parsed. Include title, price and HTTPS image URL columns.', 400); }
  const lower = (row: Record<string, string>) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.trim().toLowerCase(), String(value ?? '').trim()]));
  const normalized = rows.map(lower);
  const titles = new Map<string, string>(), images = new Map<string, string>();
  for (const row of normalized) {
    const handle = row.handle || '';
    if (handle && (row.title || row.name || row.product_name)) titles.set(handle, row.title || row.name || row.product_name);
    if (handle) { const image = row['image src'] || row.image_url || row.image || row['variant image']; if (image) images.set(handle, image); }
  }
  const products: PublicProduct[] = []; let skipped = 0;
  for (const [index, row] of normalized.entries()) {
    const handle = row.handle || row.handle_handle || '';
    const title = cleanText(row.title || row.name || row.product_name || titles.get(handle), 200);
    const priceRaw = row.price || row['variant price'] || row.unit_price || '';
    const imageRaw = row.image_url || row.image || row['image src'] || row['variant image'] || images.get(handle) || '';
    if (!title && !priceRaw) continue;
    const image = publicImage(imageRaw);
    const price = Number(String(priceRaw).replace(/[^0-9.]/g, ''));
    if (!title || !image || !Number.isFinite(price)) { skipped++; continue; }
    const compareRaw = Number(String(row.compare_at_price || row['variant compare at price'] || '').replace(/[^0-9.]/g, ''));
    const compareAtPrice = Number.isFinite(compareRaw) && compareRaw > price ? compareRaw : null;
    const currency = (row.currency || row['variant currency'] || 'USD').toUpperCase().slice(0, 3);
    const sourceId = row.id || row.source_id || row['meta catalog id'] || row['catalog id'] || row['variant sku'] || (handle ? `${handle}:${row.option1_value || index + 1}` : String(index + 1));
    const status = (row.status || '').toLowerCase();
    const published = (row.published || '').toLowerCase();
    const inventoryRaw = row['variant inventory qty'] ?? row.inventory_quantity ?? '';
    const policy = (row['variant inventory policy'] || '').toLowerCase();
    const inventoryUnavailable = inventoryRaw !== '' && Number.isFinite(Number(inventoryRaw)) && Number(inventoryRaw) <= 0 && policy !== 'continue';
    const explicitUnavailable = ['false', '0', 'no', 'sold out', 'out of stock'].includes(String(row.available ?? row['available for sale'] ?? '').toLowerCase());
    const available = !explicitUnavailable && !['false', '0', 'no'].includes(published) && !['archived', 'draft', 'inactive', 'deleted'].includes(status) && !inventoryUnavailable;
    products.push({
      id: String(sourceId), handle: handle || String(sourceId), title, price, compareAtPrice, currency,
      available, imageUrl: image, imageLink: image, vendor: cleanText(row.vendor, 120), productType: cleanText(row.product_type || row.product_category || row.type, 120),
      description: cleanText(row.description || row.body_html, 400),
      storeUrl: origin && handle ? new URL(`/products/${encodeURIComponent(handle)}`, origin).href : '',
    });
    if (products.length >= 80) break;
  }
  if (!products.length) throw new PublicFetchError('No rows with a title, price and HTTPS image URL were found in that CSV.', 400);
  return { products, skipped };
}

// Accept a store root, collection URL, products.json URL, or CSV URL and return products.
export async function fetchCatalogFromUrl(raw: string): Promise<{ products: PublicProduct[]; skipped: number; fetchedFrom: string }> {
  const input = await assertPublicHttpsUrl(raw);
  if (input.pathname.toLowerCase().endsWith('.csv')) {
    const fetched = await fetchPublicResource(input.href, { maxBytes: 4_000_000, accept: 'text/csv,text/plain;q=0.9,*/*;q=0.5' });
    const parsed = normalizeCsvCatalog(fetched.bytes.toString('utf8'), new URL(fetched.finalUrl).origin);
    return { ...parsed, fetchedFrom: fetched.finalUrl };
  }
  let target = input;
  if (!input.pathname.toLowerCase().endsWith('.json')) {
    const basePath = input.pathname.replace(/\/$/, '');
    target = new URL(`${basePath}/products.json?limit=24`, input.origin);
  }
  const fetched = await fetchPublicResource(target.href, { maxBytes: 5_000_000, accept: 'application/json,text/csv;q=0.8,text/plain;q=0.6,*/*;q=0.5' });
  if (fetched.contentType.includes('json')) {
    let payload: unknown;
    try { payload = JSON.parse(fetched.bytes.toString('utf8')); } catch { throw new PublicFetchError('The remote catalog returned invalid JSON.', 422); }
    const normalized = normalizeShopifyCatalog(payload, new URL(fetched.finalUrl).origin);
    return { ...normalized, fetchedFrom: fetched.finalUrl };
  }
  if (fetched.contentType.startsWith('text/')) {
    const parsed = normalizeCsvCatalog(fetched.bytes.toString('utf8'), new URL(fetched.finalUrl).origin);
    return { ...parsed, fetchedFrom: fetched.finalUrl };
  }
  throw new PublicFetchError('That URL did not return a JSON or CSV catalog. Try the store root URL or its Shopify CSV export.', 422);
}

// Free, keyless fallback narration for the browser studio's MP4 audio mix. Google Translate's
// public TTS endpoint needs no credentials; we proxy it server-side so the browser has no CORS or
// key exposure. Responses are cached in memory and requests are capped to short voice-over lines.
const speechCache = new Map<string, Buffer>();

export async function synthesizeSpeech(rawText: string, rawLang = 'en'): Promise<Buffer> {
  const text = rawText.replace(/\s+/g, ' ').trim().slice(0, 240);
  if (!text) throw new PublicFetchError('Text is required for narration.', 400);
  const lang = /^[a-z]{2}$/.test(rawLang) ? rawLang : 'en';
  const key = `${lang}:${text}`;
  const cached = speechCache.get(key);
  if (cached) return cached;
  let lastError: unknown;
  for (const host of ['translate.google.com', 'translate.google.co.in']) {
    try {
      const url = `https://${host}/translate_tts?ie=UTF-8&client=tw-ob&tl=${lang}&q=${encodeURIComponent(text)}`;
      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'audio/mpeg,*/*;q=0.5' },
        redirect: 'error', signal: AbortSignal.timeout(15000),
      });
      const type = (response.headers.get('content-type') || '').toLowerCase();
      if (!response.ok || !type.startsWith('audio/')) { lastError = new Error(`TTS HTTP ${response.status}`); continue; }
      const audio = Buffer.from(await response.arrayBuffer());
      if (audio.length < 512 || audio.length > 2_000_000) { lastError = new Error('TTS audio size out of range'); continue; }
      if (speechCache.size >= 200) speechCache.delete(speechCache.keys().next().value as string);
      speechCache.set(key, audio);
      return audio;
    } catch (error) { lastError = error; }
  }
  throw new PublicFetchError(`Narration provider unavailable${lastError instanceof Error ? `: ${lastError.message}` : ''}.`, 502);
}

// Proxy catalog images so browser canvas rendering never gets tainted by missing CORS headers.
export async function fetchRemoteImage(raw: string): Promise<{ bytes: Buffer; contentType: string }> {
  const fetched = await fetchPublicResource(raw, { maxBytes: 6_000_000, accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.5' });
  if (!fetched.contentType.startsWith('image/')) throw new PublicFetchError('The URL did not return an image.', 422);
  return { bytes: fetched.bytes, contentType: fetched.contentType };
}
