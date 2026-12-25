# Slides retry and workflow status

Recorded December 9, 2026 for Grapes Creative Studio.

## Core problem

Slides was manually selected in the workspace. Chrome showed one Gemini Director call that failed with HTTP 400 before any shot plan existed. The saved provider entry contained no more specific reason. Requeuing this older failure replayed its saved error because the previous retry path reopened HTTP 429 and server errors only. The workflow display showed the usual stage sequence without indicating that the Planner was intentionally skipped and the Budget Agent had yet to run.

## Solution and controls

A manual retry now allows a safe Gemini call to resubmit after a saved HTTP 400. A fresh 400 stops that attempt. The earlier provider history is retained, and ambiguous video submissions still require a separate explicit action. The details panel combines recorded workflow decisions, job status, claims review tool outcomes, and provider attempts. Media call records now carry job, run, reel, and shot context. The 400 message distinguishes recorded provider reasons from legacy errors that only retained the status.

## Evaluation and production result

Build and all 23 automated tests passed. The regression test simulated a saved Gemini 400 and verified that manual retry makes a new call, that a second 400 is preserved, and that a subsequent successful result can be used.

The production backend ran commit `19fd569`. In the signed-in Chrome workspace, the new panel initially showed Planner skipped, Director stopped, and Budget Agent not reached. Retrying the existing Slides reel from its card generated a new successful Director call. Claims review passed, budget recommendations were saved, and the same panel updated as all three shots finished. The identity critic rejected the first hero clip because it added wheels, then the second generated clip passed. The hook and closing used photo motion. The 12.02-second 720 × 1280 reel played in Chrome. Only Slides was retried.

## Evidence

- `backend/src/calls.ts` handles manual recovery and allowlisted Gemini rejection reasons.
- `backend/src/main.ts` and `backend/src/workflow.ts` expose and correlate stage evidence.
- `frontend/src/DecisionDetails.tsx` shows stage progress and the corresponding history.
- `backend/test/reliability.test.ts` covers reattempting a saved Gemini 400 and replaying the result.
