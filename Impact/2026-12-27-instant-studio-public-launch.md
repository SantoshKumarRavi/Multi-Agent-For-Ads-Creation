# 2026-12-27 · Instant Studio and Hunch-caliber public launch

## What changed

Replaced the invite-gated first screen with a public, no-login Creative Performance Platform benchmarked against Hunch (`hunchads.com`) and its self-serve accelerator (`catalog-video.ai`):

- **Landing page (`#/`)**: dark enterprise theme (near-black canvas, neon green accent, Archivo / Inter / Instrument Serif type stack), live canvas hero previews of real products, honest platform metrics, interactive “static tile → CatalogReel” before/after DPA showcase, template gallery, 4-step flow, platform cards, comparison table, FAQ, final CTA and footer.
- **Instant Studio (`#/studio`)**, four steps with no account:
  1. *Catalog* — real 8-product Beardbrand snapshot (live Shopify `products.json`, bundled images) pre-loaded; public Shopify URL import; CSV upload; CSV paste; up to 3 SKUs per batch.
  2. *Template* — 5 presets (Volt Drop, Editorial, Midnight, Citrus Pop, Swiss Grid), live canvas preview, hook/benefit/CTA copy, offer badge, colors, accent swatches, optional logo, 9:16 or 4:5, 6/8/10s, optional synthesized music.
  3. *Render & review* — real in-browser 1080p 30 fps H.264/AAC MP4 recording via Canvas 2D + `MediaRecorder` + WebAudio music bed (WebM fallback), parallel batches up to 3, live progress and mini previews, IndexedDB persistence, approve/reject/download/publish/delete.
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

## Unresolved / next

- **No real external customer lead acquired yet.** The only leads submitted so far are self-tests (`+selftest` addresses). The audit form is the conversion surface, not proof of demand.
- Production deployment of this release and live verification against Render/Vercel are the immediate next steps (see `docs/production-release.md` checklist); no X posts until the live product meets the quality bar.
- Residual Hunch gaps remain as listed in `docs/hunch-gap-analysis.md`: English-only procedural templates, no live paid-ad performance/attribution loop, real-time client encoding limited by tab visibility, no team roles/billing or bulk 100+ SKU queue.
- Public-render durability depends on Render’s Supabase storage configuration; otherwise local disk on a sleeping free instance is best-effort.
