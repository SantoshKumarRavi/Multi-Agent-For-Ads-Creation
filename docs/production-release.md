# Production release from the feature branch

Release from `codex/catalog-to-reels-feature-upgrades`, the head of PR #1. The Vercel production deployment is independent of merging the PR.

## Architecture

Vercel serves the Vite build and forwards `/api` requests to a long-running Docker backend over HTTPS. This preserves the browser's same-origin session and media routes. Run the existing Docker image with `PROCESS_ROLE=all` on a host that keeps the queue worker alive. Use the same feature commit for both components.

For the supervised demo, `render.yaml` defines a single free Docker web service running the API and worker with concurrency 1. Select the feature branch when importing the Blueprint. Render's Free service can sleep when idle, pausing queue progress, so use an always-on service for unattended rendering. The frontend project is `catalog-to-reels` in the `santhosh1` Vercel workspace.

## Release steps

1. Deploy the feature commit's Docker image to the chosen backend host. In its secret store, configure the PostgreSQL session-pooler URL, private media storage, agent provider, narration, and transcription settings from `backend/.env.example`. Set `HOST=0.0.0.0`, `WORKER_ENABLED=true`, and `FRONTEND_URL` to the Vercel production origin. Verify account limits before enabling cloud calls. Limit demo access before exposing provider-backed rendering publicly.
2. Verify the backend at `/api/health`. A response with `readiness.canRender=true` means the required settings are present. Verify actual provider behavior with a controlled render.
3. In the feature checkout, run `npm ci`, `npm run build`, and `npm test`. Link the intended Vercel project with `npx vercel link` after signing in. Set `GRAPES_API_ORIGIN` in the local shell to the backend HTTPS origin, then run `node scripts/prepare-vercel.mjs` and `npx vercel deploy --prebuilt --prod`. Use a clean build output for every release. The script packages only the static frontend and proxy rules.
4. Verify the Vercel URL returns the UI and `/api/health` returns backend JSON. Then sign in with the demo account, check catalog access, and submit one approved test batch. Confirm the worker finishes it and an authenticated video plays.

## Current status

### December 9 provider hotfix

Gemini rejected the Director request from the Singapore service with HTTP 400 because of the server location. Production now proxies to the [Oregon backend](https://catalog-to-reels-api-us.onrender.com/) using the same database and private media storage. The previous worker was suspended before the retry. The hotfix exposes only a short, allowlisted reason for Gemini HTTP 400 errors and keeps raw provider payloads out of the log. Only the existing Beanie reel job was requeued. Its Director, claims review, and budget calls succeeded on the Oregon worker.

### December 9 Beanie completion

ElevenLabs returned HTTP 402 at narration. The Oregon container now falls back to local eSpeak NG narration for that specific status, including when an existing provider rejection is read from the ledger. Groq word timing and FFmpeg still handle captions and assembly. Beanie completed all three shots. The hero was generated and passed visual review. The hook and call to action used motion from the original photo. The 12-second 720 × 1280 H.264/AAC MP4 downloaded through the authenticated production endpoint and decoded fully with FFmpeg. The hotfix build and all 22 tests passed. No other reel was submitted for this verification.

The production deployment was built from commit `c032893` on the feature branch. The local build and all 22 automated tests passed. The [Vercel frontend](https://catalog-to-reels.vercel.app/) responded with HTTP 200, and the [Render Docker service](https://catalog-to-reels-api.onrender.com/) reported live in Singapore. Render has one worker, public registration is closed, and the database CA is mounted as a secret file. Through Vercel, the API returned `canRender=true` and `canGenerateVideo=true`. A provisioned demo account signed in, received a session cookie, and accessed `/api/me` and `/api/workflow`. An unauthenticated registration request returned HTTP 403. No paid provider calls or new render jobs were submitted during these checks. Check the first complete provider-backed render during the production demo.
