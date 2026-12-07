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

The local build and all 22 automated tests passed on the PR feature checkout. Vercel CLI authentication was verified and a dedicated frontend project was created. The Render service has not been provisioned. No production release or URL was verified.
