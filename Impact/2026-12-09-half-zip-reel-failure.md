# Half Zip reel failure and retry

Recorded December 9, 2026 for Grapes Creative Studio.

## Core problem

The Half Zip product was selected. Its ad planner called Google Gemini three times and received HTTP 503 each time, so there was no ad plan and video generation had not started. The reel showed a generic HTTP error and incorrectly displayed a Hugging Face quota warning. In Chrome, the old Retry button sent the reel back to planning, but the provider ledger returned the saved error without calling Gemini again.

## Solution and controls

The reel page matches the failed call to its job and displays the step, provider, safe error details, and available action. It shows the fresh-generation warning only when the video submission outcome is unconfirmed. Retrying a stopped job clears its current error and records the retry explicitly. If a safe provider call exhausted its attempts on HTTP 429 or a server error, the ledger opens a bounded new set of attempts, preserving earlier attempts and any successful response. Video submissions with an uncertain outcome remain subject to explicit reconciliation.

## Evaluation

The frontend and backend built successfully. All 23 backend tests passed. The new regression test reproduced three HTTP 503 responses, confirmed that a normal replay made no new calls, then verified that explicit retry opened a new safe call, preserved prior attempts, and reused the recovered result. It also checked that an unsafe call did not reopen.

## Production result

In Chrome, the updated Half Zip card showed “Ad planning stopped,” named Google Gemini and HTTP 503, and explained that the product had been selected. Retrying from the card recorded a successful new Director call, then finished all three shots of the existing reel. The hook and closing shot used photo motion. The hero used AI image-to-video. The completed preview loaded at 720 × 1280 with a 12.02-second duration and played in Chrome without a media error during the playback check. The other products were outside this test.

The frontend was deployed to Vercel and backend commit `df7b1cb` was deployed to Render. This verifies recovery for this reel and clearer reporting when planning stops. The provider can still return future temporary errors.

## Evidence

- `backend/src/main.ts` records manual retries and clears stale job and reel errors.
- `backend/src/calls.ts` preserves prior attempts and successful provider responses.
- `frontend/src/reel-failure.ts` and `frontend/src/DecisionDetails.tsx` connect the provider error to the failed workflow step.
- `backend/test/reliability.test.ts` covers failed and recovered call replay.
