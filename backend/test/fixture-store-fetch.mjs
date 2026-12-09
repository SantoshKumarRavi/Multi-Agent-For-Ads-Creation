// Preloaded only in the HTTP integration test. All app routes and storage are real.
import assert from 'node:assert/strict';

globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  assert.equal(options.redirect, 'error');
  if (url.hostname === 'fixture.myshopify.com') {
    assert.equal(url.pathname, '/admin/api/2026-07/graphql.json');
    assert.equal(options.method, 'POST');
    if (options.headers['X-Shopify-Access-Token'] !== 'fixture-admin-token') return new Response('', { status: 401 });
    const { variables } = JSON.parse(options.body);
    const secondPage = variables.cursor === 'next';
    const product = id => ({ id: `gid://shopify/Product/${id}`, title: `Shopify product ${id}`,
      description: '', tags: [], createdAt: '2026-12-01T00:00:00Z', featuredImage: { url: 'https://example.com/product.jpg' },
      variants: { nodes: [{ price: '13.45', compareAtPrice: '16.00' }] } });
    return Response.json({ data: { shop: { currencyCode: 'CAD' }, products: {
      nodes: secondPage ? [product(2)] : [product(1), { ...product(3), featuredImage: null }],
      pageInfo: { hasNextPage: !secondPage, endCursor: secondPage ? null : 'next' },
    } } });
  }
  assert.equal(url.origin, 'https://fixture-woo.example.com');
  assert.equal(url.pathname, '/store/wp-json/wc/store/v1/products');
  assert.equal(url.searchParams.get('per_page'), '25');
  const page = Number(url.searchParams.get('page'));
  assert.ok(page === 1 || page === 2);
  const products = Array.from({ length: page === 1 ? 25 : 1 }, (_, index) => ({
    id: page === 1 ? index + 1 : 26, name: 'Woo product', tags: [], description: '<p>Fixture</p>',
    images: [{ src: 'https://example.com/woo.jpg' }],
    prices: { price: '3456', regular_price: '4000', currency_code: 'GBP', currency_minor_unit: 2 },
  }));
  return Response.json(products, { headers: { 'X-WP-TotalPages': '2' } });
};
