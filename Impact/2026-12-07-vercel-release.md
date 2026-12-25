# Feature branch production release

Recorded 2026-12-07 for Catalog-to-Reels.

## Objective

Release the PR feature branch to Vercel for production testing. Keep PR #1 open. The API and render worker need a host that can keep polling the durable job queue and run FFmpeg.

## What changed

Prepared a Vercel deployment artifact that serves the frontend and forwards `/api` to a configured HTTPS backend. This keeps authentication and media requests on the frontend origin as seen by the browser. Added a production release runbook and documented the standing requirement to record implementation and verification for meaningful changes in `page.md`.

## Verification and release status

The feature checkout built successfully and all 22 automated tests passed. After authorization, the Vercel project and Render API and worker were deployed from feature commit `c032893`. The [Vercel production URL](https://catalog-to-reels.vercel.app/) returned the frontend and healthy API with rendering configured. Production smoke checks verified a provisioned account could sign in and access the account and workflow endpoints. Public registration returned 403. No new render batch was submitted, so full provider rendering remains for the user's production test. The free Render service can sleep when idle. PR #1 remains unmerged.
