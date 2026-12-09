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

### December 9 reel details refresh recovery

The Vercel frontend built from commit `fd060da` validates API responses before parsing JSON. Reel details remain visible through temporary read failures and refresh automatically. In an isolated Chrome check the page retained saved details through an HTML 503, an HTML 200, and malformed JSON before recovering. In production Chrome the new frontend loaded the existing Frontpack reel and showed all three shots complete. Verification did not start a reel or use any model quota.

### December 9 Slides recovery and workflow history

Production backend commit `19fd569` and its Vercel frontend allow a manual retry of saved Gemini HTTP 400 errors and show the recorded stage state, provider attempts, and claims review tool outcomes. Older 400 records with only a status explicitly say that no specific reason was retained. The build and 23 automated tests passed.

In production Chrome, the Slides panel showed manual selection, a failed Director, and a Budget Agent that had not yet run. Retrying from the panel made a fresh Director request, then recorded claims review, budget, all three shots, and assembly. The first generated hero was rejected for adding wheels. The accepted retry was used in the final reel. The 12.02-second portrait video played in Chrome. No other reel was retried.

### December 9 Half Zip planning retry

The Half Zip Director stalled after three Gemini HTTP 503 responses. The previous retry replayed the terminal provider error, and the UI incorrectly showed advice for an uncertain video submission. The updated reel card names the failed step and provider and offers a contextual action. Explicit retry opens a bounded attempt series for safe provider calls after a transient error and preserves prior attempts and successful results.

Render backend commit `df7b1cb` and the matching Vercel frontend were released. The build and all 23 tests passed. In production Chrome, the Half Zip card reported the Director failure. The card's retry generated a new successful Director call and the same reel completed. Its 12.02-second portrait preview loaded and played in Chrome. Testing was scoped to Half Zip.

### December 9 product motion and narration

Backend commit `971f0b8` is live on Render in Oregon. The video prompt selects a single camera move from the product title, photo proportions, and shot number. Retries vary the direction and generated footage still goes through the visual critic. Photo mode uses an eased camera movement with a safe margin and records the selected move on the shot asset. The Docker image bundles the same Piper voice as the Windows setup for ElevenLabs HTTP 402, with eSpeak NG as the last fallback. The image build synthesizes a test WAV with the pinned Piper model.

The build and all 22 automated tests passed. A focused FFmpeg check verified expected movement and visible margins on every frame across six paths. A Linux Piper smoke check produced a speech WAV. The Beanie production test completed the hook, Hugging Face hero, and call to action, with Piper narration and Groq captions on each shot. The 12.02-second 720 × 1280 H.264/AAC MP4 decoded in FFmpeg. The first Hugging Face take tipped the Beanie despite the requested pull-back. The deployed follow-up explicitly anchors the product and adds unwanted motion terms to the Space's negative prompt. Review sampled frames for motion as part of the release check. The existing critic reviews product identity.

The follow-up regenerated only the Beanie hero and reused the hook and call-to-action assets. The identity critic rejected the first retry for adding a patch to the cuff. The accepted retry kept the hat upright with a slight camera move and changing light in the reviewed frames. Some frames contained faint generated text below the product. FFmpeg decoded the reassembled production MP4 at the same dimensions and duration.

### December 9 provider hotfix

Gemini rejected the Director request from the Singapore service with HTTP 400 because of the server location. Production now proxies to the [Oregon backend](https://catalog-to-reels-api-us.onrender.com/) using the same database and private media storage. The previous worker was suspended before the retry. The hotfix exposes only a short, allowlisted reason for Gemini HTTP 400 errors and keeps raw provider payloads out of the log. Only the existing Beanie reel job was requeued. Its Director, claims review, and budget calls succeeded on the Oregon worker.

### December 9 Beanie completion

ElevenLabs returned HTTP 402 at narration. The Oregon container now falls back to local eSpeak NG narration for that specific status, including when an existing provider rejection is read from the ledger. Groq word timing and FFmpeg still handle captions and assembly. Beanie completed all three shots. The hero was generated and passed visual review. The hook and call to action used motion from the original photo. The 12-second 720 × 1280 H.264/AAC MP4 downloaded through the authenticated production endpoint and decoded fully with FFmpeg. The hotfix build and all 22 tests passed. No other reel was submitted for this verification.

The production deployment was built from commit `c032893` on the feature branch. The local build and all 22 automated tests passed. The [Vercel frontend](https://catalog-to-reels.vercel.app/) responded with HTTP 200, and the [Render Docker service](https://catalog-to-reels-api.onrender.com/) reported live in Singapore. Render has one worker, public registration is closed, and the database CA is mounted as a secret file. Through Vercel, the API returned `canRender=true` and `canGenerateVideo=true`. A provisioned demo account signed in, received a session cookie, and accessed `/api/me` and `/api/workflow`. An unauthenticated registration request returned HTTP 403. No paid provider calls or new render jobs were submitted during these checks. Check the first complete provider-backed render during the production demo.
