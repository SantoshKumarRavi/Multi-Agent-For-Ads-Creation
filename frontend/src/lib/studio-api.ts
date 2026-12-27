import type { RenderRecord } from './storage';
import type { CatalogAudit } from './catalog';

const META_KEY = 'catalog-reels:meta';
const LEAD_QUEUE_KEY = 'catalog-reels:lead-queue';

function safeStorageGet(key: string): string | null {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function safeStorageSet(key: string, value: string): void {
  try { window.localStorage.setItem(key, value); } catch { /* private mode */ }
}

export async function uploadPublicRender(record: RenderRecord): Promise<{ id: string; url: string; bytes: number; filename: string; mime: string }> {
  const filename = `${record.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'catalog-video'}-${record.preset}.${record.extension}`;
  const meta = JSON.stringify({ productId: record.productId, title: record.title, price: record.price, currency: record.currency, preset: record.preset, duration: record.duration, width: record.width, height: record.height, source: 'instant-studio' });
  const encodedMeta = btoa(String.fromCharCode(...new TextEncoder().encode(meta)));
  let response: Response;
  try {
    response = await fetch('/api/public/renders', {
      method: 'POST',
      headers: { 'Content-Type': record.mime || (record.extension === 'mp4' ? 'video/mp4' : 'video/webm'), 'X-Render-Filename': filename, 'X-Render-Meta': encodedMeta },
      body: record.blob,
    });
  } catch {
    throw new Error('Could not reach the video host. Check your connection or download the MP4 and host it on your own CDN.');
  }
  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('json') ? await response.json().catch(() => null) as { url?: string; id?: string; bytes?: number; filename?: string; mime?: string; error?: string } | null : null;
  if (!response.ok || !payload?.url || !payload?.id) {
    if (response.status === 404 || response.status === 405 || !contentType.includes('json')) throw new Error('Public video hosting is unavailable right now. Download the MP4 — it plays natively on Meta, TikTok and Reels.');
    throw new Error(payload?.error || `Upload failed (${response.status}). You can still download the MP4.`);
  }
  return { id: payload.id, url: payload.url, bytes: payload.bytes ?? record.bytes, filename: payload.filename ?? filename, mime: payload.mime ?? record.mime };
}

export type LeadPayload = {
  name: string; email: string; storeUrl: string; goal: string; message: string; source: string; skuCount: number;
  catalogCsv?: string; audit: CatalogAudit | Record<string, unknown>; studio?: Record<string, unknown>;
};

export type LeadResult = { ok: true; reference: string; id?: string; queued?: boolean };

export async function submitLead(payload: LeadPayload): Promise<LeadResult> {
  try {
    const response = await fetch('/api/leads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const contentType = response.headers.get('content-type') || '';
    if (response.ok && contentType.includes('json')) {
      const data = await response.json() as { ok?: boolean; reference?: string; id?: string };
      if (data.ok && data.reference) return { ok: true, reference: data.reference, id: data.id };
    }
    if (response.status === 400) {
      const data = contentType.includes('json') ? await response.json().catch(() => null) as { error?: string } | null : null;
      throw new Error(data?.error || 'Please check the form fields and try again.');
    }
  } catch (error) {
    if (error instanceof Error && !/Failed to fetch|NetworkError|Load failed|fetch/i.test(error.message)) throw error;
  }
  // Backend asleep/unreachable: queue the lead locally with a real audit report so nothing is lost.
  const queueRaw = safeStorageGet(LEAD_QUEUE_KEY);
  let queue: unknown[] = [];
  try { queue = queueRaw ? JSON.parse(queueRaw) as unknown[] : []; } catch { queue = []; }
  const reference = `LOCAL-${Date.now().toString(36).toUpperCase().slice(-6)}`;
  queue.push({ ...payload, reference, queuedAt: new Date().toISOString() });
  safeStorageSet(LEAD_QUEUE_KEY, JSON.stringify(queue.slice(-10)));
  return { ok: true, reference, queued: true };
}

export type StudioMeta = { firstName?: string; email?: string; auditRequested?: boolean; published?: number };

export function loadStudioMeta(): StudioMeta {
  try { return JSON.parse(safeStorageGet(META_KEY) || '{}') as StudioMeta; } catch { return {}; }
}
export function saveStudioMeta(meta: StudioMeta): void { safeStorageSet(META_KEY, JSON.stringify(meta)); }

export function pendingLeadCount(): number {
  try { return (JSON.parse(safeStorageGet(LEAD_QUEUE_KEY) || '[]') as unknown[]).length; } catch { return 0; }
}
