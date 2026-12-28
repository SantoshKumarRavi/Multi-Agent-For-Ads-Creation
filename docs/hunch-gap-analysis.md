# Hunch vs. CatalogReels — Gap Analysis (Phase 1 → Phase 2)

Observed live on 2026-12-27 at `hunchads.com`, `hunchads.com/product/creative`,
`hunchads.com/creative-examples`, `hunchads.com/request-demo`, `app.hunchads.com` and
`catalog-video.ai` (Hunch Accelerator). No Hunch assets, copy or code were copied; only
structural and visual benchmarks were captured.

## What Hunch does well (observed)

| Area | Observed on Hunch | Implication for us |
| --- | --- | --- |
| Visual theme | Near-black `#101110` canvas, white type, neon green `#3CE17D` accent, dark-green `#1B452B` buttons with 15px radius, Archivo-style uppercase display type, dense enterprise layout | Adopt the same dark, high-contrast enterprise language with our own type stack (Archivo Variable, Inter Variable, Instrument Serif) |
| Navigation | Platform / Product / Use Cases / Customers / Resources / Creative Examples / Log in + prominent `REQUEST A DEMO` | Keep nav short and outcome-led, with two CTAs: open studio (self-serve) and get a custom catalog audit (lead capture) |
| Landing narrative | Huge uppercase hero (“Build, launch, learn. 10X FASTER.”), proof-rich sections, many real video examples, DPA + CPV positioning, “DPAs THAT ACTUALLY WORK” | Hero with live rendered video previews, interactive before/after DPA showcase, honest metrics, comparison table, FAQ |
| Creative examples | Gallery of auto-generated product videos per category | Provide live canvas previews of real products rendered by the same engine that records MP4s |
| Entry flow | Hunch core product is demo/sales-led (`REQUEST A DEMO`); Accelerator (`catalog-video.ai`) is self-serve via signup with starter credits, 3-step onboarding, pricing tiers (CPV/Collections/Enriched Feeds) | Remove every invite/login dead end: open a pre-loaded studio instantly, no account, real MP4s rendered in-browser |
| Output | Generated video ads (DPA/CPV) with motion, typography, offers, music | Ship a real 1080×1920 / 1080×1350 / 1080×1080 30fps H.264/AAC MP4 renderer with kinetic type, offers, music bed and approval/hosting/feed export |
| Ops / conversion | Lead capture forms, demo booking, pricing plans | “Get Custom Catalog Audit” modal computes a real instant audit from the loaded catalog, posts the lead + audit, and returns a reference ID |

## Gaps before Phase 2

1. **Invite-only dead end.** The previous frontend gated the workspace behind a server-issued
   invite key (`canRegister:false` in production, `VITE_WORKSPACE_ENABLED` build flag). A visitor
   could not reach a working product, let alone a rendered video.
2. **Demo-grade visuals.** Old UI was a generic utility panel; no enterprise landing page, no
   creative showcase, no conversion hierarchy, no typography system, no mobile polish.
3. **No real creative output path for self-serve users.** Server rendering depended on
   accounts, readiness flags and a free-tier FFmpeg worker; lead capture did not exist.
4. **No catalog import for visitors.** Sample data was hard-coded mock data, not a real store.
5. **No hosting or export loop for self-serve renders.** No public video URL, no Meta feed CSV
   from browser-rendered files.
6. **No lead acquisition surface.** No audit, form, reference ID, or stored lead.
7. **No before/after DPA/CPV proof.** Nothing on the landing page showed the creative delta.

## What Phase 2 ships to close them

- **Landing page** (`#/`): Hunch-style dark enterprise theme, live hero phone previews of real
  Beardbrand products, honest metrics strip, interactive “Before static tile / After CatalogReel”
  DPA showcase, template gallery (5 real rendered stills), 4-step flow, platform cards, old-way
  comparison, FAQ, final CTA and footer.
- **Instant Studio** (`#/studio`, no login):
  - **Catalog step** — pre-loaded real Beardbrand Shopify snapshot (8 products, bundled images),
    public URL import (SSRF-guarded backend route + browser fallback), CSV upload, CSV paste.
    Product selection limited to 3 SKUs/batch; offer-first sorting; unavailable rows skipped.
  - **Template step** — 5 presets (Volt Drop, Editorial, Midnight, Citrus Pop, Swiss Grid),
    live canvas preview with play/pause and SKU switching, hook/benefit/CTA copy, offer badge
    mode, brand colors, accent swatches, optional logo upload, 9:16 / 4:5 / 1:1 square
    DPA, 6/8/10s, toggles.
  - **Render & review step** — parallel real 30 fps H.264/AAC MP4 encoding (up to 3 SKUs) at
    1080×1920 / 1080×1350 / 1080×1080 (square uses a horizontal product-left / copy-right layout
    so square catalog photos are never cropped). Chrome/Edge use an offline WebCodecs `VideoEncoder`/`AudioEncoder`
    pipeline with an `OfflineAudioContext` music bed and fast-start `mp4-muxer` container (software
    H.264 High profile, `yuv420p` limited range, exact frame count and duration, faster than
    realtime); browsers without that path fall back to realtime Canvas + `MediaRecorder` capture
    (WebM fallback). Scenes are joined by a vertical push transition with persistent brand chrome,
    live progress, per-reel playback from the actual encoded Blob, approve/reject, download,
    publish, delete. Renders persist in IndexedDB across refreshes.
  - **Publish & export step** — publish approved reels to public HTTPS URLs via backend,
    download approved MP4s, export a Meta catalog feed CSV with `video[0].url` + `image_link`
    validation, and a render library table showing why rows are or aren’t feed-ready.
- **Backend public routes** (no cookies/auth): `POST /api/leads`, `POST /api/public/catalog/import-url`,
  `GET /api/public/image`, `POST /api/public/renders`, `GET /api/public/render/:token`;
  `leads` and `public_renders` tables; per-IP throttles; SSRF/private-network guards; size caps;
  magic-byte validation; `/api/health` capabilities block.
- **Lead capture** — “Get Custom Catalog Audit” modal with a real client-side audit (SKU counts,
  discounts, long titles, missing HTTPS image links, render estimate, findings list), POSTs
  lead + audit + optional catalog CSV, shows reference ID, and queues locally if the API is
  unreachable.

## Residual gaps (honest)

- Hunch has a large library of professionally art-directed, localized, multi-language ads and
  account-level analytics; our templates are procedurally generated and English-only.
- No paid-ad performance data or attribution loop yet; “learn” is represented by the
  approve/reject review and audit insights, not live ROAS optimization.
- Browsers without WebCodecs AAC/H.264 encoding fall back to realtime `MediaRecorder`, which is
  tab-visibility dependent and can drop frames. The default Chrome/Edge path encodes offline and
  deterministically (3 × 8s reels in ≈6–8s measured in production), but still uses the visitor’s
  own device rather than a server render farm like Hunch’s.
- Account workspaces, team roles, billing and bulk 100+ SKU queuing remain out of scope for the
  free public studio; legacy authenticated API/worker flows are retained for compatibility.
- Actual customer acquisition still needs real outreach/distribution; the audit form is the
  conversion surface, not proof of demand.
