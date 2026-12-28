# Frontend release to Vercel

The Vercel project serves the Vite frontend and proxies `/api` to the existing Render backend. The frontend can be released without starting a render, but keep the current API origin and do not change provider configuration as part of a frontend-only release.

## Build and package

From the repository root in PowerShell:

```powershell
$env:VITE_WORKSPACE_ENABLED = "false"
$env:GRAPES_API_ORIGIN = "https://catalog-to-reels-api-us.onrender.com"
npm run build
npm run prepare:vercel
npx vercel deploy --prebuilt --prod
```

Keep `VITE_WORKSPACE_ENABLED=false` while the API or its database is unhealthy; the public page will show a temporary offline state. Set it to `true` only after the health and signed-in checks below pass.

The API origin is the current Oregon service recorded in the release history. Verify it with `/api/health` before a release if the deployment has moved. `prepare:vercel` rejects non-HTTPS origins, credentials, paths and query strings. It packages only `frontend/dist` and the `/api` proxy route into `.vercel/output`.

If Vercel CLI is not installed or authenticated, install it from the official npm package and complete the normal account login. Link the `catalog-to-reels` project in the `santhosh1` workspace before deploying. Keep `.vercel` local and ignored; do not commit project credentials or provider secrets.

## Verify

1. Open the production URL and confirm the signed-out product preview renders.
2. Open `/api/health` through the Vercel origin and confirm the proxy returns backend health JSON.
3. Confirm login still works with a provisioned demo account and that a signed-in dashboard loads.
4. Do not submit a generation batch as part of a frontend-only release.

The signed-out preview is illustrative. Provider-backed generation may use accounts with changing quotas or separate billing; the preview itself makes no model or video call.

## Current production status · December 25, 2026

The public Vercel frontend is live, including the interactive sample walkthrough, silent 12-second local sample reel and anonymous survey link (latest deployment `dpl_B6jjwQqDD1JsTDk4JP5FBWziVjTr`). Its sign-in panel is replaced by a service-status message while the hosted workspace is unavailable. A read-only local database doctor check found the configured `DATABASE_URL` and CA certificate, reached the Supabase pooler, then received `XX000 FATAL (ENOTFOUND) tenant/user postgres.<project-ref> not found`. The corresponding `SUPABASE_URL` host does not resolve. The Supabase dashboard redirects this browser to sign-in, so the active project reference and connection details cannot be recovered from account state here. The local mode below is for a single machine and is not deployed to Vercel. Keep the public page framed as a sample walkthrough until a valid hosted database connection is established and the health, login, dashboard, and workflow checks above pass.

There is also a backend source mismatch to resolve before calling the product production-ready. The Render API service is configured for GitHub branch `codex/provider-400-hotfix` and was last shown running commit `19fd569`; that remote branch currently points to `fd060da`. This checkout is branch `codex/grapes-interview-productization`, at `381c6f1`, with uncommitted backend changes. The Vercel deployment is frontend-only and did not update Render. After the database connection is recovered, review and release the intended backend commit to the Render service, then repeat health, login, dashboard, and workflow verification.

## Live service recheck · December 25, 2026

The public Vercel root still returns HTTP 200. A 15-second request to both `https://catalog-to-reels.vercel.app/api/health` and the configured Render origin's `/api/health` timed out without a response. Render's current application log view confirms repeated process restarts followed by `XX000 FATAL (ENOTFOUND) tenant/user postgres.vtztzxiflqxhhokxsupg not found`. This is a database endpoint/tenant configuration failure, not evidence that the API is healthy after a cold start. Keep the public workspace flag disabled until the configured database endpoint is recovered and the signed-in workflow is verified against the running service.

The local demo is currently reachable at `http://127.0.0.1:3000/` on the development machine. Chrome was signed into the existing local preview workspace and showed one completed synthetic reel with three finished shots. It uses persistent local PGlite and local files; it is not a remotely shareable customer workspace. The user-facing page states these limitations.

## Public feedback form (2026-12-25)

The public demo links to the anonymous product research survey: https://docs.google.com/forms/d/e/1FAIpQLScFRTf5wyGeaAhcOBgK0i9MADsjpLet-8CWXKQICCIdGrYfag/viewform. The form's response page loads without requiring a response email. The current front-end-only deployment is `dpl_B6jjwQqDD1JsTDk4JP5FBWziVjTr` at https://catalog-to-reels.vercel.app/.

## Public preview refresh · December 25, 2026

Deployment `dpl_B6jjwQqDD1JsTDk4JP5FBWziVjTr` is ready and aliased to the production URL. The landing page was rebuilt with `VITE_WORKSPACE_ENABLED=false`, so it does not expose sign-in while the backend is unavailable. The hosted-status copy no longer promises restoration or video generation; it points visitors to the synthetic walkthrough, sample reel download, X updates and the anonymous feedback form. The production page was reloaded and verified to show those links, and the sample video points to `/sample-reel.mp4`. Unauthenticated HTTP checks returned 200 for the page, 200 `video/mp4` for the sample reel (542,861 bytes), and 200 `image/png` for its poster.

At the time of this earlier check, the read-only doctor could not log into the hosted database and the Supabase project dashboard was unavailable. This was a transient state; see the newer recovery recheck below. It should not be treated as the current service status.

The intended recovery sequence was to verify the Supabase project, validate its connection, release the intended backend source, then verify sign-in, dashboard and a complete workflow before enabling public workspace access.

## Single-machine no-provider mode (2026-12-25)

Set `LOCAL_DEMO_MODE=true` and `VITE_WORKSPACE_ENABLED=true` in PowerShell before `npm run setup`, then run `npm run doctor` and `npm start`. This opts into persistent PGlite, local files, deterministic catalog-grounded storyboards, FFmpeg source-photo motion and silent catalog-text exports. It skips hosted storage and does not call AI, voice, transcription, or video providers, even when cloud credentials exist in the local environment. It is explicitly rejected with `NODE_ENV=production`. Keep the API bound to `127.0.0.1`; do not set the workspace flag in the public Vercel build.

Evidence: `npm run build` succeeded. `npm run doctor` reported persistent PGlite and FFmpeg/FFprobe available. A local API workflow created a synthetic catalog item using the project's own sample poster, queued one reel, completed three `cheap_motion` shots with zero AI calls, served a 12-second H.264 720×1280 MP4, then restarted the backend and confirmed the account and reel remained in the local database. This validates the local workflow, not hosted multiuser production or AI-generated motion.

## API and database recovery recheck · December 25, 2026

The Supabase dashboard now reports the `Grapes` project as Healthy on its Free/Nano plan. The current read-only `npm run doctor -w backend` exits successfully: it verifies TLS connectivity and initialized application schema. A fresh CLI probe to the production Vercel proxy timed out once after 20 seconds; a retry then returned `ok: true` in 0.6 seconds, with `canRender: true` and `canGenerateVideo: true`. These checks establish reachability at the time of the successful request and configured capability only; they do not establish stable uptime, a signed-in end-to-end workflow or provider billing status. Supabase's dashboard also shows recent request errors in its last-hour aggregate, and Render's Free instance may sleep between requests, so monitor logs and cold-start behavior during future smoke checks.

The local browser preview remains in `LOCAL_DEMO_MODE`, with source-photo motion and silent catalog text overlays; its end-to-end sample is verified, but it is single-machine and does not call AI or hosted storage. The public Vercel build remains on the no-call sample preview with workspace sign-in disabled. Do not enable public hosted generation yet: provider configuration and application-level budgets cannot guarantee zero charges, and no full hosted login-to-export check has been completed. Next release work is to reconcile the intended backend commit with Render's configured source, confirm no-charge provider account/quotas, then do a bounded authenticated smoke check that does not invoke generation before considering a customer pilot.

## Server-side launch guard changes · December 25, 2026

The clean production-source branch `codex/zero-cost-provider-guard` added a fail-closed provider-call guard and a default-off public-registration setting. Every provider adapter call requires both `LIVE_PROVIDER_CALLS_ENABLED=true` and `FREE_TIER_CONFIRMED=true`; registration defaults to closed. Its production build succeeded and PR [#2](https://github.com/SantoshKumarRavi/Multi-Agent-For-Ads-Creation/pull/2) merged into the Render-tracked `codex/provider-400-hotfix` branch. PR [#3](https://github.com/SantoshKumarRavi/Multi-Agent-For-Ads-Creation/pull/3) then aligned `render.yaml` with that branch and explicitly set `LIVE_PROVIDER_CALLS_ENABLED=false`; the manifest keeps automatic deploys off. The live Render origin still returns the previous readiness shape after repeated checks, with generation reported ready; a malformed unauthenticated registration probe returns 403. Source and manifest are aligned, but the service needs a manual Render deploy/sync before the guard is live. After that action, verify `/api/health` reports provider calls blocked by default. Keep the public Vercel workspace flag false until that deployed behavior is verified.

## Public preview wording refresh · December 25, 2026

The local preview copy now says hosted sign-in is not open yet, rather than describing the API as offline. It labels the flow as a synthetic, silent sample with no AI calls and changes the hero from a guaranteed “week of stories” to “stories ready to review.” `npm run build` passed and `npm run prepare:vercel` produced a prebuilt artifact at `.vercel/output` pointing to the existing Render API. The public sample reel was inspected at 2, 6 and 10 seconds: all three cuts keep the product name and scene text readable in a 360-pixel-wide preview. `ffprobe` confirmed H.264, 720×1280, 25 fps and 12 seconds, with no audio stream. A CLI fetch of the live Vercel JS bundle still found the previous “Workspace temporarily offline” wording. The new prebuilt preview is ready but not published because no Vercel CLI session/token is available in this environment. Continue using the existing public page and do not claim the wording change is live until it is deployed and verified.

## Live release recheck · December 25, 2026

Fresh CLI requests returned HTTP 200 for the Vercel page, its `/api/health` proxy and the Render API origin. The API still returns only `ok`, empty `missing` and `videoMissing` lists, and `canRender`/`canGenerateVideo` as true; it does not expose the merged provider-call guard's blocked-by-default readiness state. The deployed Vercel bundle still contains “Workspace temporarily offline” and does not contain the new “Sign-in is not open yet” copy. It does include the sample-reel link. This confirms the built preview and merged backend source have not reached the corresponding live deployments. No Render or Vercel CLI is installed, and no Render deploy hook/API key or Vercel token is present in the current shell. Keep hosted registration and provider calls closed; deployment and live guard verification remain outstanding.

## Hunch Accelerator product-flow update · December 25, 2026

The working tree now follows the public Hunch Accelerator self-serve flow: Shopify-style CSV import → one saved dynamic template → selected-SKU render and preview → human approval → Meta supplementary feed CSV → manual CSV refresh with changed-SKU detection. The feed uses `video[0].url`, preserves catalog item IDs, excludes unavailable items, and exposes approved MP4 links without requiring a Meta fetcher to hold a workspace cookie. A render creates stable, random feed tokens stored as hashes; exporting again rotates tokens for the same asset. Price or catalog changes reset previous approval.

`npm run build` passed for frontend and backend. A local isolated PGlite/FFmpeg walk-through imported two SKUs, changed one SKU, marked the other unpublished, rendered and approved the changed SKU, exported a CSV, then fetched its MP4 link with no cookie (HTTP 200, `video/mp4`, 321,197 bytes). FFprobe confirmed H.264 720×1280 at 12 seconds. This validates the local workflow and token route only. The output remains silent source-photo motion. Local feed URLs point to localhost and cannot be fetched by Meta; these changes are not deployed to the public site or hosted API. The image used for this smoke run was the existing illustrative sample poster, so its embedded sample labels overlapped the template text; use a clean product image for the next visual-quality pass.


### Demo asset refresh · December 25, 2026

Regenerated `frontend/public/sample-reel.mp4` with the clean single-template product-card demo. `npm run demo:reel` succeeded; FFprobe reports H.264, 720×1280, 25 fps and 12 seconds, silent. This replaces the earlier sample image with embedded labels that overlapped the template card. `npm run build` also passed for frontend and backend. The refreshed asset was published to the production Vercel domain in deployment dpl_3t3cHmxjcL1HetzUQdfEaGu4g8ET.
## Production state recheck · December 25, 2026

The existing Vercel domain and sample MP4 return HTTP 200. The existing Render API health route also returned HTTP 200, but this is not proof of the new catalog-template code. Anonymous `/api/me` returned 401 and `/api/register` returned 403, so hosted sign-up is closed. PR #4 merged the deterministic FFmpeg template flow, built-in sample catalog, product artwork and Render Blueprint settings into GitHub main. The live Render service still needs a Blueprint sync and workflow verification; do not invite merchants to render until a fresh production registration, sample render, approval, feed download and unauthenticated MP4 fetch all pass.

## Production preview refresh · December 25, 2026

Vercel deployment `dpl_DKZVU1UAhLxi5RKDCQDyPNjyn6H1` is READY at `https://catalog-to-reels.vercel.app/`. Anonymous checks returned HTTP 200 for the landing page, MP4 sample, and new synthetic product art. The deployed frontend keeps `VITE_WORKSPACE_ENABLED=false` because the Render API still responds 403 to registration. This deployment refreshes the sample assets and truthful preview copy; it does not make the hosted workflow interactive. Backend PR #4 and UI asset PR #5 are merged to GitHub main. No Render API key, deploy hook, or browser-dashboard session is available in this environment to sync the Blueprint. The production release gate remains open.

## Production release check · December 25, 2026

Merged PR #7 (`01a6c49`, 30 fps output) and deployed Vercel production deployment `dpl_9YVJtwutU4BurQ8qBNbHMTrAsKRk` to `https://catalog-to-reels.vercel.app/`. At this earlier check, registration returned 403 and the service was on an old Render commit. A provisioned production demo account and the full workflow were verified in the later release check below.

## Hosted workspace release · December 25, 2026

PR #9 enabled production sign-in while keeping public registration hidden. Vercel deployment `dpl_4zFEb1RhMBvovuWjpXZUcQWzNqwQ` is READY at `https://catalog-to-reels.vercel.app/`. The Render service was switched from `codex/provider-400-hotfix` to `main` and deployed commit `b3235f4` in deployment `dep-dcn901avcj2c73cvks80`. `/api/health` reports `LIVE_PROVIDER_CALLS_ENABLED` missing, `canRender:false`, and `canRegister:false`; deterministic catalog-template rendering remains available without model/provider calls.

Authenticated production checks through the Vercel proxy returned 200 for login, dashboard, and logout. The demo workspace has the pre-existing catalog and reel data. A synthetic three-product FORMÉ catalog was imported, a single template saved, and one explicit-template batch rendered all three SKUs. Each completed reel reported zero provider-call records. All three reels were approved; the Meta supplementary feed returned 200 and contained five approved products (two pre-existing plus the three new sample products). All five public `video[0].url` links returned HTTP 200 `video/mp4` and began streaming bytes without a workspace cookie. This verifies the current production path: sign in → import catalog → save template → render → approve → export feed. Public registration and AI/video providers remain disabled. Free-tier Render processing is sequential and can take a few minutes for three products.

## Instant Studio public release · December 27, 2026

This release adds the zero-login Instant Studio, the Hunch-style landing page and the public lead/hosting routes. The legacy authenticated workspace, workers and provider settings are unchanged and still gated by their existing flags.

**What is new**

- Frontend: `#/` landing page and `#/studio` Instant Studio (catalog → template → browser render → review → publish/export), the Get Custom Catalog Audit modal, and real client-side rendering at 1080×1920 / 1080×1350, 30 fps H.264/AAC MP4. New frontend libs: `frontend/src/lib/{catalog,templates,renderer,audio,recorder,storage,export,studio-api,persist}.ts`; new UI in `frontend/src/ui/`; styles in `frontend/src/style.css` and `frontend/src/studio.css`; fonts bundled from `@fontsource-variable/archivo`, `@fontsource-variable/inter` and `@fontsource/instrument-serif`.
- Backend: `backend/src/public.ts` (SSRF-guarded fetch on `node:https` with browser navigation headers and streaming cap, Shopify/CSV normalizers, image proxy, render hosting) and routes `POST /api/leads`, `POST /api/public/catalog/import-url`, `GET /api/public/image`, `POST /api/public/renders`, `GET /api/public/render/:token`. Schema adds `leads` and `public_renders`. `GET /api/health` adds `capabilities.publicStudio` and release tag `2026-12-27-public-studio`.
- Docs: `docs/hunch-gap-analysis.md`, this section, README Instant Studio section and the Impact log entry.

**Local verification already done (dev machine)**

- `npm test` → 27/27 pass (includes 4 public-route tests). `npx tsc -p frontend/tsconfig.json --noEmit` and `npx tsc -p backend/tsconfig.json --noEmit` clean. `npm run build -w frontend` passes (≈371 kB JS / 63 kB CSS, 114 kB JS gzip).
- Chrome E2E against Vite `:5173` + API `:3000`: landing page renders with no broken images; 8-product demo catalog; URL import of `https://www.beardbrand.com` returned 24 live products; CSV upload and paste CSV paths parse, skip invalid rows with a message, and proxy external images; 9:16 8s and 4:5 6s renders recorded at 1080×1920 and 1080×1350; `ffprobe` on a downloaded MP4 reports H.264 Baseline + AAC-LC, 48 kHz stereo, 8.16 s, ≈3.51 Mb/s, `yuv420p`.
- Approve → persist across reload, Publish → public URL served with `video/mp4`; export stage stats/table/actions and local-HTTP feed warning verified; Meta feed CSV logic covered by a local check (latest approved render per SKU, HTTPS `video[0].url`, HTTPS `image_link`).
- Lead capture verified both paths: API up (`POST /api/leads` → 200, reference `GR-…`) and API down (queued in `localStorage` under `catalog-reels:lead-queue`, reference `LOCAL-…`).

**Deploy steps**

```powershell
# 1) merge/push to main — Render auto-deploys the backend from main
# 2) confirm the Render health shape exposes capabilities.publicStudio
Invoke-WebRequest -UseBasicParsing https://catalog-to-reels-api-us.onrender.com/api/health -TimeoutSec 60 | Select-Object -ExpandProperty Content
# 3) build and deploy the frontend prebuilt output
$env:VITE_WORKSPACE_ENABLED = "false"
$env:GRAPES_API_ORIGIN = "https://catalog-to-reels-api-us.onrender.com"
npm run build
npm run prepare:vercel
npx --yes vercel@latest deploy --prebuilt --prod
```

`prepare:vercel` only routes `/api/*` to Render and serves `static/` for the SPA (`^/$` → `/index.html`); the app uses hash routes so no extra rewrite is required.

**Production verification checklist**

1. `GET https://catalog-to-reels-api-us.onrender.com/api/health` returns 200 with `capabilities.publicStudio.enabled=true` and `release:"2026-12-27-public-studio"`. (The free Render instance may cold-start in up to ~60 s.)
2. `GET https://catalog-to-reels.vercel.app/api/health` returns the same shape through the Vercel proxy.
3. Landing page at `https://catalog-to-reels.vercel.app/` shows live previews, no broken images, working `#/studio` navigation.
4. Studio: render 1–3 reels, approve one, publish it and confirm the returned URL starts with `https://catalog-to-reels.vercel.app/api/public/render/` and serves `video/mp4` without cookies. On production the feed-ready row count increments because the hosted URL is HTTPS.
5. Submit the audit form; confirm a `GR-…` reference and a 200 on `POST /api/leads`.
6. URL import against a live Shopify store; if a store WAF returns 429, the UI suggests retrying or uploading a CSV. The demo catalog and CSV paths do not depend on external network access.
7. Never enable `VITE_WORKSPACE_ENABLED=true` for this release unless the legacy hosted workspace checks also pass.

**Known limits at release**

- Hosting public renders stores the file in Supabase Storage when the Render environment has storage configured, otherwise on local `MEDIA_DIR` disk (not durable on a free Render instance across redeploys). A free Render instance also sleeps between requests. Hosted video links are best-effort, not a CDN — re-publish a reel if its link stops resolving. The backend records the `public_renders` row in PostgreSQL either way.
- Render uploads are capped at 9 MB of video bytes (12 MB HTTP body limit); local publish of a ~3.4 MB MP4 took 5–6 s on the dev machine, so allow for cold starts and upload time on production.
- Browser video encoding is real-time and tab-visibility dependent, as with any `MediaRecorder` pipeline. (Superseded for Chrome/Edge on December 28, 2026 by the offline WebCodecs engine — see the next section.)
- No real customer lead has been acquired yet; the audit form is a conversion surface, not proof of demand.

## Instant Studio production verification · December 28, 2026

The release is live on both hosts and was verified through the public Vercel origin.

- **Render deploy.** After the initial push, Render was still serving `fb650a9` because the service had Auto-Deploy set to Off. A manual "Deploy latest commit" of `9dde435` from the Render dashboard produced deployment `dep-dcoso659fdbs739s406g` (status succeeded, 1m 19s). Auto-Deploy was then switched to **On Commit**; the next push (`cc6b3d6`) deployed automatically in 44.7s with trigger `Auto-Deploy`.
- **Health.** `GET https://catalog-to-reels.vercel.app/api/health` → `200 {"ok":true,"release":"2026-12-27-public-studio",...,"capabilities":{"publicStudio":true,"publicRenderHosting":true,"publicCatalogImport":true,"publicImageProxy":true,"leads":true,"mediaStorage":true}}` (`mediaStorage:true` means Render has Supabase Storage configured for hosted renders).
- **Frontend.** Vercel production deployment `https://catalog-to-reels-ot0cc674i-santhosh1.vercel.app` aliased to `https://catalog-to-reels.vercel.app` (bundle `index-ot7Ttz4M.js`). Landing page rendered with 0 console errors and 0 broken images in Chrome.
- **Catalog import + image proxy.** `POST /api/public/catalog/import-url` with `https://www.beardbrand.com` → 200, 24 products, 0 skipped; the studio UI imported all 24 with proxied thumbnails. `GET /api/public/image?url=<Shopify CDN image>` → 200 `image/avif`, 53,047 bytes, `Cross-Origin-Resource-Policy: cross-origin`.
- **Render + publish.** In the production studio, 3 reels rendered at 1080×1920, ~8.1 s, 2.9–3.0 MB H.264/AAC. One was approved and published: returned URL `https://catalog-to-reels.vercel.app/api/public/render/b47698cc6fd417df53b14aa9962a3b00eb68ce5e211904c7a547c7d999cc05bf`. An unauthenticated CLI GET returned 200 `video/mp4`, 3,075,914 bytes, `Cache-Control: public, max-age=31536000, immutable`; `ffprobe` reported H.264 Baseline 1080×1920 `yuv420p` at 30/1 fps, 8.136 s, ≈3.02 Mb/s, and AAC-LC 48 kHz stereo.
- **Feed export.** Step 4 showed 1 approved reel, 1 hosted, 1 feed-ready row. The downloaded `meta-catalog-video-feed-beardbrand.csv` contained the real product row: id `15302890226034`, title, description, `in stock`, `new`, `109.65 USD`, product link, HTTPS Shopify CDN `image_link`, brand `Beardbrand`, and `video[0].url` set to the published URL above.
- **Lead capture.** Submitting the production audit form returned `AUDIT REQUEST RECEIVED` with reference `GR-330082` (self-test lead `santhosh+prodselftest@catalog-to-reels.test`, 8 SKUs analyzed, 4 with offers, ~8 s estimated batch render). The lead is stored in the production `leads` table. This is a self-test, not a real external customer.
- **Fix shipped during verification (`cc6b3d6`).** After a page refresh, IndexedDB-restored renders for the loaded catalog now appear in step 3 as "Saved reels on this device" (previously they were only reachable in step 4), and the live job grid only renders when a batch exists. Verified in production after redeploy: 3 restored review cards, and publish succeeded.

## Deterministic 30 fps WebCodecs render + push transitions · December 28, 2026

Two creative-quality defects were found in the previous release by frame-by-frame inspection of the rendered MP4: reel playback averaged only ~13–30 fps with dropped frames (realtime `MediaRecorder`), and scene transitions were an alpha crossfade that ghosted overlapping titles, badges and buttons. Both were replaced.

**Renderer (`frontend/src/lib/renderer.ts`)**

- Scene windows (`hook` 0–0.30, `hero` 0.26–0.78, `cta` 0.74–1) now overlap in a short push window handled by `sceneState()`. The outgoing scene slides up by `-h·ease(t)` while the incoming scene rises from `+h·(1-ease(t))`; no alpha blending, no double-exposed layouts.
- Brand chip, scene counter and footer meta are painted once per frame in `drawFrameChrome()` after both scenes (scenes pass `chrome=false`), so chrome is never duplicated during a transition. The brand chip stays anchored with a translucent background-matched pill for legibility over sliding content; counter and footer fade out before swapping labels at the transition midpoint and fade back in on the incoming scene.
- Hero computes `badgeShowsDiscount` so the floating SAVE badge and the inline price-row SAVE pill never both render for the same discount.

**Encoder (`frontend/src/lib/recorder.ts`, `frontend/src/lib/audio.ts`, `mp4-muxer` 5.2.2 MIT)**

- Chrome/Edge now encode offline through WebCodecs: `OfflineAudioContext` renders the synthesized music bed at 48 kHz stereo to the exact reel duration; `AudioEncoder` encodes AAC-LC 128 kb/s; `VideoEncoder` encodes H.264 High profile (`avc1.640028` preferred, 9 Mb/s target, `latencyMode:'quality'`, `hardwareAcceleration:'prefer-software'`, `avc.format:'avc'`) from an offscreen 1080×1920 / 1080×1350 canvas at a fixed 30 fps timeline (240 frames for 8 s, keyframe every 2 s); `mp4-muxer` writes a fast-start MP4 in memory. Software encoding was chosen after the hardware encoder produced visible macroblocking on dark gradients during motion and full-range `yuvj420p`; the software path outputs limited-range `yuv420p` at 4.4–4.5 Mb/s actual.
- Real-time `MediaRecorder` capture remains as an automatic fallback when WebCodecs H.264/AAC is unavailable; the WebM fallback is unchanged. UI copy in the render stage and landing FAQ now reflects the offline encoder.

**Local verification**

- `npm test` → 27/27 pass; `npx tsc -p frontend/tsconfig.json --noEmit` clean; `npm run build -w frontend` → `index-BPJhd48C.js` (377.92 kB, 116.67 kB gzip) + `mp4-muxer-DfemXBDT.js` (31.42 kB, 9.23 kB gzip).
- Chrome (Vite dev): Volt Drop 9:16 8 s batch of 3 rendered in 10.6–11.5 s; Midnight 4:5 8 s batch in 10.4 s. `ffprobe` on a local 8 s Volt Drop MP4: H.264 High, 1080×1920, `yuv420p`, `color_range=tv`, 30/1 avg fps, **240 frames**, video 8.000 s / 4.40 Mb/s, AAC-LC 48 kHz stereo 128 kb/s 8.000 s, 4,532,021 bytes. Midnight 4:5: 1080×1350, 240 frames, 8.000 s, 2.74 Mb/s, 2.87 MB.
- Frame inspection at 2.10/2.16/2.20/2.24/2.28/2.32/2.38 s and 6.0–6.32 s confirmed: push transition with no title/badge ghosting, brand chip persistent, counter/footer swap only at the transition midpoint, single SAVE 15% badge, clean dark gradients (no macroblocks).

**Production verification**

- Vercel production deployment `https://catalog-to-reels-i71pyfp25-santhosh1.vercel.app` aliased to `https://catalog-to-reels.vercel.app`; served bundle `assets/index-BPJhd48C.js`; `/api/health` 200 with the same capabilities and release tag.
- In the production studio (Chrome), Volt Drop 9:16 8 s batch of 3 finished in **7.6 s**; each card reported 4.3–4.4 MB H.264 MP4 with AAC music bed. Tree Ranger was approved and published → `https://catalog-to-reels.vercel.app/api/public/render/9ac4e419ff46f27822729621e7a4f608e2fbd3abbf0392add699bad3d14d50b7`.
- Unauthenticated CLI GET of the hosted URL: 200 `video/mp4`, 4,532,645 bytes, `Cache-Control: public, max-age=31536000, immutable`, CORS for the app origin. `ffprobe`: H.264 High `avc1`, 1080×1920, `yuv420p` tv range, **30/1 avg fps**, **240 frames**, video 8.000 s / 4.40 Mb/s; AAC-LC 48 kHz stereo 128.6 kb/s, 8.000 s; container 8.000 s / 4.53 Mb/s. `ffmpeg volumedetect`: mean −17.3 dB, max −2.5 dB (real music bed present). Frames at 0.5/2.24/4.2/6.1/6.3/7.3 s confirmed clean push transitions, persistent chrome and intact CTA.
- Step 4 showed 2 approved, 2 hosted, 1 feed-ready (newest approved render per SKU enters the feed). Downloaded `meta-catalog-video-feed-beardbrand.csv` (551 bytes) has the Tree Ranger row with `video[0].url` set to the new `9ac4e419…` URL.

## Square 1:1 DPA format + price-row alignment fix · December 28, 2026

**Why:** Hunch's public sample DPAs are square (600×600) product-led creatives. We offered only 9:16 and 4:5, and frame-by-frame review of the new format exposed a price-row bug.

**Changes (`frontend/src/lib/renderer.ts`, `templates.ts`, `Studio.tsx`, `Landing.tsx`, `RenderStage.tsx`)**

- Added `1:1` → 1080×1080 "Square DPA" as a third delivery format alongside 9:16 and 4:5. Square reels use a horizontal product-left / copy-right composition in a 462 px product card so square catalog photos are never cropped; fullbleed templates (Volt Drop, Midnight) fill the canvas with the square photo and reflow hook, hero, price and CTA vertically for the shorter frame.
- **Fixed a transform-origin bug in `drawPriceRow`** that translated every price row right by its own start x (square hero prices landed off-canvas entirely; left-aligned 9:16/4:5 prices sat 84 px right of the headline). The scale-in pivot now subtracts the full pivot `(startX + total/2, baseline - size·0.36)`, so prices land flush with the title and animate around their own center.
- Benefit pills and dot lines now truncate at word boundaries with an ellipsis (`fitLabelWithEllipsis`, e.g. "Thoughtfully made…") instead of slicing mid-word.
- Updated landing hero metrics, feature copy, comparison row and render FAQ to include 1080×1080 1:1 square DPAs; render-stage notes now describe offline encoding instead of real-time recording.

**Local verification**

- `npx tsc -p frontend/tsconfig.json --noEmit` clean; `npm test` 27/27; production build `index-CZIZVq11.js` (379.63 kB, 117.24 kB gzip) + `mp4-muxer-DfemXBDT.js` + CSS 62.91 kB.
- Chrome (Vite dev): 1:1 8 s batches of 3 — Volt Drop 13.9 s, Editorial 14.7 s, Midnight 16.2 s. `ffprobe`: H.264 High 1080×1080 `yuv420p` tv range, 30/1 fps, 240 frames, 8.000 s, 2.72–3.73 Mb/s, AAC-LC 48 kHz stereo 8.000 s, 2.85–3.87 MB.
- Frames inspected for all three presets: no crop on square product photos, price row aligned with the title, single SAVE badge, clean push transitions and persistent brand chrome. 9:16 Volt Drop re-render confirmed the price row now starts at the same 84 px left margin as the headline.

**Production verification**

- Vercel production deployment `https://catalog-to-reels-3ghn66why-santhosh1.vercel.app` aliased to `https://catalog-to-reels.vercel.app`; served bundle `index-CZIZVq11.js`; `/api/health` 200. Landing page audit: 0 console errors, 0 broken images.
- In the production studio (Chrome), Editorial 1:1 8 s batch of 3 finished in **6.1 s**, each 1080×1080, 3.3–3.4 MB H.264 MP4 + AAC music bed. Bold Fortune was approved and published → `https://catalog-to-reels.vercel.app/api/public/render/b0e8ce27c2aac79b4ec4f81dfd0b454bbf36f3f128f651b678a0fc632d34fc74`.
- Unauthenticated CLI GET: 200 `video/mp4`, 3,582,834 bytes, `Cache-Control: public, max-age=31536000, immutable`. `ffprobe`: H.264 High, 1080×1080, `yuv420p` tv range, **30/1 fps**, **240 frames**, video 8.000 s / 3.45 Mb/s; AAC-LC 48 kHz stereo 8.000 s; `volumedetect` mean −19.3 dB / max −4.2 dB. Production frame at 5.2 s shows the square card layout, "NEW ARRIVAL" badge, title and `$119.85 $141 SAVE 15%` price row flush with the title.

## Bulk catalog batches: up to 12 SKUs, 3 parallel encoders · December 28, 2026

- **Gap:** the studio capped every batch at 3 SKUs, so a real catalog could only be rendered three products at a time; Hunch-style bulk creative production needs batch scale.
- **Changes (`catalog.ts`, `Studio.tsx`, `RenderStage.tsx`, `Landing.tsx`):** added `MAX_BATCH_SKUS = 12` and `RENDER_CONCURRENCY = 3`; products bar now shows "x of 12 slots selected" with **Top 3 offers**, **Select all N** and **Clear** actions; render runs a 3-worker pool (queue states shown per card: queued → rendering → done) so large batches never spawn 12 simultaneous encoders; job cards label `REEL 0N` dynamically; audit estimate uses the same concurrency math; render CTA estimate is `ceil(selected / 3) × duration`.
- **Local verification:** Chrome Vite dev, 8-SKU Volt Drop 9:16 8 s batch — finished in 60.0 s, max 3 rendering / 5 queued, all 8 MP4s saved (4.2–5.6 MB each), 0 errors. `npx tsc -p frontend/tsconfig.json --noEmit` clean.
- **Production verification:** deployed `catalog-to-reels-e30uxh8kn-santhosh1.vercel.app` → `catalog-to-reels.vercel.app` serving `index-DdKH3PM_.js`. In production Chrome, **Select all 8** → Volt Drop 9:16 → 8 reels finished in **19.9 s** (max 3 rendering / 5 queued, 8 done, 0 errors); review list shows 8 new H.264 MP4 records (1080×1920, 4.1–5.3 MB, AAC music bed each).

## Mobile landing nav + studio stepper fix · December 28, 2026

- **Found:** at 390 px the landing nav overflowed (`innerWidth` 445 px): the header "Get Custom Catalog Audit" button pushed the `.nav-toggle` hamburger to x=404–444, clipped by `overflow-x: hidden`, leaving no way to open the mobile menu.
- **Fix:** at ≤640 px the header audit button is hidden and the mobile menu gains full-width "Open studio" and "Get Custom Catalog Audit" buttons (`Landing.tsx`, `style.css`); `Studio.tsx` centers the active step tab in the horizontal stepper on every step change so steps 3–4 scroll into view on phones.
- **Verified:** local mobile emulation 390×844 — `innerWidth === scrollWidth === 390`, zero overflowing elements, hamburger visible at x=330–370 with working menu; studio step 2 active tab at 126–264, no overflow, 270 px preview. Production deployment `catalog-to-reels-gz4ltq31s-santhosh1.vercel.app` (bundle `index-DOiQ-lpB.js`, CSS `index-DG2Xa4nG.css`); live eval on the production mobile tab confirmed header CTA hidden, toggle at 330–370, menu buttons visible and no horizontal scroll.
