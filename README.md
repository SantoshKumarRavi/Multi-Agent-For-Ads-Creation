# Catalog to Reels Autopilot

Catalog-to-video workflow for Shopify products: **Connect catalog → Build one template → Preview and approve each SKU → Export a Meta supplementary feed**. The no-provider local path uses FFmpeg to make silent product-photo motion. It does not call AI or paid media services.

## Instant Studio (public, no login) · December 27, 2026

Open `/` for the public landing page and **Open the Instant Studio** (`#/studio`) for the zero-login, Hunch-caliber workspace. Everything runs in the browser with zero paid APIs and zero required accounts:

1. **Catalog** — starts with a real 8-product **Beardbrand** snapshot (pulled from live Shopify `products.json`, images bundled in `frontend/public/catalog/beardbrand/`), or import a public Shopify store URL, upload a CSV export (Shopify or generic `title, price, image_url`), or paste CSV. Pick up to 3 SKUs per batch.
2. **Template** — 5 presets (Volt Drop, Editorial, Midnight, Citrus Pop, Swiss Grid), live canvas preview, hook/benefit/CTA copy, offer badge, brand/accent colors, optional logo, 9:16 (1080×1920), 4:5 (1080×1350) or 1:1 square DPA (1080×1080), 6/8/10s, music toggle.
3. **Render & review** — encodes real H.264 High / AAC-LC MP4s on an exact 30 fps timeline using WebCodecs (`VideoEncoder` + `AudioEncoder`) with an `OfflineAudioContext`-synthesized music bed and fast-start `mp4-muxer` container (1080×1920 or 1080×1350, 6/8/10s, vertical push transitions, persistent brand chrome), with realtime `MediaRecorder` capture + WebM fallback on browsers without WebCodecs. Renders are saved in IndexedDB and survive refresh; approve, reject, download, publish or delete each reel.
4. **Publish & export** — publish approved reels to public HTTPS URLs, download approved MP4s, and download a Meta catalog feed CSV with `video[0].url` and `image_link` validation. The export table explains why any row is not feed-ready.

**Lead capture:** the **Get Custom Catalog Audit** modal computes a real client-side audit from the loaded catalog (SKU counts, discount depth, long titles, missing HTTPS image links, render estimate, prioritized findings), posts it with the lead to `POST /api/leads`, shows a `GR-XXXXXX` reference and queues locally (`catalog-reels:lead-queue`, reference `LOCAL-XXXXXX`) when the API is unreachable.

**Public backend routes (no cookies, per-IP throttled, SSRF-guarded, size-capped):** `POST /api/leads`, `POST /api/public/catalog/import-url`, `GET /api/public/image`, `POST /api/public/renders`, `GET /api/public/render/:token`. Data lives in the `leads` and `public_renders` tables. `GET /api/health` reports a `capabilities` block including `publicStudio`.

**Live:** this release is deployed at `https://catalog-to-reels.vercel.app/` with the public API on Render (`release: 2026-12-27-public-studio`, Supabase Storage enabled for hosted renders). Verified in production on December 28, 2026: 24-product live Shopify import, image proxy, browser-rendered 1080×1920 H.264/AAC reels, published public MP4 (ffprobe-checked), Meta feed CSV containing the real catalog row, and an audit lead stored with a `GR-` reference. See [production verification](docs/production-release.md#instant-studio-production-verification--december-28-2026).

For the benchmark and remaining gaps, see [the Hunch gap analysis](docs/hunch-gap-analysis.md). Release steps and the production verification checklist are in [the production release guide](docs/production-release.md); the measured outcomes are in [Impact/2026-12-27-instant-studio-public-launch.md](Impact/2026-12-27-instant-studio-public-launch.md).

To run the studio locally against a development API (from the repo root, in two terminals):

```powershell
# terminal 1 — API on http://127.0.0.1:3000 (no Supabase required for the public routes)
cd backend; $env:PORT='3000'; $env:WORKER_ENABLED='false'; $env:NODE_ENV='development'; npx tsx src/main.ts
# terminal 2 — Vite dev server on http://localhost:5173 (proxies /api to :3000)
npm run dev -w frontend
```

## Current status

The product flow now imports a Shopify-style CSV, stores a reusable brand template, refreshes an existing catalog by stable item ID, reports changed and unavailable SKUs, and renders one reviewable MP4 per selected SKU. The feed export uses Meta's `video[0].url` field and includes only approved, available products. See [the Hunch Accelerator product reference](marketing/market-analysis-2026-12-25.md).

The production site has a synthetic walkthrough and a silent sample reel. The active catalog-template workflow also has a built-in sample catalog with original product artwork. Its hosted render path uses deterministic FFmpeg and does not call AI or paid media providers. The backend release still needs the Render Blueprint sync before public sign-up and real catalog runs are available; see the [production release guide](docs/production-release.md).

`npm test` uses fake providers for failure and recovery scenarios. Provider-specific smoke tests and the live batch were also run. A process-kill test while an external request is in flight and the requested screen recording are still outstanding.

## Quick start

The signed-out start screen includes a no-login walkthrough and sample reel. After the hosted backend release, create a free workspace to run the sample catalog or upload a Shopify CSV through template, approval, and feed export.

Requirements are Node.js 22 or newer and FFmpeg with `ffmpeg`, `ffprobe`, libx264 and libass on PATH. Run the following from the project root in PowerShell.

For the existing Vercel frontend release path, see [the production release guide](docs/production-release.md). A frontend-only deployment does not start a render or change provider settings.

For Windows FFmpeg installation, PATH setup, and verification steps, see [FFmpeg and FFprobe setup](docs/ffmpeg-setup.md).

```powershell
npm run setup
npm run doctor
npm start
```

Open http://127.0.0.1:3000, register a local brand, upload a Shopify product CSV, select SKUs, save one template, render, approve, and export the feed. `npm run setup` installs dependencies and builds both applications. `npm start` serves the built interface and API together. For hot reload, use `npm run dev` and open http://localhost:5173. The API listens only on the local machine.

For the no-cloud-cost local workflow, copy `backend/.env.example` to `backend/.env`, then run the following in PowerShell. It uses persistent PGlite and local files, renders source-photo motion with FFmpeg, and makes no AI, voice, transcription, or hosted-storage calls. Keep the API bound to `127.0.0.1`; this is a single-machine workspace. Product and logo image URLs must be public HTTPS so the renderer can fetch them. Locally exported feed URLs point back to that machine and are for preview only; Meta needs a publicly hosted API and media endpoint.

```powershell
$env:LOCAL_DEMO_MODE = "true"
$env:VITE_WORKSPACE_ENABLED = "true"
npm run setup
npm run doctor
npm start
```

The local workspace is at http://127.0.0.1:3000. Set `VITE_WORKSPACE_ENABLED=true` in the production frontend build only when the Render service has synced the Hunch template renderer and public registration settings.

On Windows, run `npm run setup:piper` and configure `PIPER_EXECUTABLE` and `PIPER_MODEL_PATH` for local narration. Run `npm run seed` to create ten test accounts. Their generated credentials are written to `backend/.env` under `TEST_USER_A_*` through `TEST_USER_J_*`. Existing accounts and passwords are preserved on repeated runs. Each account has its own brand workspace.

In development and test environments, signed-in users can enable **Enable admin editing for testing** on **Budget & quota** to change the shared video cap and their own brand cap. Changes preserve consumed usage and existing reservations. Shared-limit changes apply to every brand using this provider account. Production workspace users have read-only access to limits.

The importer accepts Shopify columns such as `Handle`, `Title`, `Variant SKU`, `Variant Price`, `Variant Compare At Price`, `Variant Inventory Qty`, `Published`, `Status`, and `Image Src`, plus generic `id,title,price,image_url,currency,tags,compare_at_price,created_at,description` columns. Use an `id` or `Catalog ID` column when the existing Meta catalog item ID differs from the SKU. Product images must be public HTTPS URLs. A preview render includes up to three available SKUs.

## Provider configuration

### Manual agent model selection

Open **Catalog → Models** before starting a batch. Choose a model for Planner, Director (including shot revisions), Budget, and Visual critic. The application stores the choices on the batch so worker restarts and retries keep the original selection. Existing batches without a selection continue to use the configured Gemini default.

Set `OPENROUTER_ENABLED=true` and configure a server-only `OPENROUTER_API_KEY` to add compatible GPT and other OpenRouter models to the searchable list. The catalog filters for structured output, and the critic also requires image input. The availability and cost of individual models depend on OpenRouter. Use an OpenRouter key with a credit limit. Existing application video quotas cover Hugging Face generation and do not cap OpenRouter spending. Both `LIVE_PROVIDER_CALLS_ENABLED=true` and `FREE_TIER_CONFIRMED=true` are required before cloud calls can run; neither flag guarantees that calls are free. Narration, captions and image-to-video still use the server-configured media engines shown in the picker.

### Existing media and Gemini setup

**Video engines.** In **Catalog → Models**, choose source-photo motion, the configured Hugging Face Space, or a hosted model. Enable Kling or Veo with `FAL_ENABLED=true` and a server-only `FAL_KEY`. `I2V_MAX_SECONDS` must allow at least 5 seconds for Kling 3.0 Pro or 6 for Veo 3.1 Fast. fal bills separately from application credits and Hugging Face quota. The worker saves the provider request ID so it can resume checking the same request. If acceptance is unknown, the request requires reconciliation. Hugging Face ZeroGPU exhaustion is checked before new submissions when its API returns a current balance.

**Catalog and sync.** Re-upload a Shopify CSV to the selected catalog. Matching IDs are updated in place; changed available SKUs are reported for re-render, and missing, archived, unpublished, or sold-out rows are marked unavailable and omitted from the feed.

1. `GEMINI_API_KEY` and `GEMINI_MODEL` enable the four agent roles. Check model access and account limits first.
2. `GROQ_API_KEY` and `GROQ_WHISPER_MODEL` enable word timestamps. For narration set `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID`, or select `TTS_PROVIDER=piper` and configure `PIPER_EXECUTABLE` and `PIPER_MODEL_PATH`.
3. `Saravutw/WAN2.2_I2V_LIGHTNING_4-8step_custom` is configured with `/generate_video`, a numeric frame-rate choice of 16, 3.5 seconds and four steps. Two earlier operator image-conditioned clips were accepted by the vision critic. That does not certify current provider quota or account billing. Availability and quota can change. The Space's “Safe Mode” controls GPU allocation, and was disabled for that run.
4. `amisima/Wan_2.2_I2V_Studio` also supports image-to-video. An earlier note incorrectly called it text-only. It was not used for this batch.
5. The special strings `$image`, `$prompt` and `$seed` are substituted in the named-argument object `HF_INPUT_TEMPLATE`. `HF_OUTPUT_PATH=[0]` selects the generated video from the first return value. Verify these fields again if you change Spaces. `I2V_MAX_SECONDS` and the per-call credit count are application-side upper bounds. They do not reserve or report Hugging Face GPU seconds.
6. `HF_SCHEMA_VERIFIED=true` records that the selected Space's published endpoint, inputs, outputs and duration limits were inspected. A current hosted customer smoke test is still outstanding. Keep `LIVE_PROVIDER_CALLS_ENABLED=false` and `FREE_TIER_CONFIRMED=false` by default. To use cloud agents or media providers, set both to `true` only after checking the actual provider account tiers, current free allowances and usage limits. These switches do not verify account status or prevent provider billing. Keep `PUBLIC_REGISTRATION_ENABLED=false` until you are ready to support new hosted tenants and their usage.

The dashboard shows configured video-second and per-call credit caps, plus Hugging Face's provider-reported GPU seconds and runs when available. Gemini and Groq remaining quotas are marked unavailable. GPU runtime seconds, generated-video seconds and app credits are distinct units. Either provider switch being `false` blocks cloud calls. Both switches being `true` enables them but cannot change a provider account plan or prevent billing. Unknown provider costs remain unreported in the audit log instead of being recorded as zero. Existing budget rows preserve usage on restart, so editing `.env` does not reset them.

## Supabase database setup

Hosted mode requires cloud PostgreSQL; it never silently falls back to embedded storage. For local use, `LOCAL_DEMO_MODE=true` explicitly selects persistent PGlite instead and disables hosted media storage and provider calls. In hosted mode, `DATABASE_URL` in your local `.env` is the Supabase session-pooler URI. The app creates a private `grapes` database schema on first connection and runs its idempotent schema initialization. You do not need to create tables in the Supabase SQL Editor or set up Supabase Auth. The app uses its own login records, and only the backend database connection can access them. The schema initialization revokes access to its tables from the Supabase `anon` and `authenticated` roles.

Node refused the pooler's certificate chain on this computer until a trusted database CA is configured. Keep TLS certificate verification enabled. In the Supabase dashboard:

1. Open the Grapes project, then **Database → Settings → SSL Configuration**.
2. Download the database certificate (`prod-ca-2021.crt`). This downloads the public certificate, not a password or API key.
3. Save it as `E:\grapes\catalog-to-reels\backend\certs\prod-ca-2021.crt`, which is already ignored by Git.
4. Keep `DATABASE_SSL_CA_FILE=./certs/prod-ca-2021.crt` in `backend/.env`. Paths are resolved from the backend workspace.
5. From `E:\grapes\catalog-to-reels`, run `npm run doctor`. It checks the Supabase TLS connection using the certificate, verifies database identity, and reports whether the private application schema exists. It does not print the connection URI or change the database.
6. Run `npm start`. On its first successful DB connection, the backend creates the private `grapes` schema and required tables. The doctor can then confirm that schema is initialized.

No SQL editor action is required. Do not turn off certificate validation if the check fails. If the CA file is present but the connection still fails, give me the non-secret error code from `npm run doctor`. The Supabase CLI is available with `npx supabase`, but it is not authenticated in this workspace. CLI account management needs a Supabase personal access token. Create one in your Supabase account settings, then run `npx supabase login` locally and enter the token at its prompt. Do not paste that token here. CLI authentication is optional for this backend's PostgreSQL connection.

Supabase PostgreSQL stores app metadata, and a private Supabase Storage bucket stores product photos, generated clips, composed shots and finished reels. Set `SUPABASE_URL` and the server-only `SUPABASE_SECRET_KEY` in `backend/.env`. `SUPABASE_PUBLISHABLE_KEY` is intended for public clients and is not used for private backend storage access. The backend creates/verifies the private bucket named by `SUPABASE_STORAGE_BUCKET` (default `grapes-media`) and migrates available existing asset records at startup. Authenticated app routes stream cloud files after checking the signed-in tenant. FFmpeg uses `%TEMP%/grapes-media` as a working cache. `MEDIA_DIR` is only used for local fallback when Supabase Storage is not configured.

## Worker and media settings

**Container deployment.** Build with `docker build -t grapes:local .`. Use the same image with `PROCESS_ROLE=web` and `PROCESS_ROLE=worker`, or run both workloads together with `PROCESS_ROLE=all`. For split services, configure the same PostgreSQL database and private Supabase Storage bucket. Set `FRONTEND_URL` to the external HTTPS origin. Mount the database CA when configured and inject credentials from the host's secret store. The Linux image installs FFmpeg and defaults to ElevenLabs, with `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID` required for cloud narration. Azure Pipelines configuration is included for build, test and container build.

`const worker = new Worker(db, config, graph)` creates a background queue consumer inside the NestJS backend process. It is not a separate machine or Node.js worker thread. When `WORKER_ENABLED=true`, it polls PostgreSQL for queued work, claims jobs transactionally, runs the LangGraph workflow and writes the result back to the database. The lock lease lets another process resume a job after a backend crash. Finished shot files are reused during graph replay. `WORKER_CONCURRENCY` controls how many product jobs this backend runs at once. The database still gates video calls independently. Set `WORKER_ENABLED=false` to leave the API up while pausing queue processing.

Shot progress and timestamped events are saved in PostgreSQL. The app surfaces planning, budget, Hugging Face generation, download, identity review, voice, captions, composition and finalization stages while work runs. A product reviewer can inspect original generated clips and finished shots, see the critic result, and start a fresh Hugging Face hero version with a direct movement instruction. A saved Hugging Face result URL lets the app retry a download without submitting another generation.

## Architecture

```mermaid
flowchart TD
  UI[React dashboard] --> API[NestJS API and session authentication]
  API --> DB[(PostgreSQL jobs, assets, budgets, call logs)]
  API --> Catalog[mock.shop or CSV importer]
  DB --> Worker[Durable worker claims jobs]
  Worker --> Graph[LangGraph workflow]
  Graph --> Planner[LangChain Planner]
  Graph --> Director[LangChain Director]
  Graph --> Budget[LangChain Budget agent]
  Budget --> Gate[Transactional shared budget gate]
  Gate --> Video[Hugging Face image-to-video]
  Video --> Critic[LangChain vision Critic]
  Critic --> Media[FFmpeg, voice and word captions]
  Graph --> Media
  Media --> DB
  DB --> Review[Review queue and shot redo]
```

The older hosted backend still contains its multi-agent and three-shot workflow for compatibility with prior runs. It is not the active product flow. The local catalog-video flow uses one reusable template and deterministic FFmpeg rendering.

The legacy hosted workflow stores job, shot, provider and retry state in PostgreSQL. The active local flow stores catalog, template, SKU render, review and feed-link state in PGlite and local files. Local render/export requests do not call model providers.

The product videos are silent source-photo motion. Audio, voice and AI generation are outside the active product scope.

## Verification

For bounded agent delegation, persistent LangGraph checkpoints, Jaeger traces, Prometheus/Grafana runtime SLOs, alert rules, and the visual-identity evaluation/release gate, see [AI evaluation and production observability](docs/ai-evals-observability.md).

For the role-by-role implementation audit, measured critic evaluation results, release decision, and current limitations, see [Impact/2026-12-07-role-requirements-audit.md](Impact/2026-12-07-role-requirements-audit.md).

```powershell
npm test
npm audit --omit=dev
```

The automated checks exercise session-derived brand isolation, duplicate batch submission, concurrent budget reservations, bounded 429 retries, ambiguous provider results, graph replay with an interrupted shot, media-directory relocation, and local FFmpeg video/caption composition. Automated tests use an in-memory test database. The doctor checks the actual Supabase connection. The media composition test uses a synthetic image, voice signal and fixed word timings.

For real acceptance, configure providers, import a catalog, and run a batch. Inspect every source image and generated shot, review the persisted provider logs and reservations, play and download all five reels, and verify at least two separate reels contain an accepted real image-to-video shot. Create a known changed-product example and confirm the actual vision critic flags it. Exercise a shot redo and verify the other two asset IDs stay unchanged. Capture the requested screen recording and test output. Do not describe a fallback motion shot as generated video.

## Product priorities

1. Deploy the current catalog/template/review/feed flow and verify it against the public API before inviting merchants.
2. Run a hosted feed test with three owned product images and verify Meta can fetch each `video[0].url` without a login.
3. Check item-ID matching, price/discount formatting and unavailable-product removal with a merchant Shopify export.
4. Measure preview completion, approval rate and refresh time before discussing paid pilots or catalog-size pricing.

The current local mode is single-machine and its feed links are not public. The Vercel and Render deployments have not picked up these source changes. Direct campaign publishing, scheduled Shopify sync and paid generation are not part of v1.
