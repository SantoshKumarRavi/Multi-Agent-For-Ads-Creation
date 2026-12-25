# Product reference: Hunch Accelerator · 25 Dec 2026

## Scope

Follow **Hunch Accelerator only** as the product reference. The user cannot sign in because Hunch directs them through a work-domain request, so this review uses its public Accelerator page and official Help Center material. Do not infer the private dashboard from the enterprise Hunch platform.

Hunch describes Accelerator as a self-serve Meta catalog-product-video tool. The public flow is connect a Meta catalog, create a product creative from a reusable template, then publish into existing Meta Advantage+ catalog campaigns. The template uses per-product feed fields such as image, title, price, promotion, logo and brand styling. [Hunch Accelerator overview](https://www.hunchads.com/blog/hunch-or-hunch-accelerator)

## Reference flow and our product

| Step | Hunch Accelerator reference | Catalog-to-Reels v1 |
| --- | --- | --- |
| Connect catalog | Read an existing Meta catalog/feed. | Upload a Shopify product CSV. Keep the current Meta item ID in an `id` or `Catalog ID` column when it differs from SKU. Native Meta catalog connection is later. |
| Build template | Set up dynamic brand/product layers once. | One saved template: logo URL, brand name, brand colour and benefit line. Image, title, current price and compare-at discount are populated per product. |
| Preview SKU | See a product in the creative before publishing. | Select any available SKU, inspect the layout, edit price, then render product videos from selected SKUs. |
| Review | Hunch documentation describes publishing generated catalog video creatives. | Play each MP4 and approve or reject it. Only approved, available SKUs enter the feed. |
| Publish | Publish video creatives into campaigns already running. | Download a supplementary CSV with Meta's `video[0].url` field. Upload it to the existing catalog. Direct campaign publishing is out of scope. |
| Keep in sync | Feed data and product videos sync as catalog data changes. | Re-upload the Shopify CSV. Stable item IDs update in place; changed SKUs are reported for re-render; missing, archived, unpublished and sold-out SKUs are excluded from the feed. Scheduled sync is later. |

Meta's public catalog-video announcement says to add downloadable product video URLs through `video[#].url` fields. Our export uses `video[0].url` and preserves the input item ID so the supplementary rows can match the existing catalog. [Meta for Business: Catalog Product Video](https://www.facebook.com/business/news/catalog-product-video-a-new-solution-to-maximize-automation-performance)

## Price and free path

Hunch says template building and preview are free with no time limit, with billing beginning when publishing. The same public page advertises CPV from **$350/month**, priced by catalog size. These are Hunch's public claims and may change; they are not our pricing recommendation. [Hunch Accelerator and pricing](https://www.hunchads.com/blog/hunch-or-hunch-accelerator)

Our current no-provider local mode uses FFmpeg, local PGlite and local files. It makes silent source-photo motion videos without AI or paid media-provider calls. The app code and local workflow have no subscription cost; product/logo image URLs still need internet access. Local supplementary-feed video links point to the developer machine and cannot be fetched by Meta. A public feed requires the hosted API and media route to be deployed and verified. Do not call the local feed an active Meta integration.

## Evidence from our implementation

- Shopify-style CSV import accepts up to three selected SKUs per free preview render.
- CSV refresh uses stable item IDs and reports changed versus unavailable products.
- One per-brand template is saved in the workspace and copied into each render batch.
- The local renderer maps product image, title, price, compare-at discount, brand name, logo URL, brand colour and benefit line into the same layout.
- Product price can be edited in the preview flow. Any changed catalog fields reset prior approval so stale videos cannot be exported as current.
- Review is per SKU. Export selects only completed, approved and available products.
- The supplementary feed includes `id,title,price,availability,image_link,video[0].url`. Video URLs are random bearer links, stored as hashes, can be fetched without a workspace cookie, and are invalidated when that asset is re-exported or its product becomes unavailable/requires review.
- Local end-to-end verification used a Shopify-style two-SKU sample: one changed SKU rendered and was approved; one unpublished SKU was omitted; the exported feed URL returned the MP4 without a session cookie.

## Gaps to the Hunch reference

1. Our v1 starts with Shopify CSV rather than reading the merchant's live Meta catalog. The merchant must supply or preserve matching Meta item IDs.
2. We export a supplementary CSV; we do not publish to a Meta campaign or manage its learning state.
3. Catalog refresh is manual re-upload, not continuous sync.
4. Local previews are silent motion applied to a source photo. They are not generated AI video and have not been measured against Hunch's output quality.
5. Public sign-in is closed. Public media feed links will become useful to Meta only after a hosted release is deployed and verified.

Keep the product narrow: **Catalog → Template → SKU preview → Approve → Feed → Refresh**. Do not add avatars, voice, script/shot planning, multi-template matrices, general-purpose image editing, campaign creation or cross-channel publishing to this v1.

## Market signal

The sampled X search for Shopify product-video pain points yielded mostly vendor/creator promotion and no clear unsponsored merchant request. That is too thin to estimate demand. Hunch's own public positioning supports a testable workflow hypothesis: merchants value keeping product-specific media aligned with catalog IDs, price, promotions and stock while publishing into campaigns they already run. Validate that with store-owner sessions before claiming demand or savings.

## Sources

- [Hunch Accelerator overview, workflow and pricing](https://www.hunchads.com/blog/hunch-or-hunch-accelerator)
- [Hunch CPV: template, render and Meta sync details](https://help.hunchads.com/en/articles/17674528-video-ads-with-cpv-in-hunch-light)
- [Hunch template collections and Meta catalog sync](https://help.hunchads.com/en/articles/17674525-template-collections-in-hunch-light)
- [Hunch public Catalog Product Video page](https://www.hunchads.com/product-level-video)
- [Meta for Business: catalog product video feed fields](https://www.facebook.com/business/news/catalog-product-video-a-new-solution-to-maximize-automation-performance)
