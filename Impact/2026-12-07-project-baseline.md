# Catalog-to-Reels: initial impact baseline

## Request and date

2026-12-07 — Establish an interview-focused impact record for the project. This is a repository review; no application code was changed in this request.

## Core problem

Small D2C brands need short vertical promotional videos from their product catalogs. Producing a reel requires product selection, creative planning, video generation or photo motion, identity review, narration/captions, and assembly. The project automates that workflow while retaining review and recovery paths.

## Solution and engineering approach

A React dashboard and NestJS backend persist catalog, job, asset, budget, and provider-call state in PostgreSQL/Supabase. A LangGraph workflow coordinates LangChain roles for catalog planning, shot direction, budget recommendation, and visual identity review. Media generation and FFmpeg assemble vertical reels; completed shots are reused during replay.

The role outputs are constrained with Zod schemas. The app also checks business invariants after parsing: planner IDs must be unique and belong to the catalog; the director must return hook/hero/CTA shots within duration limits; shot revisions retain role and duration. The Budget agent recommends where to spend on video, while the application budget reservation is the authoritative gate.

## Guardrails and failure handling

- **Implemented — structured output validation:** role-specific Zod schemas validate fields and bounds in `backend/src/agents.ts`.
- **Implemented — semantic checks:** validates product membership/uniqueness, shot order and duration, and revision invariants in `backend/src/agents.ts`.
- **Implemented — spend controls:** transactional shared-provider and tenant budget reservations in `backend/src/budget.ts`; a model recommendation cannot override the gate.
- **Implemented — identity review:** vision critic compares generated frames to the source image for shape, colour, logos, and text; low-confidence passes become uncertain. `backend/src/prompts.ts`, `backend/src/agents.ts`, and workflow/media paths implement this.
- **Implemented — operational recovery:** call ledger/idempotency, bounded retry behavior, saved progress/assets, and human reconciliation for ambiguous provider submissions. See `backend/src/calls.ts`, `backend/src/worker.ts`, `backend/src/workflow.ts`, and reliability tests.
- **Limitation:** the critic is probabilistic and does not certify every detail. No labeled, maintained critic evaluation dataset/report was found in this review.

## Evaluation and regression coverage

Automated tests cover reliability and application behavior, including tenant isolation, duplicate requests, budget reservation concurrency, bounded provider retries, uncertain outcomes, workflow replay, and media composition. The repository also documents a real vision-critic check on a synthetic red-mug / changed-blue-mug fixture; it caught the colour change.

**Prompt-change regression evals: not found / not verified.** The prompts are version-tagged `v1` in call metadata, and there are automated reliability tests, but the reviewed repository did not show a labeled prompt/model regression corpus with expected outputs and a repeatable quality report. `docs/grapes-interview-plan.md` explicitly lists adding a labeled matching/altered-product evaluation set as future work. Do not claim that prompt changes are currently regression-tested for model quality.

## Impact

- `README.md` reports a mock.shop batch yielding five playable reels, including two genuine image-conditioned videos.
- `docs/implementation-notes.md` records a later Brand D recovery: five finished reels and four genuine image-to-video reels after a fresh hero succeeded; the final reel was checked as 720×1280 and about 12.02 seconds.
- A controlled synthetic colour-change fixture was flagged by the live vision critic.
- These are prototype/output and validation outcomes, not customer/business impact. **Creator time saved, approval rate, quality rate across a dataset, cost per approved reel, adoption, and revenue are not measured in the reviewed evidence.**

## Evidence

- `README.md` — product goal, architecture, workflow, tests and documented mock.shop output.
- `docs/implementation-notes.md` — live run details, synthetic critic check, recovery outcome, limitations and remaining work.
- `docs/grapes-interview-plan.md` — proposed evaluation set and metrics; identifies eval report as future work.
- `backend/src/agents.ts` — output schemas and post-parse constraints.
- `backend/src/prompts.ts` — model instructions for product claims, motion, budget, and identity review.
- `backend/src/budget.ts` — application budget reservation and usage controls.
- `backend/src/workflow.ts` — workflow orchestration and review/generation flow.
- `backend/test/` — automated behavior/reliability tests; these are not by themselves a model-quality eval suite.
- `evidence/live-batch.json`, `evidence/provider-smoke.json` — runtime evidence files referenced by the implementation notes (ignored/local files; inspect before sharing externally).

## Interview narrative

**Problem:** A small brand's catalog does not directly provide reviewable short-form video, and manual production requires several creative and media steps. **Approach:** I built a persisted workflow that uses constrained AI roles for product selection, shot planning, budget recommendations, and image-based identity checks, with deterministic schema/business validation, transactional budget limits, and resumable media processing around those model calls. **Validation:** Automated tests cover reliability and recovery behavior, and a live synthetic colour-change example was caught by the vision critic. **Impact:** The documented prototype generated five playable reels, including genuine image-conditioned shots; a later recovery produced five finished reels with four genuine generated-video reels. We have not yet measured creator time saved, approval rate, or quality across a labeled evaluation set, and prompt/model regression evaluation remains future work.

## Open questions / next evidence

- Add a versioned labeled set of product-preserving and altered-product images, including colour, shape, logo, and text changes; report sample count, misses, false alarms, uncertain rate, and model/prompt version.
- Add prompt/model regression checks with expected schema/business outcomes and compare quality metrics before accepting prompt changes.
- Measure end-to-end render success, creator review time, approval rate, provider cost per approved reel, and queue wait on a defined sample.
- Verify exact current totals from the runtime evidence files before using them in a resume/interview; distinguish the initial mock.shop run from later Brand D results.

## Activity log

- 2026-12-07: Reviewed README, implementation notes, interview plan, agent schemas/prompts, budget gate, workflow, and test references. Confirmed guardrails and reliability coverage; did not find a prompt quality regression suite. No tests run and no application code changed.
