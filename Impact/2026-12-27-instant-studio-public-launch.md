# 2026-12-27 · Instant Studio and Hunch-caliber public launch

## What changed

Replaced the invite-gated first screen with a public, no-login Creative Performance Platform benchmarked against Hunch (`hunchads.com`) and its self-serve accelerator (`catalog-video.ai`):

- **Landing page (`#/`)**: dark enterprise theme (near-black canvas, neon green accent, Archivo / Inter / Instrument Serif type stack), live canvas hero previews of real products, honest platform metrics, interactive “static tile → CatalogReel” before/after DPA showcase, template gallery, 4-step flow, platform cards, comparison table, FAQ, final CTA and footer.
- **Instant Studio (`#/studio`)**, four steps with no account:
  1. *Catalog* — real 8-product Beardbrand snapshot (live Shopify `products.json`, bundled images) pre-loaded; public Shopify URL import; CSV upload; CSV paste; up to 3 SKUs per batch.
  2. *Template* — 5 presets (Volt Drop, Editorial, Midnight, Citrus Pop, Swiss Grid), live canvas preview, hook/benefit/CTA copy, offer badge, colors, accent swatches, optional logo, 9:16 or 4:5, 6/8/10s, optional synthesized music.
  3. *Render & review* — real in-browser 1080p 30 fps H.264/AAC MP4 encoding. Chrome/Edge use an offline WebCodecs `VideoEncoder`/`AudioEncoder` pipeline (software H.264 High, `yuv420p` limited range, exact 30/1 fps and duration, 9 Mb/s target bitrate) with an `OfflineAudioContext` music bed and fast-start `mp4-muxer` container; browsers without WebCodecs fall back to Canvas 2D + `MediaRecorder` + WebAudio. Scenes use a vertical push transition with persistent brand chrome (single SAVE badge, no crossfade ghosting). Parallel batches up to 3, live progress and mini previews, IndexedDB persistence, approve/reject/download/publish/delete.
  4. *Publish & export* — publish approved reels to public URLs, download approved MP4s, export a Meta catalog feed CSV with `video[0].url` + `image_link` checks, and a library table that explains why a row is not feed-ready.
- **Lead capture**: “Get Custom Catalog Audit” modal computes a real client-side audit (SKU counts, discount depth, long titles, missing HTTPS image links, render estimate, prioritized findings), posts lead + audit + optional CSV to `POST /api/leads`, returns a `GR-XXXXXX` reference, and queues locally (`LOCAL-XXXXXX`) when the API is unreachable.
- **Backend public routes** (no cookies, per-IP throttled, SSRF/private-network guarded, size-capped): `POST /api/leads`, `POST /api/public/catalog/import-url`, `GET /api/public/image`, `POST /api/public/renders`, `GET /api/public/render/:token`; new `leads` and `public_renders` tables; `GET /api/health` capabilities block; release tag `2026-12-27-public-studio`. URL import uses `node:https` with browser navigation headers after Node’s `fetch` was observed getting HTTP 429 from Shopify’s WAF.
- **Docs**: `docs/hunch-gap-analysis.md` (Hunch observations, pre-Phase-2 gaps, shipped scope, honest residual gaps), README Instant Studio section, release runbook section and verification checklist in `docs/production-release.md`.

## Why

The previous public site was an illustrative walkthrough behind a closed sign-up gate (`/api/register` returned 403). A visitor could not experience the product or get a video, and there was no conversion surface for leads. Hunch and its accelerator show a self-serve, catalog-first workflow with real creative output; matching that bar without paid infrastructure meant running the whole canvas/encode pipeline client-side and keeping the server only for catalog import, image proxying, lead storage and video hosting.

## Measured outcomes (local verification, 2026-12-27)

- **Build/tests**: `npm test` → 27/27 pass (including 4 new public-route tests: SSRF guard, Shopify normalization, CSV normalization, live HTTP flow). `tsc --noEmit` clean for frontend and backend. `npm run build -w frontend` → 370.96 kB JS (114.08 kB gzip), 62.91 kB CSS (16.51 kB gzip).
- **Real render E2E (Chrome, Vite dev + local API)**: 3 reels (Swiss Grid, 8s, 9:16) finished in **8.6 s** wall-clock; each recorded `video/mp4`, 1080×1920, ~8.16 s, 3.4–3.6 MB with AAC music bed. 4:5 batch (Midnight, 6s) recorded 1080×1350, ~6.17 s, 1.5–1.6 MB.
- **ffprobe on a published reel** (`GET /api/public/render/<token>`, 200 `video/mp4`, 3,584,811 bytes): H.264 Baseline, `yuv420p`, 1080×1920, ~29.8 fps, duration 8.161 s, bitrate ≈3.51 Mb/s; AAC-LC audio, 48 kHz stereo.
- **Catalog sources**: URL import of `https://www.beardbrand.com` returned 24 live products with real images through the proxy; CSV upload of a generic CSV (`Image URL`, `Compare-at price` headers) parsed 2 products and loaded proxied images after a parser fix for common header aliases; paste CSV sample works; invalid-image rows are skipped with a specific row message.
- **Review/publish**: approve updates status and persists across reload (IndexedDB); publish returned `http://127.0.0.1:3000/api/public/render/<token>` which served `video/mp4` with 200. Export stage shows 2 approved, 2 hosted, 0 feed-ready on local HTTP with the explicit HTTPS-host notice; feed logic verified separately (latest approved render per SKU enters the CSV, pending/HTTP/non-HTTPS-image rows are skipped).
- **Lead capture**: API up → `POST /api/leads` 200, reference `GR-B7BA8A`; API stopped → queued locally under `catalog-reels:lead-queue` with reference `LOCAL-63DGRM`, success screen confirms the queue.
- **Visual checks**: landing and studio screenshots reviewed at 1200×850 (hero, studio steps 1/3/4, audit modal, offline success).

## Production verification (December 28, 2026)

Deployed and verified end to end through `https://catalog-to-reels.vercel.app`:

- **Render:** the service had Auto-Deploy Off and was still on `fb650a9` after the first push. Manual dashboard deploy of `9dde435` succeeded (deployment `dep-dcoso659fdbs739s406g`, 1m 19s); Auto-Deploy was switched to On Commit, and the next push (`cc6b3d6`) auto-deployed in 44.7s.
- **Health via Vercel proxy:** 200, `release: 2026-12-27-public-studio`, `capabilities.publicStudio/publicRenderHosting/publicCatalogImport/publicImageProxy/leads/mediaStorage` all `true`.
- **Frontend:** Vercel production deployment `https://catalog-to-reels-ot0cc674i-santhosh1.vercel.app` aliased to the production domain (bundle `index-ot7Ttz4M.js`); landing page 0 console errors, 0 broken images.
- **Catalog URL import:** `POST /api/public/catalog/import-url` for `https://www.beardbrand.com` returned 24 products, 0 skipped; UI imported all 24 with proxied images. Image proxy returned 200 `image/avif` (53,047 bytes) with cross-origin resource policy.
- **Real render + publish in production:** 3 reels recorded at 1080×1920 (~8.1 s, 2.9–3.0 MB, H.264/AAC). One was approved and published to `https://catalog-to-reels.vercel.app/api/public/render/b47698cc…05bf`; unauthenticated GET returned 200 `video/mp4`, 3,075,914 bytes, immutable cache. `ffprobe`: H.264 Baseline 1080×1920 `yuv420p` 30/1 fps, 8.136 s, ≈3.02 Mb/s; AAC-LC 48 kHz stereo.
- **Meta feed CSV:** step 4 showed 1 approved, 1 hosted, 1 feed-ready; the downloaded CSV contains the real Tree Ranger bundle row (id `15302890226034`, price `109.65 USD`, Shopify CDN `image_link`, live `video[0].url`).
- **Lead capture:** production audit form returned `GR-330082` (self-test lead `santhosh+prodselftest@catalog-to-reels.test`, 8 SKUs, 4 offers, ~8 s estimate) stored in the production `leads` table.
- **Fix found during verification (`cc6b3d6`):** IndexedDB-restored renders now appear in the step-3 review list after a refresh (previously only in step 4), and the live job grid is hidden when no batch is running.

## Render engine + transition upgrade (December 28, 2026)

- **Why:** frame inspection of the hosted MP4 showed two quality defects versus the Hunch bar: realtime `MediaRecorder` delivered ~13–30 fps with dropped frames, and the alpha crossfade ghosted overlapping titles/badges/buttons during scene changes.
- **What shipped:** offline WebCodecs encoding in `frontend/src/lib/recorder.ts` (H.264 High software encode at 9 Mb/s target, `latencyMode:'quality'`, AAC-LC 48 kHz stereo from an `OfflineAudioContext` render of the same synthesized music bed, fast-start MP4 via `mp4-muxer` 5.2.2 MIT), with the existing `MediaRecorder` path kept as automatic fallback. `renderer.ts` now uses a vertical push transition with hoisted per-frame chrome (`drawFrameChrome`), a translucent brand-chip pill, midpoint counter/footer fade-swap, and deduped SAVE badges (`badgeShowsDiscount`). `audio.ts` renders the offline bed to the exact reel duration; render-stage and FAQ copy describe the offline encoder.
- **Local measured results:** `npm test` 27/27; `tsc` clean; production build `index-BPJhd48C.js` + `mp4-muxer-DfemXBDT.js`. Volt Drop 9:16 8 s batch of 3 in 10.6–11.5 s; Midnight 4:5 8 s batch in 10.4 s. Local ffprobe: H.264 High 1080×1920 `yuv420p` tv range, 30/1 fps, 240 frames, video 8.000 s / 4.40 Mb/s, AAC-LC 48 kHz stereo 8.000 s, 4.53 MB. Software encoding fixed the macroblocking and full-range `yuvj420p` seen with the hardware encoder.
- **Production measured results:** Vercel deployment `catalog-to-reels-i71pyfp25-santhosh1.vercel.app` aliased to production (bundle `index-BPJhd48C.js`); 3 reels rendered in 7.6 s in the live studio; published Tree Ranger reel hosted at `/api/public/render/9ac4e419…d50b7` returned 200 `video/mp4`, 4,532,645 bytes, immutable, CORS; ffprobe 30/1 fps, 240 frames, 8.000 s, H.264 High `yuv420p` tv + AAC-LC 48 kHz stereo; audio mean −17.3 dB / max −2.5 dB; transition frames at 2.24 s and 6.1 s clean. Meta feed CSV contains the new URL.

## Unresolved / next

- **No real external customer lead acquired yet.** All leads submitted so far are self-tests (`+selftest` / `+prodselftest` addresses). The audit form is the conversion surface, not proof of demand; real distribution/outreach is still required (X posting remains paused until quality parity is judged sufficient).
- Remaining product gaps vs Hunch are tracked in `docs/hunch-gap-analysis.md`; the next optimization cycle should focus on creative variety/localization (more art-directed templates, square DPA/carousel formats), account-level analytics/attribution, mobile landing/studio polish, and real lead outreach.
- Residual Hunch gaps remain as listed in `docs/hunch-gap-analysis.md`: English-only procedural templates, no live paid-ad performance/attribution loop, device-side encoding (offline WebCodecs on Chrome/Edge, realtime MediaRecorder fallback elsewhere), no team roles/billing or bulk 100+ SKU queue.
- Public-render durability depends on Render’s Supabase storage configuration; otherwise local disk on a sleeping free instance is best-effort.
- Hardware-accelerated WebCodecs H.264 was rejected for quality (macroblocks, full-range output); on devices without a software H.264 encoder the browser falls back to the MediaRecorder path.
