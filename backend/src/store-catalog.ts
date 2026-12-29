import { HttpException } from '@nestjs/common';
import { z } from 'zod';

const pageSize = 25;
const maxPages = 4;
const publicImage = z.string().url().startsWith('https://');
const currency = z.string().regex(/^[A-Z]{3}$/);
const price = z.string().regex(/^\d+(\.\d+)?$/);
const shopifyPage = z.object({
  data: z.object({
    shop: z.object({ currencyCode: currency }),
    products: z.object({
      nodes: z.array(z.object({
        id: z.string(), title: z.string(), description: z.string(), tags: z.array(z.string()),
        createdAt: z.string(), featuredImage: z.object({ url: z.string() }).nullable(),
        variants: z.object({ nodes: z.array(z.object({ price: z.string(), compareAtPrice: z.string().nullable() })) }),
      })),
      pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
    }),
  }),
  errors: z.array(z.unknown()).optional(),
});
const wooPage = z.array(z.object({
  id: z.number().int().positive(), name: z.string(), description: z.string(),
  images: z.array(z.object({ src: z.string() })),
  tags: z.array(z.object({ name: z.string() })),
  prices: z.object({
    price: z.string(), regular_price: z.string(), currency_code: currency,
    currency_minor_unit: z.number().int().min(0).max(6),
  }),
}));

async function catalogRequest(provider: string, url: URL, options: RequestInit, signal: AbortSignal) {
  try {
    const response = await fetch(url, { ...options, redirect: 'error', signal });
    if (response.status === 401 || response.status === 403) {
      throw new HttpException(`${provider} refused catalog access. Check the store and its access settings.`, 422);
    }
    if (!response.ok) throw new HttpException(`${provider} catalog returned HTTP ${response.status}.`, 502);
    return { body: await response.json() as unknown, headers: response.headers };
  } catch (error) {
    if (error instanceof HttpException) throw error;
    throw new HttpException(`${provider} catalog could not be read. Check the store URL and try again.`, 502);
  }
}

export async function readShopifyCatalog(shop: string, token: string) {
  const hostname = shop.toLowerCase().trim();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(hostname)) {
    throw new HttpException('Enter the Shopify store hostname ending in .myshopify.com.', 400);
  }
  const url = new URL(`https://${hostname}/admin/api/2026-07/graphql.json`);
  const query = `query Catalog($cursor: String) {
    shop { currencyCode }
    products(first: ${pageSize}, after: $cursor, sortKey: ID, query: "status:active") {
      nodes { id title description tags createdAt featuredImage { url }
        variants(first: 1) { nodes { price compareAtPrice } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }`;
  const rows = [];
  let cursor: string | null = null;
  const signal = AbortSignal.timeout(25_000);
  for (let page = 0; page < maxPages; page++) {
    const { body } = await catalogRequest('Shopify', url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({ query, variables: { cursor } }),
    }, signal);
    const response = shopifyPage.safeParse(body);
    if (!response.success || response.data.errors?.length) {
      throw new HttpException('Shopify returned an invalid catalog response. Check the token and read_products scope.', 502);
    }
    const { shop: store, products } = response.data.data;
    for (const product of products.nodes) {
      const variant = product.variants.nodes[0];
      if (!variant || !price.safeParse(variant.price).success || !publicImage.safeParse(product.featuredImage?.url).success) continue;
      rows.push({
        source_id: `shopify:${hostname}:${product.id}`, title: product.title.slice(0, 200), price: variant.price,
        currency: store.currencyCode, image_url: product.featuredImage!.url, tags: product.tags,
        compare_at_price: price.safeParse(variant.compareAtPrice).success ? variant.compareAtPrice : null,
        created_at: product.createdAt, description: product.description.slice(0, 4000),
      });
    }
    if (!products.pageInfo.hasNextPage) break;
    const next = products.pageInfo.endCursor;
    if (!next || next === cursor) throw new HttpException('Shopify returned invalid pagination.', 502);
    cursor = next;
  }
  return { source: `shopify:${hostname}`, rows: rows.slice(0, 100) };
}

// Shopify's public mock.shop demo storefront: no API key, real GraphQL products with tags and
// prices. Normalized into the same product rows as the authenticated Shopify CSV importer.
const mockShopPage = z.object({
  data: z.object({
    products: z.object({
      nodes: z.array(z.object({
        id: z.string(), title: z.string(), handle: z.string().optional(), description: z.string().nullable().optional(),
        vendor: z.string().optional(), productType: z.string().nullable().optional(), tags: z.array(z.string()).default([]),
        createdAt: z.string().nullable().optional(), featuredImage: z.object({ url: z.string() }).nullable().optional(),
        variants: z.object({ nodes: z.array(z.object({
          price: z.object({ amount: z.string(), currencyCode: currency }),
          compareAtPrice: z.object({ amount: z.string(), currencyCode: currency }).nullable().optional(),
          availableForSale: z.boolean().optional(),
        })) }),
      })),
    }),
  }),
  errors: z.array(z.unknown()).optional(),
});

export async function readMockShopCatalog(search = '') {
  const query = `query MockShop($q: String) {
    products(first: 24, query: $q) {
      nodes { id title handle description vendor productType tags createdAt featuredImage { url }
        variants(first: 1) { nodes { price { amount currencyCode } compareAtPrice { amount currencyCode } availableForSale } } }
    }
  }`;
  const response = await fetch('https://mock.shop/api', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { q: search.trim() || null } }),
    signal: AbortSignal.timeout(20_000), redirect: 'error',
  });
  if (!response.ok) throw new HttpException(`mock.shop returned HTTP ${response.status}.`, 502);
  const parsed = mockShopPage.safeParse(await response.json().catch(() => null));
  if (!parsed.success || parsed.data.errors?.length) throw new HttpException('mock.shop returned an unexpected catalog response.', 502);
  const rows = [];
  for (const product of parsed.data.data.products.nodes) {
    const variant = product.variants.nodes[0];
    const image = product.featuredImage?.url;
    const amount = variant?.price.amount;
    if (!variant || !image || !publicImage.safeParse(image).success || !amount || !price.safeParse(amount).success) continue;
    const compareRaw = variant.compareAtPrice?.amount;
    const current = Number(amount);
    const compare = compareRaw && price.safeParse(compareRaw).success && Number(compareRaw) > current ? Number(compareRaw) : null;
    rows.push({
      source_id: `mock.shop:${product.id}`, title: product.title.slice(0, 200), price: current, currency: variant.price.currencyCode,
      image_url: image, tags: product.tags.slice(0, 12),
      compare_at_price: compare, created_at: product.createdAt ?? null,
      description: `${product.vendor ? product.vendor + ' · ' : ''}${product.productType ? product.productType + ' · ' : ''}${(product.description || '').replace(/<[^>]*>/g, ' ').trim()}`.slice(0, 1000),
      available: variant.availableForSale !== false,
    });
  }
  if (rows.length < 5) throw new HttpException('mock.shop returned fewer than five renderable products. Try again shortly.', 502);
  return { source: 'mock.shop', rows: rows.slice(0, 48) };
}

function wooBase(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash) return undefined;
    return url.href.replace(/\/+$/, '');
  } catch { return undefined; }
}

export async function readWooCatalog(store: string, allowedStores: string) {
  const base = wooBase(store);
  if (!base) throw new HttpException('Enter the HTTPS address of the WooCommerce store.', 400);
  if (!allowedStores.split(',').map(value => wooBase(value.trim())).includes(base)) {
    throw new HttpException('This WooCommerce store is not enabled for import. Ask the operator to allow its store URL.', 403);
  }
  const rows = [];
  const signal = AbortSignal.timeout(25_000);
  for (let page = 1; page <= maxPages; page++) {
    const url = new URL(`${base}/wp-json/wc/store/v1/products`);
    url.search = new URLSearchParams({ per_page: String(pageSize), page: String(page), orderby: 'id', order: 'asc' }).toString();
    const { body, headers } = await catalogRequest('WooCommerce', url, {}, signal);
    const response = wooPage.safeParse(body);
    if (!response.success) throw new HttpException('WooCommerce returned an invalid product or price response.', 502);
    for (const product of response.data) {
      const image = product.images.find(candidate => publicImage.safeParse(candidate.src).success);
      const prices = product.prices;
      if (!image || !/^\d+$/.test(prices.price)) continue;
      const divisor = 10 ** prices.currency_minor_unit;
      const current = Number(prices.price) / divisor;
      const regular = /^\d+$/.test(prices.regular_price) ? Number(prices.regular_price) / divisor : null;
      rows.push({
        source_id: `woocommerce:${base}:${product.id}`, title: product.name.slice(0, 200),
        price: current, currency: prices.currency_code, image_url: image.src,
        tags: product.tags.map(tag => tag.name), description: product.description.replace(/<[^>]*>/g, ' ').slice(0, 4000),
        compare_at_price: regular !== null && regular > current ? regular : null,
      });
    }
    const totalPages = Number(headers.get('X-WP-TotalPages'));
    if (!response.data.length || (totalPages > 0 ? page >= totalPages : response.data.length < pageSize)) break;
  }
  return { source: `woocommerce:${base}`, rows: rows.slice(0, 100) };
}
