# Reel details recovery after an unexpected API response

Recorded December 9, 2026 for Grapes Creative Studio.

## Core problem

While Frontpack was rendering, its details request received an HTML document where the UI expected JSON. The old panel called `response.json()` before checking the response type or status, then replaced all details with the browser's parser error. The screenshot establishes the response format and UI failure. It does not establish which service emitted that document or the original HTTP status.

## Solution

The page and reel actions share an API client that checks response type and status, handles invalid JSON and dropped connections, preserves valid API error messages, and times out unresponsive requests. The reel panel keeps its last successful response visible, retries temporary reads after five seconds, and offers **Refresh details**. Requests that change reel state are never replayed automatically.

## Evaluation

The frontend build passed. A local Chrome fixture loaded a saved plan, then delivered an HTML 503, an HTML 200, and invalid JSON. The panel kept the saved shot visible and recovered automatically when valid JSON returned. The fixture received only read requests.

Vercel deployed frontend commit `fd060da`. Chrome loaded that frontend in the production workspace and showed the existing Frontpack reel complete with all three shots and its download link. No production reel or model call was started for verification.

## Evidence

- `frontend/src/api.ts` centralizes response handling.
- `frontend/src/DecisionDetails.tsx` handles stale detail display and read retries.
- `frontend/src/main.tsx` displays dashboard refresh failures separately from action errors.
