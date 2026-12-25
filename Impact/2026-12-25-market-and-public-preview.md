# 2026-12-25 · Market research and public first-run preview

## What changed

Reworked the signed-out first screen to explain the catalog-first product flow and show an illustrative product/storyboard preview. Added a silent local-rendered 12-second MP4 from original vector art, labeled synthetic and not AI or customer output. It makes no provider call. Production users now see offline access and an X updates link; local development keeps workspace registration. Added a competitor and X listening note plus a seven-day X content bank with a reply policy focused on relevant, useful participation.

## Why

The live hosted app opened directly at sign-in. That left visitors without an account unable to understand what the product does. X profile inspection showed 0 followers and 5 posts at the time of research. A no-login walkthrough makes the value legible without spending generation quota; a small account should prioritize customer conversations over repeated promotional replies.

## Market findings

- Creatify and Tagshop compete on URL-to-video, avatars and ad-production breadth. Their official pages show paid credit-based plans with different annual and monthly rates. Pippit's official tool page describes free and paid availability, but did not expose a stable numeric price in the checked page.
- X search was a small qualitative sample, not a representative survey. Posts surfaced vendor promotion and a third-party claim about credits consumed on failed renders, hidden caps and renewals. These are validation leads, not verified review statistics.
- Proposed wedge: catalog-level batches, explicit shot status and fallback labels, product-identity/claim checks, human review, and clear cost per kept output. Validate with merchant interviews and a controlled quality/cost bake-off before claiming parity or savings.

Research sources and checked date are in [market-analysis-2026-12-25.md](../marketing/market-analysis-2026-12-25.md). Draft X content and outreach guardrails are in [x-launch-week.md](../marketing/x-launch-week.md).

## Verification

- After restoring the interrupted npm installation with `npm ci`, `npm run build` passed for frontend TypeScript/Vite and backend TypeScript.
- Opened the compiled frontend in Chrome production-preview mode and confirmed the workflow preview, no-provider-call statement, invite-only access message, X link, and sign-in controls render without a registration control.
- Repacked the latest frontend build into `.vercel/output` using `npm run prepare:vercel` and the existing Oregon API proxy origin.
- No live model or video provider was called.
- Published and re-opened the [build-in-public post on X](https://x.com/Santhoshbuilds/status/2136402663361380603). It links to the existing repository and asks ecommerce teams about their biggest product-video bottleneck. X surfaced an account-discovery notice that visibility may be limited until the account engages more; the post showed 1 view at the time of verification.
- Published a second [live-preview post](https://x.com/Santhoshbuilds/status/2136409046509146452), linking the deployed preview and asking store owners what they need before trying it.
- Created a local daily heartbeat to check feedback, product progress and market changes, with guardrails against paid provider usage and repetitive promotion. It is device-only and will run in Scheduled on this device.
- Production frontend deployed successfully to `https://catalog-to-reels.vercel.app/`; Chrome confirmed the illustrative catalog → storyboard → review flow and invite-only note. Deployment: https://vercel.com/santhosh1/catalog-to-reels/CpBRhPnLEU3HHCPeRuufM3jyRrLV.
- Updated the public walkthrough to let visitors switch between sample catalog, storyboard, and human-review states. Sign-in errors now handle offline and non-JSON responses with a clear service message instead of a JSON parser exception.
- Rebuilt successfully with `npm run build` (Vite frontend and backend TypeScript). Deployed frontend-only production deployment `dpl_2yegA6WVn1KCfG3exhuioM1GiJbj`; Vercel reports `READY` and the `catalog-to-reels.vercel.app` alias is live. Production browser verification confirmed the catalog, storyboard, and review tabs switch to their matching sample content, the offline status is visible, and registration is not offered in production.
- The configured project host `vtztzxiflqxhhokxsupg.supabase.co` returned NXDOMAIN through the device resolver and Google Public DNS while `supabase.com` resolved. A later local audit superseded the earlier assumption that no connection URI existed: `backend/.env` has a configured pooler URI and CA certificate, but a read-only doctor query gets `XX000 FATAL (ENOTFOUND) tenant/user postgres.<project-ref> not found`. The account dashboard redirects to sign-in, so the active Supabase project reference cannot be checked here.
- Production now hides the sign-in form while `VITE_WORKSPACE_ENABLED=false` and shows a temporary offline message. Local development keeps its login/register path. Re-enable production login only after the DB URL is recovered and backend health plus account reads pass.
- Source-release audit: this checkout is `codex/grapes-interview-productization` at `381c6f1`, with uncommitted backend changes. The Render API dashboard showed it deployed from `codex/provider-400-hotfix` at `19fd569`; the current remote branch head is `fd060da`. The frontend-only Vercel release does not ship these backend changes. Backend recovery therefore needs both the valid Supabase project connection and a reviewed backend release to the Render service.

## Remaining limits

- `/api/health` did not recover after a 90-second probe. Render dashboard inspection shows the Oregon API is on its free instance. Its app logs show repeated restarts caused by `ENOTFOUND` for the configured Supabase pooler tenant; the Supabase project hostname also returns NXDOMAIN. The exact account-side cause is not established. The signed-in workspace and generation paths are therefore unavailable/unverified.
- No database, provider, billing, or worker settings were changed. Restore the correct database host/configuration from the existing Supabase project before testing login; then verify API health and account/workflow reads. Do not run a generation batch until those checks pass and free provider allowances are confirmed.
- The walkthrough and MP4 use illustrative sample data. The hosted workspace still needs the Supabase connection restored and a provisioned account to run the product.
- No customer interviews, competitor output bake-off, or pricing validation were performed. Free-tier provider availability does not establish a zero-cost or reliable production service.

## Public sample reel follow-up

- Added `scripts/create-demo-reel.mjs` and `npm run demo:reel`. It creates three original vector scenes, applies local still-photo motion with FFmpeg, and writes a silent 720×1280 H.264 MP4 plus poster. The checked file is 12.00 seconds and about 543 KB.
- Embedded the sample player in the Review stage and labeled its synthetic catalog, local render method, and lack of AI/customer provenance.
- `npm run build` passed for frontend and backend TypeScript. `ffprobe` confirmed H.264, 720×1280, 12 seconds.
- Published frontend-only deployment `dpl_AzAP8s9TW4iZTeGBZHzmcdUkTuKE`, state READY, aliased to `https://catalog-to-reels.vercel.app/`. Chrome confirmed the updated walkthrough copy, Review-stage player, sample caption, and offline workspace notice.
- No model, paid service, database, backend, or X posting was used for this release.
- Corrected two invalid-encoding separators in the Review-stage sample caption. Frontend TypeScript/Vite build passed, the new frontend-only Vercel deployment `dpl_FWWSnCn1xMraxxQFt7vxEq65DNww` reports READY, and Chrome confirmed the readable caption and started the video player.
- Competitive-gap change: manual product selection now supports ten products per batch, matching the competitor's advertised batch scale; automatic planning stays at five and the UI notes larger batches use more provider quota. Added API integration coverage for accepting ten and rejecting eleven. `npm test` passed all 22 tests. This backend change is local only: the hosted backend remains unavailable and runs a different source branch, so the production UI was not changed to advertise this limit.
- Ran the existing backend fake-provider test suite (`npm test`): all 22 tests passed in 36 seconds. This verifies local code paths but does not substitute for hosted sign-in, database, or provider checks.
- Rechecked the hosted dependencies on this turn: the Render `/api/health` request timed out after 30 seconds, and the Supabase project dashboard redirected to sign-in. The correct database URI remains unavailable in the workspace.
- Corrected release diagnosis after a read-only `npm run doctor`: the configured pooler endpoint resolves, but Supabase rejects the embedded project tenant/user as unknown; the project API host itself still does not resolve. No credentials or database contents were changed.
- Improved `npm run doctor` to report a credential-redacted PostgreSQL server message alongside the error code. Re-ran it and confirmed it reports `(ENOTFOUND) tenant/user ... not found` without printing the connection URI. `npm run build` passed.
- Updated the existing daily growth heartbeat in place and verified its local automation file remains ACTIVE. It now continues independent free work during external blockers instead of stopping when production credentials or approval are unavailable.
- Added an accessible **Download sample reel** link to the Review stage. Frontend build passed; Vercel deployment `dpl_8XFuCQ8WPEx4EeWfnYZnQWRCUzvC` reports READY, Chrome confirmed the link in the live walkthrough, and an HTTP HEAD request returned `200 OK`, `video/mp4`, 542,861 bytes.

## Anonymous product feedback loop

- Published a four-question Google Form for ecommerce merchants and creators. Responder access is set to anyone with the link, and settings do not collect email addresses or require a Google sign-in.
- Added a link from the public sample walkthrough with a note that no email is requested. The form asks about workflow friction, weekly video volume, and what would make creation easier; it warns respondents not to share personal or confidential details.
- Responses are research input only. No customer demand or product-market fit is claimed until real responses arrive.

- Released the feedback link in the public Vercel walkthrough: deployment dpl_HgwmKaSMd7KrQAnKgBBG95TSCz6k is READY at https://catalog-to-reels.vercel.app/. HTTP GET checks returned 200 for both the demo and the public responder form.


## Free local workflow

- Added opt-in LOCAL_DEMO_MODE=true with persistent local PGlite, local media storage, deterministic catalog-grounded shot plans, source-photo motion, and silent catalog text overlays. Local mode skips hosted storage and all AI, video, voice, and transcription providers, even when provider credentials are present. It is rejected in production environment mode.
- Updated the authenticated workspace labels and model setup copy so local silent outputs are not described as AI-generated or as a live hosted service. Local use must bind to 127.0.0.1; the public Vercel bundle remains the sample-only configuration.
- Verification: 
pm run build passed; 
pm run doctor reported the local DB and FFmpeg/FFprobe; local workflow generated one synthetic 12-second H.264 720×1280 reel with three source-photo-motion shots and zero AI calls. A backend restart retained the account and finished reel. This is a functional local render, not a hosted or AI-video benchmark.
- Updated competitor notes: Photoroom's official price page shows video ads/product video on Max and Ultra tiers; sampled Trustpilot/Product Hunt feedback includes credit-use, failed render, control and support complaints but is not representative. X still yielded no attributable customer response to our two launch posts. See [market analysis](../marketing/market-analysis-2026-12-25.md).

- Started the local no-provider workspace on http://127.0.0.1:3000 for review. The root page and JS asset returned HTTP 200; /api/health reports canRender=true and canGenerateVideo=false. It is bound to localhost only.

