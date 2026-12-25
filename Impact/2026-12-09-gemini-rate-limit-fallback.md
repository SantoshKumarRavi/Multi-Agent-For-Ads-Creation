# Gemini rate-limit fallback

Recorded December 9, 2026 for Grapes Creative Studio.

## Core problem

The application used one default Gemini model for the Planner, Director, Budget, and Visual Critic. After HTTP 429, the provider ledger could spend its retry allowance on the same model. The user shared an AI Studio snapshot showing Gemini 3.5 Flash-Lite at a peak of 17 requests per minute against a limit of 15 over the prior 28 days, while Gemini 3.1 Flash-Lite showed 0 against a limit of 15. Those are historical peaks, and current quota remains unverified.

## Solution and quality controls

Gemini 3.5 Flash-Lite stays the default. On HTTP 429, the shared agent code switches that step to the configured fallback, Gemini 3.1 Flash-Lite. It stops on a second 429. Both attempts are recorded with their actual model and stable call keys so a replay can reuse a saved result. The fallback accepts the same structured output schema and image input where required. The critic evaluation harness keeps its explicitly chosen model for the entire run.

## Evaluation and impact

The Render backend deployed commit `5dfb40c` and reported it live. Verification was limited to the deployment status at the user's request. No tests, reels, evaluations, or Gemini calls were started for verification. Live fallback behavior and the effect on completion rates and token usage remain unmeasured.

## Evidence

- `backend/src/agents.ts` selects the fallback and reports the actual model used.
- `backend/src/calls.ts` preserves the provider ledger and stops repeated requests after a rate-limit response.
- `backend/src/critic-eval.ts` disables switching during single-model evaluation.
- Google documents image input and structured output for the fallback. [Gemini 3.1 Flash-Lite](https://aistudio.google.com/docs/models/gemini-3.1-flash-lite)
