import { formatMoney } from './catalog';
import type { RenderRecord } from './storage';

// Builds a Meta catalog feed CSV (Commerce Manager accepts video[0].url on the catalog item).
// Only approved renders that have a public HTTPS video URL and an HTTPS image_link are exported.
export function buildMetaFeedCsv(records: RenderRecord[], brand = 'Catalog Brand'): { csv: string; included: RenderRecord[]; skipped: RenderRecord[]; missingImages: string[] } {
  const columns = ['id', 'title', 'description', 'availability', 'condition', 'price', 'link', 'image_link', 'brand', 'video[0].url'];
  const included: RenderRecord[] = []; const skipped: RenderRecord[] = []; const missingImages: string[] = [];
  const cell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
  const seen = new Set<string>();
  for (const record of records) {
    // Records are ordered newest-first: only the latest render of each SKU can enter the feed.
    const key = record.productId || record.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const approved = record.status === 'approved';
    const publicVideo = /^https:\/\//i.test(record.publicUrl || '');
    const httpsImage = /^https:\/\//i.test(record.imageLink || '');
    if (approved && publicVideo && httpsImage) included.push(record);
    else {
      skipped.push(record);
      if (approved && publicVideo && !httpsImage) missingImages.push(record.title);
    }
  }
  const rows = included.map(record => [
    record.productId || record.id, record.title,
    `${record.title} — short shoppable video creative. ${record.presetName} template, ${record.duration}s.`,
    'in stock', 'new', `${record.price.toFixed(2)} ${record.currency}`, record.storeUrl || '', record.imageLink,
    record.vendor || brand, record.publicUrl,
  ].map(cell).join(','));
  const csv = '\uFEFF' + [columns.join(','), ...rows].join('\r\n');
  return { csv, included, skipped, missingImages: [...new Set(missingImages)] };
}

export function downloadText(text: string, filename: string, mime = 'text/csv;charset=utf-8'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = filename; link.rel = 'noopener';
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function humanBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDurationLabel(seconds: number): string {
  return `${seconds.toFixed(1)}s`;
}

export function productFileName(title: string, preset: string, extension: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'product';
  return `${slug}-${preset}.${extension}`;
}

export function priceLabel(price: number, currency: string): string {
  return formatMoney(price, currency, { cents: !Number.isInteger(price) });
}
