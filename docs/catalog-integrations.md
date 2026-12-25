# Store catalog imports

Open **Catalog → Import from a store** and pick Shopify or WooCommerce. After importing, select a product and generate a reel using the existing workflow. CSV and manual entry remain available. The mock.shop importer is under **Sample catalog for testing**.

## Shopify

Enter your `your-store.myshopify.com` hostname and a Shopify Admin API access token with the `read_products` scope. The backend calls the Shopify Admin GraphQL API on that hostname and imports active products with an HTTPS image and a usable first-variant price in the shop currency. The application uses the token for the import request and does not store it in the catalog. See [Shopify Admin products](https://shopify.dev/docs/api/admin-graphql/2026-07/queries/products).

## WooCommerce

Add the public HTTPS store base URL to the backend's `WOOCOMMERCE_ALLOWED_STORES` list and restart the backend. Multiple entries are comma separated. Include the WordPress subdirectory if applicable and use the final URL after any redirects. Enter the same base URL in the Catalog form. The backend reads publicly visible products and converts prices using the response's currency precision. No WooCommerce consumer key is needed. See [WooCommerce Store API products](https://developer.woocommerce.com/docs/apis/store-api/resources-endpoints/products/).

## What gets saved

Each import reads up to four pages of 25 products. Products without a usable price or HTTPS image are skipped. The result is a product-level snapshot with provider and store identifiers. It is saved in the signed-in workspace. An unchanged re-import reuses the existing snapshot. Continuous sync, variant-level inventory, and storefront publishing are outside this iteration.

## Verification

The HTTP integration test exercises authenticated imports from both interfaces using controlled provider responses. It checks pagination, currency conversion, repeat imports, tenant isolation, and queuing reels from both catalogs. Live merchant credentials and a permitted WooCommerce store URL are needed to validate provider access and a complete rendered reel from each store.

## Future integrations

1. Wix eCommerce.
2. Adobe Commerce / Magento.
3. BigCommerce is a proposed third option, pending confirmation of priority.
