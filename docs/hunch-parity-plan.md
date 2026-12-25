# Hunch Accelerator parity plan

## Product promise

Catalog to Reels turns a product catalog into one reviewable video per selected SKU, then exports approved video URLs alongside existing item IDs. V1 does not create or change an ad campaign. Rendering uses FFmpeg and does not call AI, voice, or paid media-generation providers.

## Benchmark from Hunch's public CPV material

Hunch Accelerator documents three steps: connect an existing catalog, create the product creative, then publish into campaigns the merchant already runs. Hunch Light's CPV help describes one template applied to product image, price and details, on-demand rendering, and a feed link per product. It documents up to six templates in a collection and square, portrait, and story artboards. Hunch says its CPV plan starts at $350/month, with item-count pricing. These are Hunch's claims, not a measured performance guarantee.

Our intended low-cost equivalent keeps the same catalog → template → product review → feed sequence. We use CSV upload and manual refresh before direct Meta authorization, one saved template in v1, a 9:16 FFmpeg renderer, and an approved-product feed. Multi-artboard output and direct campaign publishing remain parity gaps.

## Implementation choices

| Area | Current implementation | Next quality bar | Free path |
| --- | --- | --- | --- |
| Start | Anonymous product walkthrough and synthetic sample reel | One obvious “Create free workspace” action and sample catalog immediately after sign-up | Static Vercel assets |
| Catalog | Shopify CSV, generic CSV and fixed three-product sample catalog | Clear field errors, stable Meta item ID warnings, changed and unavailable SKU summary | CSV parsing in Node; no catalog provider API |
| Template | One saved brand name, logo URL, colour and benefit line; product image, title, price and compare-at discount bind per SKU | Improve safe-area layout and contrast; inspect long titles, missing sale price, portrait images and logo sizes | FFmpeg/libass/Sharp |
| Preview | Product grid, render, per-SKU approval and price edit | Show generated video in a 9:16 phone frame; compare source image and output; keep approval state obvious | Browser video element |
| Feed | Meta supplementary CSV with original item ID and `video[0].url`; unavailable/unapproved items omitted | Add downloadable validation report for missing IDs, invalid images, and feed eligibility | Existing API and CSV output |
| Refresh | Manual Shopify CSV re-upload; changed available SKUs enter the render queue | Show a dry-run diff before rendering and provide “render changed only” | Existing CSV fingerprinting |
| Placements | One 720×1280 render | Add square and 4:5 renders, verify crops and Meta feed acceptance before advertising parity | FFmpeg filter variants |
| Hosting | Existing Vercel frontend and Render API with Supabase-backed state/media | Sync Render blueprint, enable free sign-up, verify one real hosted sample workflow and public MP4 fetch | Existing free-tier resources, subject to account quotas |

## Quality gates before inviting merchants

1. Create a fresh production account and load the synthetic sample catalog without relying on an external sample-data API.
2. Render one SKU with AI-provider flags off; provider-call table remains empty.
3. Verify the video is H.264 MP4, 720×1280, 30 fps, 12 seconds, readable on a narrow phone preview, with no text clipping or price/discount mismatch.
4. Approve one SKU and reject one; only the approved item is present in the exported feed.
5. Download a feed URL without a workspace cookie and confirm it is a valid video response.
6. Re-upload a changed catalog; changed price invalidates the prior approval and sold-out items disappear from the feed.
7. Confirm registration, catalog, and media storage remain within the operator's free-tier allowance. A “free” product claim is only valid while those account limits are verified.

## Current release gate

The Hunch-template branch now has deterministic hosted rendering and a built-in sample catalog. It is not production-ready until the Render Blueprint changes have been synced to the live service, public registration is enabled there, and the full hosted workflow gates above pass. The current production API still rejects public registration, so do not tell prospects that the signed-in workflow is ready before that gate passes.

## Market validation

The current public X search did not surface enough unsponsored merchant posts to estimate demand or identify a dominant complaint. Treat pricing and workflow pain as hypotheses. After the hosted flow passes, ask a small set of Shopify merchants to import a sample or real CSV and observe where they hesitate; record catalog size, current process, time spent, and feed/export blockers without promising performance lifts.
