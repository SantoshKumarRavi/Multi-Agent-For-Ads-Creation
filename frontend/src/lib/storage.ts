import type { PresetId } from './templates';

export type RenderStatus = 'pending' | 'approved' | 'rejected';

export type RenderRecord = {
  id: string; productId: string; title: string; price: number; compareAtPrice: number | null; currency: string;
  imageUrl: string; imageLink: string; storeUrl: string; vendor: string;
  duration: number; width: number; height: number; mime: string; extension: string; bytes: number; hasAudio: boolean;
  poster: string; blob: Blob; preset: PresetId; presetName: string; createdAt: string; status: RenderStatus;
  publicUrl?: string; hostedAt?: string; cloudError?: string;
};

const DB_NAME = 'catalog-reels-studio';
const STORE = 'renders';
const memory = new Map<string, RenderRecord>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise(resolve => {
    try {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => { const db = request.result; if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' }); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return dbPromise;
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
}

export async function saveRender(record: RenderRecord): Promise<void> {
  memory.set(record.id, record);
  const db = await openDb(); if (!db) return;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(record);
    tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
  }).catch(() => { /* storage full or private mode: memory copy still works */ });
}

export async function listRenders(): Promise<RenderRecord[]> {
  const db = await openDb();
  if (!db) return [...memory.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return await new Promise(resolve => {
    try {
      const tx = db.transaction(STORE, 'readonly'); const request = tx.objectStore(STORE).getAll();
      request.onsuccess = () => { const items = (request.result as RenderRecord[]) || []; resolve(items.sort((a, b) => b.createdAt.localeCompare(a.createdAt))); };
      request.onerror = () => resolve([...memory.values()]);
    } catch { resolve([...memory.values()]); }
  });
}

export async function updateRender(id: string, patch: Partial<RenderRecord>): Promise<RenderRecord | null> {
  const existing = memory.get(id) ?? (await listRenders()).find(item => item.id === id) ?? null;
  if (!existing) return null;
  const next = { ...existing, ...patch };
  memory.set(id, next);
  const db = await openDb(); if (!db) return next;
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(next);
      tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); tx.onabort = () => resolve();
    } catch { resolve(); }
  });
  return next;
}

export async function deleteRender(id: string): Promise<void> {
  memory.delete(id);
  const db = await openDb(); if (!db) return;
  await new Promise<void>(resolve => {
    try { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).delete(id); void txDone(tx).then(resolve).catch(() => resolve()); }
    catch { resolve(); }
  });
}

export async function clearRenders(): Promise<void> {
  memory.clear();
  const db = await openDb(); if (!db) return;
  await new Promise<void>(resolve => {
    try { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).clear(); void txDone(tx).then(resolve).catch(() => resolve()); }
    catch { resolve(); }
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = filename; link.rel = 'noopener';
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
