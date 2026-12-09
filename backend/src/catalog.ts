import { randomUUID } from 'node:crypto';
import { parse } from 'csv-parse/sync';
import { HttpException } from '@nestjs/common';
import { z } from 'zod';
import { digest } from './auth.js';
import type { Database } from './database.js';

const productSchema = z.object({ source_id: z.string().min(1).max(300), title: z.string().min(1).max(200),
  price: z.coerce.number().finite().min(0).max(999999999), currency: z.string().regex(/^[A-Z]{3}$/),
  image_url: z.string().url().refine(v => v.startsWith('https://'), 'Image must use HTTPS'),
  tags: z.array(z.string()).default([]), compare_at_price: z.coerce.number().nonnegative().nullable().default(null),
  created_at: z.string().nullable().default(null), description: z.string().max(4000).default('') });
export type ProductFacts = z.infer<typeof productSchema>;
export const stores = { default: 'https://mock.shop/api' };
// Catalog service instantiated by main.ts; both import routes normalize into the same persisted product model.
export class Catalog {
  constructor(private db: Database) {}
  async addProduct(tenant: string, name: string, product: {
    title: string; price: number; currency: string; image_url: string; description: string;
  }, catalogId?: string) {
    const previous = catalogId ? await this.db.query(`SELECT p.facts FROM products p JOIN catalogs c ON c.id=p.catalog_id
      WHERE c.id=$1 AND c.tenant_id=$2 AND p.tenant_id=$2 ORDER BY p.id`, [catalogId,tenant]) : [];
    if (catalogId && !previous.length) throw new HttpException('Catalog not found',404);
    const newProduct = { ...product, source_id: `manual:${digest(JSON.stringify(product))}` };
    return this.save(tenant,name,'manual',[...previous.map(row => row.facts),newProduct]);
  }
  // Shared import sink: validate/normalize rows, remove duplicate source IDs, fingerprint, and persist idempotently.
  async save(tenant: string, name: string, source: string, input: unknown[]) {
    const products = input.map(p => productSchema.parse(p));
    const unique = [...new Map(products.map(p => [p.source_id, p])).values()];
    if (!unique.length || unique.length > 100) throw new HttpException('Import 1–100 products', 400);
    const fingerprint = digest(JSON.stringify(unique));
    return this.db.transaction(async tx => {
      const id = randomUUID();
      const [created] = await tx.query(`INSERT INTO catalogs(id,tenant_id,name,source,fingerprint) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(tenant_id,fingerprint) DO NOTHING RETURNING id`, [id, tenant, name, source, fingerprint]);
      if (!created) return (await tx.query('SELECT * FROM catalogs WHERE tenant_id=$1 AND fingerprint=$2', [tenant, fingerprint]))[0];
      for (const p of unique) await tx.query(`INSERT INTO products(id,tenant_id,catalog_id,source_id,title,price,currency,image_url,facts)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [randomUUID(), tenant, id, p.source_id, p.title, p.price, p.currency, p.image_url, JSON.stringify(p)]);
      return (await tx.query('SELECT * FROM catalogs WHERE id=$1', [id]))[0];
    });
  }
  // Convert supported CSV headers into the canonical product format used by the mock.shop importer.
  async csv(tenant: string, text: string, name: string) {
    let rows: Record<string,string>[];
    try { rows = parse(text, { columns: true, skip_empty_lines: true, trim: true, bom: true, max_record_size: 100000 }); }
    catch { throw new HttpException('Invalid CSV. Use title,price,image_url,currency,tags columns.', 400); }
    if (rows.length < 1 || rows.length > 100) throw new HttpException('Import a CSV with 1–100 product rows', 400);
    const products = rows.map((r, i) => {
      if (!r.price) throw new HttpException(`Product row ${i + 1}: Price is required`, 400);
      const row = productSchema.safeParse({
        source_id: r.id || r.source_id || String(i + 1), title: r.title, price: r.price,
        currency: r.currency?.toUpperCase() || 'USD', image_url: r.image_url || r.image,
        tags: (r.tags || '').split('|').filter(Boolean), compare_at_price: r.compare_at_price || null,
        created_at: r.created_at || null, description: r.description || '',
      });
      if (!row.success) {
        const details = row.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join(', ');
        throw new HttpException(`Product row ${i + 1}: ${details}`, 400);
      }
      return row.data;
    });
    return this.save(tenant, name, 'csv', products);
  }
  // Fetch at most 100 products using the allowlisted mock.shop endpoint and its cursor pagination.
  async mock(tenant: string, store: keyof typeof stores) {
    if (!(store in stores)) throw new HttpException('Unknown demo store', 400);
    const all: unknown[] = []; let cursor: string | null = null;
    while (all.length < 100) {
      const query = `query Catalog($cursor: String) { products(first: 25, after: $cursor) { edges { node {
        id title description tags createdAt featuredImage { url } variants(first: 1) { edges { node {
        price { amount currencyCode } compareAtPrice { amount } } } } } } pageInfo { hasNextPage endCursor } } }`;
      const response = await fetch(stores[store], { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables: { cursor } }), signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new HttpException('mock.shop returned HTTP ' + response.status, 502);
      const body: any = await response.json();
      if (body.errors || !body.data?.products) throw new HttpException('mock.shop schema error. Use CSV or inspect the current endpoint schema.', 502);
      for (const { node: n } of body.data.products.edges) {
        const v = n.variants.edges[0]?.node;
        if (!n.featuredImage?.url || !v) continue;
        all.push({ source_id: n.id, title: n.title, price: v.price.amount, currency: v.price.currencyCode,
          image_url: n.featuredImage.url, tags: n.tags, compare_at_price: v.compareAtPrice?.amount ?? null,
          created_at: n.createdAt, description: n.description?.slice(0,4000) || '' });
      }
      const page = body.data.products.pageInfo;
      if (!page.hasNextPage || !page.endCursor || page.endCursor === cursor) break;
      cursor = page.endCursor;
    }
    return this.save(tenant, 'mock.shop catalog', 'mock.shop:' + store, all.slice(0,100));
  }
}
