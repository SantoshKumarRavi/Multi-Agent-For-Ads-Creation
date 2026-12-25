# Shopify and WooCommerce catalog imports

The primary catalog import used sample products. This change adds real store reads for Shopify and WooCommerce, reusing the existing workspace catalog and reel workflow. Shopify reads active products via Admin GraphQL with a one-time read token. WooCommerce reads its public Store API for a store enabled by the backend operator. The adapters normalize prices and record store-scoped product IDs. Imports are limited to four pages and repeat snapshots are deduplicated.

The frontend and backend build passed, and all 23 automated tests passed. The HTTP integration test covers sign-in, provider pagination, normalized prices, protected storefront input, tenant isolation, re-import, and queueing a selected product. Provider responses are controlled fixtures. Real merchant imports and provider-backed renders require access to authorized stores.

Wix and Adobe Commerce / Magento are pending. BigCommerce is proposed for the third slot, pending confirmation.
