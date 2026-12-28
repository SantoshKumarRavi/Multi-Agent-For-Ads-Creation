export type Product = {
  id: string; handle: string; title: string; price: number; compareAtPrice: number | null;
  currency: string; available: boolean; imageUrl: string; imageLink: string;
  localImage?: string; vendor?: string; productType?: string; description?: string; storeUrl?: string;
};

export type CatalogSource = 'demo' | 'csv' | 'upload' | 'url' | 'paste';

export type CatalogState = {
  id: string; name: string; source: CatalogSource; sourceLabel: string; sourceUrl?: string;
  importedAt: string; products: Product[]; skipped?: number; note?: string;
};

export type ImportResult = { catalog: CatalogState; warnings: string[] };

// Demo catalog: a real Shopify snapshot of Beardbrand products (fetched 2026-12-27) with images
// bundled locally so the free studio opens instantly without a network request.
export const DEMO_PRODUCTS: Product[] = [
  {
    id: '15302781993330', handle: 'bold-fortune-classic-beard-bundle', title: 'Bold Fortune Classic Beard Bundle',
    price: 119.85, compareAtPrice: 141, currency: 'USD', available: true, vendor: 'Beardbrand', productType: 'Bundles',
    imageUrl: '/catalog/beardbrand/bold-fortune-classic-beard-bundle.jpg',
    imageLink: 'https://cdn.shopify.com/s/files/1/0209/0478/files/BFcombo_fix.jpg?v=1797017624',
    localImage: '/catalog/beardbrand/bold-fortune-classic-beard-bundle.jpg',
    description: 'Everything your beard needs in one bundle at 15% off. Four-step routine: wash, softener, beard oil and balm.',
    storeUrl: 'https://www.beardbrand.com/products/bold-fortune-classic-beard-bundle',
  },
  {
    id: '15302888718706', handle: 'old-money-classic-beard-bundle', title: 'Old Money Classic Beard Bundle',
    price: 109.65, compareAtPrice: 129, currency: 'USD', available: true, vendor: 'Beardbrand', productType: 'Bundles',
    imageUrl: '/catalog/beardbrand/old-money-classic-beard-bundle.jpg',
    imageLink: 'https://cdn.shopify.com/s/files/1/0209/0478/files/OMcombo_fix.jpg?v=1797018166',
    localImage: '/catalog/beardbrand/old-money-classic-beard-bundle.jpg',
    description: 'Classic grooming bundle with Utility Wash, Utility Softener, Beard Oil and Beard Balm.',
    storeUrl: 'https://www.beardbrand.com/products/old-money-classic-beard-bundle',
  },
  {
    id: '15302890226034', handle: 'tree-ranger-classic-beard-bundle', title: 'Tree Ranger Classic Beard Bundle',
    price: 109.65, compareAtPrice: 129, currency: 'USD', available: true, vendor: 'Beardbrand', productType: 'Bundles',
    imageUrl: '/catalog/beardbrand/tree-ranger-classic-beard-bundle.jpg',
    imageLink: 'https://cdn.shopify.com/s/files/1/0209/0478/files/TRcombo_fix.jpg?v=1797018218',
    localImage: '/catalog/beardbrand/tree-ranger-classic-beard-bundle.jpg',
    description: 'The complete four-step beard routine in the fresh Tree Ranger scent.',
    storeUrl: 'https://www.beardbrand.com/products/tree-ranger-classic-beard-bundle',
  },
  {
    id: '15302890946930', handle: 'temple-smoke-classic-beard-bundle', title: 'Temple Smoke Classic Beard Bundle',
    price: 109.65, compareAtPrice: 129, currency: 'USD', available: true, vendor: 'Beardbrand', productType: 'Bundles',
    imageUrl: '/catalog/beardbrand/temple-smoke-classic-beard-bundle.jpg',
    imageLink: 'https://cdn.shopify.com/s/files/1/0209/0478/files/TScombo_fix.jpg?v=1797018262',
    localImage: '/catalog/beardbrand/temple-smoke-classic-beard-bundle.jpg',
    description: 'Four grooming essentials in the smoky Temple Smoke scent, bundled to save 15%.',
    storeUrl: 'https://www.beardbrand.com/products/temple-smoke-classic-beard-bundle',
  },
  {
    id: '15283232276850', handle: 'black-sails-beard-oil', title: 'Black Sails Beard Oil',
    price: 32, compareAtPrice: null, currency: 'USD', available: true, vendor: 'Beardbrand', productType: 'Beard Oil',
    imageUrl: '/catalog/beardbrand/black-sails-beard-oil.jpg',
    imageLink: 'https://cdn.shopify.com/s/files/1/0209/0478/files/BOBS_50ml.jpg?v=1793998120',
    localImage: '/catalog/beardbrand/black-sails-beard-oil.jpg',
    description: 'Briny seaweed, ocean air and ambergris. Daily beard oil that softens, conditions and helps prevent itch.',
    storeUrl: 'https://www.beardbrand.com/products/black-sails-beard-oil',
  },
  {
    id: '15267257811314', handle: 'worn-denim-mens-cologne', title: "Worn Denim Men's Cologne",
    price: 50, compareAtPrice: null, currency: 'USD', available: true, vendor: 'Beardbrand', productType: 'Eau de Parfum',
    imageUrl: '/catalog/beardbrand/worn-denim-mens-cologne.jpg',
    imageLink: 'https://cdn.shopify.com/s/files/1/0209/0478/files/1.-Worn-Denim.jpg?v=1793213161',
    localImage: '/catalog/beardbrand/worn-denim-mens-cologne.jpg',
    description: 'Oregano, black pepper and bergamot over sandalwood and agarwood. A steady, everyday signature.',
    storeUrl: 'https://www.beardbrand.com/products/worn-denim-mens-cologne',
  },
  {
    id: '15133252583794', handle: 'fox-hunt-mens-cologne', title: "Fox Hunt Men's Cologne",
    price: 50, compareAtPrice: null, currency: 'USD', available: true, vendor: 'Beardbrand', productType: 'Eau de Parfum',
    imageUrl: '/catalog/beardbrand/fox-hunt-mens-cologne.jpg',
    imageLink: 'https://cdn.shopify.com/s/files/1/0209/0478/files/fox_hunt.jpg?v=1786993763',
    localImage: '/catalog/beardbrand/fox-hunt-mens-cologne.jpg',
    description: 'Dry grass, oiled leather and musk. An outdoorsman cologne built for autumn.',
    storeUrl: 'https://www.beardbrand.com/products/fox-hunt-mens-cologne',
  },
  {
    id: '15036341584242', handle: 'norse-winter-sea-salt-spray', title: 'Norse Winter Sea Salt Spray',
    price: 22, compareAtPrice: null, currency: 'USD', available: true, vendor: 'Beardbrand', productType: 'Sea Salt Spray',
    imageUrl: '/catalog/beardbrand/norse-winter-sea-salt-spray.jpg',
    imageLink: 'https://cdn.shopify.com/s/files/1/0209/0478/files/SSNW.jpg?v=1782739004',
    localImage: '/catalog/beardbrand/norse-winter-sea-salt-spray.jpg',
    description: 'Dead Sea salt and kaolin add waves, volume and texture with a touch of hold.',
    storeUrl: 'https://www.beardbrand.com/products/norse-winter-sea-salt-spray',
  },
];

export function demoCatalog(): CatalogState {
  return {
    id: 'demo-beardbrand', name: 'Beardbrand · live demo snapshot', source: 'demo',
    sourceLabel: 'Real Shopify catalog · snapshot 2026-12-27', importedAt: new Date().toISOString(),
    products: DEMO_PRODUCTS.map(product => ({ ...product })),
    note: '8 real Beardbrand products from beardbrand.com. Images are bundled for instant, CORS-safe browser rendering.',
  };
}

export function proxiedImage(url: string): string {
  if (!url || url.startsWith('/') || url.startsWith('data:') || url.startsWith('blob:')) return url;
  return `/api/public/image?url=${encodeURIComponent(url)}`;
}

export function formatMoney(value: number, currency = 'USD', options: { cents?: boolean } = {}): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency', currency, minimumFractionDigits: options.cents === false ? 0 : 2,
      maximumFractionDigits: options.cents === false ? 0 : 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

export function discountPercent(product: Pick<Product, 'price' | 'compareAtPrice'>): number | null {
  if (!product.compareAtPrice || product.compareAtPrice <= product.price) return null;
  return Math.round(((product.compareAtPrice - product.price) / product.compareAtPrice) * 100);
}

export function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'catalog';
}

function toNumber(raw: unknown): number {
  return Number(String(raw ?? '').replace(/[^0-9.-]/g, ''));
}

function clean(raw: unknown, max = 400): string {
  return String(raw ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

// Small RFC-4180 CSV parser that tolerates embedded commas, quotes, CRLF and BOM.
export function parseCsvRows(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = []; let field = ''; let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"') { quoted = true; continue; }
    if (char === ',') { row.push(field); field = ''; continue; }
    if (char === '\r') continue;
    if (char === '\n') {
      row.push(field); field = '';
      if (row.some(cell => cell.trim() !== '')) rows.push(row);
      row = [];
      continue;
    }
    field += char;
  }
  if (quoted) throw new Error('The CSV has an unclosed quote.');
  row.push(field);
  if (row.some(cell => cell.trim() !== '')) rows.push(row);
  return rows;
}

function normalizeImage(raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  if (value.startsWith('//')) return `https:${value}`;
  if (value.startsWith('/')) return value;
  if (value.startsWith('https://')) return value;
  return '';
}

export function parseCatalogCsv(text: string, options: { name?: string; source?: CatalogSource; sourceLabel?: string } = {}): ImportResult {
  if (!text.trim()) throw new Error('Paste or upload a CSV with at least one product.');
  if (text.length > 2_000_000) throw new Error('Keep CSV files under 2 MB (up to 100 products).');
  const matrix = parseCsvRows(text);
  if (matrix.length < 2) throw new Error('Add a header row and at least one product row.');
  const headers = matrix[0].map(cell => cell.trim().toLowerCase());
  const records = matrix.slice(1).map(cells => {
    const record: Record<string, string> = {};
    headers.forEach((header, index) => { record[header] = (cells[index] ?? '').trim(); });
    return record;
  });
  // Accept the common header variants merchants use ("Image URL", "image_url", Shopify's "Image Src", …).
  const pick = (row: Record<string, string>, keys: string[]) => { for (const key of keys) { const value = row[key]; if (value) return value; } return ''; };
  const TITLE_KEYS = ['title', 'name', 'product_name', 'product name', 'product title'];
  const IMAGE_KEYS = ['image_url', 'image url', 'image_link', 'image link', 'image src', 'image', 'product image url', 'variant image'];
  const PRICE_KEYS = ['price', 'variant price', 'unit_price', 'unit price', 'sale price'];
  const COMPARE_KEYS = ['compare_at_price', 'compare at price', 'compare-at price', 'compare-at-price', 'compare price', 'variant compare at price', 'original price'];
  const titles = new Map<string, string>(); const images = new Map<string, string>();
  for (const row of records) {
    const handle = row.handle || '';
    if (handle) {
      const title = pick(row, TITLE_KEYS);
      if (title) titles.set(handle, title);
      const image = pick(row, IMAGE_KEYS);
      if (image) images.set(handle, image);
    }
  }
  const products: Product[] = []; const warnings: string[] = []; const seen = new Set<string>();
  for (const [index, row] of records.entries()) {
    const handle = row.handle || '';
    const title = clean(pick(row, TITLE_KEYS) || titles.get(handle), 200);
    const priceRaw = pick(row, PRICE_KEYS);
    const imageRaw = pick(row, IMAGE_KEYS) || images.get(handle) || '';
    if (!title && !priceRaw) continue;
    if (!title) { warnings.push(`Row ${index + 2}: missing product title — skipped.`); continue; }
    if (!priceRaw) { warnings.push(`Row ${index + 2}: missing price for "${title}" — skipped.`); continue; }
    const price = toNumber(priceRaw);
    if (!Number.isFinite(price) || price < 0) { warnings.push(`Row ${index + 2}: invalid price for "${title}" — skipped.`); continue; }
    const image = normalizeImage(imageRaw);
    if (!image) { warnings.push(`Row ${index + 2}: "${title}" needs an HTTPS image URL — skipped.`); continue; }
    const compareRaw = toNumber(pick(row, COMPARE_KEYS));
    const compareAtPrice = Number.isFinite(compareRaw) && compareRaw > price ? compareRaw : null;
    const currency = (row.currency || row['variant currency'] || 'USD').toUpperCase().slice(0, 3) || 'USD';
    let sourceId = row.id || row.source_id || row['meta catalog id'] || row['catalog id'] || row['variant sku'] || (handle ? `${handle}:${row.option1_value || index + 1}` : String(index + 1));
    if (seen.has(sourceId)) sourceId = `${sourceId}-${index + 2}`;
    seen.add(sourceId);
    const status = (row.status || '').toLowerCase();
    const published = (row.published || '').toLowerCase();
    const inventoryRaw = row['variant inventory qty'] ?? row.inventory_quantity ?? '';
    const policy = (row['variant inventory policy'] || '').toLowerCase();
    const inventoryUnavailable = inventoryRaw !== '' && Number.isFinite(Number(inventoryRaw)) && Number(inventoryRaw) <= 0 && policy !== 'continue';
    const explicitUnavailable = ['false', '0', 'no', 'sold out', 'out of stock'].includes(String(row.available ?? row['available for sale'] ?? '').toLowerCase());
    const available = !explicitUnavailable && !['false', '0', 'no'].includes(published) && !['archived', 'draft', 'inactive', 'deleted'].includes(status) && !inventoryUnavailable;
    const localImage = normalizeImage(row.local_image || '');
    products.push({
      id: sourceId, handle: handle || slugify(title || sourceId), title, price, compareAtPrice, currency, available,
      imageUrl: localImage || image, imageLink: image, localImage: localImage || undefined,
      vendor: clean(row.vendor, 120), productType: clean(row.product_type || row.type || row.product_category, 120),
      description: clean(row.description || row.body_html, 400), storeUrl: row.store_url || row.url || '',
    });
    if (products.length >= 100) { warnings.push('Only the first 100 products were imported.'); break; }
  }
  if (!products.length) throw new Error(warnings[0] || 'No renderable rows were found. Include title, price and an HTTPS image_url column.');
  return {
    catalog: {
      id: `csv-${Date.now()}`, name: options.name || 'Imported catalog', source: options.source || 'csv',
      sourceLabel: options.sourceLabel || `${products.length} products · CSV import`, importedAt: new Date().toISOString(),
      products, skipped: warnings.length,
      note: 'Rows are normalized locally. Product images from external stores are loaded through the CORS-safe image proxy when rendered.',
    },
    warnings,
  };
}

type PublicProduct = {
  id?: string; handle?: string; title?: string; price?: number | string; compareAtPrice?: number | string | null;
  currency?: string; available?: boolean; imageUrl?: string; imageLink?: string; localImage?: string;
  vendor?: string; productType?: string; description?: string; storeUrl?: string; source_id?: string;
};

function fromPublicProduct(product: PublicProduct, index: number): Product | null {
  const title = clean(product.title, 200); const price = toNumber(product.price); const image = normalizeImage(String(product.imageUrl || product.imageLink || ''));
  if (!title || !Number.isFinite(price) || !image) return null;
  const compareRaw = product.compareAtPrice == null ? NaN : toNumber(product.compareAtPrice);
  const id = String(product.id || product.source_id || product.handle || `imported-${index + 1}`);
  return {
    id, handle: product.handle || slugify(title), title, price, currency: (product.currency || 'USD').toUpperCase(),
    compareAtPrice: Number.isFinite(compareRaw) && compareRaw > price ? compareRaw : null,
    available: product.available !== false, imageUrl: image, imageLink: product.imageLink || image,
    vendor: product.vendor || '', productType: product.productType || '', description: product.description || '',
    storeUrl: product.storeUrl || '',
  };
}

function normalizeShopifyPayload(payload: unknown): Product[] {
  const rawProducts = (payload as { products?: any[] })?.products;
  if (!Array.isArray(rawProducts)) return [];
  const products: Product[] = [];
  for (const item of rawProducts.slice(0, 48)) {
    const variants = Array.isArray(item?.variants) ? item.variants : [];
    const variant = variants.find((candidate: any) => candidate?.available) ?? variants[0];
    const image = normalizeImage(item?.images?.find((entry: any) => entry?.src)?.src ?? '');
    if (!variant || !image) continue;
    const mapped = fromPublicProduct({ ...item, handle: item.handle, imageUrl: image, imageLink: image, price: variant.price,
      compareAtPrice: variant.compare_at_price, available: Boolean(variant.available) }, products.length);
    if (mapped) products.push(mapped);
  }
  return products;
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Remote catalog returned HTTP ${response.status}.`);
  return response.json();
}

export async function importCatalogFromUrl(rawUrl: string): Promise<ImportResult> {
  let input = rawUrl.trim();
  if (!input) throw new Error('Enter your store URL or a products.json / CSV URL.');
  if (!/^https?:\/\//i.test(input)) input = `https://${input}`;
  let url: URL;
  try { url = new URL(input); } catch { throw new Error('Enter a valid store URL, such as https://your-store.com.'); }
  if (url.protocol !== 'https:') throw new Error('Use an HTTPS store URL.');
  const name = url.hostname.replace(/^www\./, '');
  if (url.pathname.toLowerCase().endsWith('.csv')) {
    // Fetching CSV directly requires CORS; let the backend proxy when available, otherwise guide upload.
    const response = await fetch(`/api/public/catalog/import-url`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: url.href }) }).catch(() => null);
    if (!response?.ok) {
      const message = response ? (await response.json().catch(() => null))?.error : null;
      throw new Error(message || 'CSV URLs are often blocked by store CORS rules. Download the CSV and use the Upload CSV tab.');
    }
    const data = await response.json() as { products: PublicProduct[] };
    const products = data.products.map(fromPublicProduct).filter(Boolean) as Product[];
    if (!products.length) throw new Error('No renderable products were found at that URL.');
    return { catalog: { id: `url-${Date.now()}`, name: `${name} catalog`, source: 'url', sourceLabel: `Live import · ${url.hostname}`, sourceUrl: url.href, importedAt: new Date().toISOString(), products, note: 'Fetched from your public catalog. Images are proxied for CORS-safe rendering.' }, warnings: [] };
  }
  let backendError = '';
  try {
    const response = await fetch('/api/public/catalog/import-url', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: url.href }) });
    const contentType = response.headers.get('content-type') || '';
    if (response.status === 404 || response.status === 405 || !contentType.includes('json')) {
      backendError = 'backend-unavailable';
    } else {
      const data = await response.json() as { products?: PublicProduct[]; skipped?: number; fetchedFrom?: string; error?: string };
      if (!response.ok) throw new Error(data.error || `Import failed (${response.status}).`);
      const products = (data.products || []).map(fromPublicProduct).filter(Boolean) as Product[];
      if (!products.length) throw new Error('No renderable products were found at that URL.');
      return { catalog: { id: `url-${Date.now()}`, name: `${name} catalog`, source: 'url', sourceLabel: `Live import · ${url.hostname}`, sourceUrl: data.fetchedFrom || url.href, importedAt: new Date().toISOString(), products, skipped: data.skipped, note: 'Fetched live from your public catalog. Images are proxied for CORS-safe rendering.' }, warnings: [] };
    }
  } catch (error) {
    if (error instanceof Error && !/Failed to fetch|NetworkError|Load failed/i.test(error.message)) throw error;
    backendError = 'backend-unavailable';
  }
  if (backendError) {
    // Fallback: try the store's public products.json directly if it allows cross-origin reads.
    const target = url.pathname.toLowerCase().endsWith('.json') ? url.href : `${url.origin}/products.json?limit=24`;
    try {
      const payload = await fetchJson(target);
      const products = normalizeShopifyPayload(payload);
      if (!products.length) throw new Error('No renderable products found.');
      return { catalog: { id: `url-${Date.now()}`, name: `${name} catalog`, source: 'url', sourceLabel: `Live import · ${url.hostname}`, sourceUrl: target, importedAt: new Date().toISOString(), products, note: 'Fetched directly from your public catalog. Images are proxied for CORS-safe rendering.' }, warnings: [] };
    } catch {
      throw new Error('This store blocks browser-only catalog reads. Paste its products.json URL, share the catalog CSV, or upload the CSV export instead.');
    }
  }
  throw new Error('Could not import that URL.');
}

// Used by the lead form to attach a concise, auditable CSV snapshot without sending huge payloads.
export function catalogToCsv(products: Product[]): string {
  const header = ['id', 'handle', 'title', 'price', 'compare_at_price', 'currency', 'available', 'image_url', 'product_type', 'vendor'];
  const cell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  return [header.join(','), ...products.slice(0, 100).map(product => [
    product.id, product.handle, product.title, product.price, product.compareAtPrice ?? '', product.currency,
    product.available, product.imageLink || product.imageUrl, product.productType ?? '', product.vendor ?? '',
  ].map(cell).join(','))].join('\r\n');
}

export const RENDER_CONCURRENCY = 3;
export const MAX_BATCH_SKUS = 12;

export type CatalogAudit = {
  skuCount: number; availableCount: number; unavailableCount: number; discountedCount: number;
  avgDiscount: number | null; longTitleCount: number; missingImageLinkCount: number;
  imageHosts: number; selectedCount: number; renderableSelected: number; batchCount: number;
  estimatedRenderSeconds: number; findings: { tone: 'good' | 'warn' | 'neutral'; title: string; detail: string }[];
};

export function buildCatalogAudit(catalog: CatalogState, selectedIds: string[], durationSeconds: number): CatalogAudit {
  const products = catalog.products;
  const available = products.filter(product => product.available);
  const discounted = products.filter(product => discountPercent(product) !== null);
  const avgDiscount = discounted.length ? Math.round(discounted.reduce((sum, product) => sum + (discountPercent(product) ?? 0), 0) / discounted.length) : null;
  const longTitleCount = products.filter(product => product.title.length > 52).length;
  const missingImageLinkCount = products.filter(product => !/^https:\/\//i.test(product.imageLink || product.imageUrl)).length;
  const imageHosts = new Set(products.map(product => { try { return new URL(product.imageLink || product.imageUrl, 'https://local').hostname; } catch { return 'local'; } })).size;
  const selected = products.filter(product => selectedIds.includes(product.id) && product.available);
  const batchCount = Math.max(1, Math.ceil(selected.length / RENDER_CONCURRENCY));
  const estimatedRenderSeconds = selected.length ? Math.ceil(batchCount * durationSeconds + 2) : 0;
  const findings: CatalogAudit['findings'] = [];
  if (available.length >= 3) findings.push({ tone: 'good', title: `${available.length} available SKUs are ready for a video batch`, detail: 'Each SKU gets its own template-bound reel, price and offer badge with no manual editing.' });
  else findings.push({ tone: 'warn', title: available.length ? `Only ${available.length} available SKU${available.length === 1 ? '' : 's'}` : 'No available SKUs found', detail: 'Add in-stock products with HTTPS images so every feed row has a working video creative.' });
  if (discounted.length) findings.push({ tone: 'good', title: `${discounted.length} SKU${discounted.length === 1 ? '' : 's'} carry a multi-price or compare-at discount`, detail: `Average saving is ${avgDiscount}%. Lead with the savings badge on these SKUs — offers are the strongest hook in catalog video.` });
  else findings.push({ tone: 'warn', title: 'No compare-at discounts found in this catalog', detail: 'Discount badges convert attention into clicks. Import a compare_at_price column or feature bundles to give the template an offer to animate.' });
  if (longTitleCount) findings.push({ tone: 'warn', title: `${longTitleCount} title${longTitleCount === 1 ? ' is' : 's are'} longer than 52 characters`, detail: 'The renderer auto-fits text, but shorter titles read faster on mobile. Test a shorter product name for those SKUs.' });
  if (missingImageLinkCount) findings.push({ tone: 'warn', title: `${missingImageLinkCount} SKU${missingImageLinkCount === 1 ? '' : 's'} lack an HTTPS image_link`, detail: 'Meta needs a public HTTPS image_link alongside video[0].url. Replace local or HTTP image paths before uploading the feed.' });
  if (products.length > available.length) findings.push({ tone: 'neutral', title: `${products.length - available.length} unavailable SKU${products.length - available.length === 1 ? '' : 's'} will be excluded`, detail: 'The studio and exported feed skip sold-out items so spend never lands on a dead product page.' });
  findings.push({ tone: 'good', title: `Estimated render time for ${selected.length} selected SKU${selected.length === 1 ? '' : 's'}: ~${estimatedRenderSeconds}s`, detail: `${batchCount} browser batch${batchCount === 1 ? '' : 'es'} with up to ${RENDER_CONCURRENCY} reels encoded in parallel per batch, ${durationSeconds}s each, output 1080p MP4 with a synthesized sound bed.` });
  return {
    skuCount: products.length, availableCount: available.length, unavailableCount: products.length - available.length,
    discountedCount: discounted.length, avgDiscount, longTitleCount, missingImageLinkCount, imageHosts,
    selectedCount: selected.length, renderableSelected: selected.length, batchCount, estimatedRenderSeconds, findings,
  };
}
