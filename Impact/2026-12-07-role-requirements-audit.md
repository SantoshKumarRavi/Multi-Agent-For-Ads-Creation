# Role requirements audit: orchestration, evals, observability, logging

## Request and date

2026-12-07 — Initial audit of the Catalog-to-Reels implementation against the five capabilities shown in the attached video frame: logging, observability, evaluations, multi-step workflows, and agent orchestration. The image is criteria supplied by the user; its captions are not implementation evidence. The initial score below is historical; use the updated judgment at the end of this file for current status.

## Core problem

The interview bar is asking for proof of how the AI system is controlled, evaluated, and operated, rather than a feature list. The repo needs honest claims for each capability and a concrete path to close gaps.

## Verdict

**Scorecard: 2 implemented, 2 partial, 1 not implemented** (using the interview-ready meaning of each category, not just whether some related code exists).

| Capability | Verdict | Evidence-based judgment |
| --- | --- | --- |
| Multi-step workflow | **Implemented** | LangGraph executes a planner batch graph and a fixed reel sequence: director → budget → make/critic → assemble. Persisted job/shot state supports resume/replay. This is a genuine multi-stage workflow. It is primarily linear/static, not a dynamic planner that chooses arbitrary next steps. |
| Agent orchestration | **Implemented, bounded** | Separate model-backed Planner, Director, Budget, and Critic roles are invoked from LangGraph workflow nodes, with role-specific prompts and structured outputs. Describe it as orchestration of specialist LLM roles. Do not imply a fleet of autonomous agents independently planning, calling tools, negotiating, or dynamically delegating; the evidence shows bounded role calls in a deterministic graph. |
| Logging | **Partial** | The `ai_calls` ledger records provider, model, operation, status, attempt, prompt version, usage units, duration, cost/availability, request ID, response, and error. Budget decisions/events and shot progress events are persisted, and the UI presents recent provider calls. However, job/reel/shot/version correlation is not consistently explicit on every call; prompt version is currently a constant `v1`; generic application logs are mostly console lines. This is useful audit logging, not yet complete structured operational logging. |
| Observability | **Partial / basic product visibility** | The UI polls persisted job/shot progress and shows recent provider-call outcomes and costs where available. There are stage events and provider quota snapshots. I found no end-to-end trace/spans across job → graph node → model/provider → shot version, service metrics/SLOs, alerting, or an operations dashboard. The interview plan itself asks for a trace and calls out render success, queue wait, provider latency, and cost as future measurement. |
| Evaluations | **Not implemented as a repeatable model-quality eval system** | Automated tests cover deterministic application behavior and reliability. A documented synthetic red-mug/blue-mug live check caught a color change, but one fixture is a spot check, not a labeled benchmark or repeatable eval report. No prompt/model regression corpus, metric baselines, comparison gate, or repeatable report was found. `promptVersion: 'v1'` is metadata, not an eval. |

## What exists vs. what the job description means

- A reliability test suite is valuable, but it does not establish model quality across a representative labeled set.
- A visual critic run is an evaluation example, but without a dataset, expected labels, repeatability, aggregate metrics, and regression comparison it is not an eval program.
- A persisted call ledger is logging; workflow progress visibility is basic observability. Neither alone provides correlated traces and operational health signals.
- LangGraph plus specialist LLM roles qualifies as agent orchestration in a bounded workflow. The technically accurate claim is workflow-orchestrated role agents, not autonomous agents.

## Plan to close the gaps

### P0 — Make evaluation repeatable

1. Create a versioned, rights-cleared set of source/generated frame pairs labeled for product match and for colour, shape, logo, and printed-text changes. Include clear-pass, clear-fail, and genuinely uncertain examples.
2. Store expected verdicts and attribute labels; separate development examples from a held-out regression set. Record sample count and provenance.
3. Build an offline runner that invokes the same critic/prompt path and emits a versioned report. Track per-class precision/recall, false-pass rate for altered products, false-alarm rate for unchanged products, uncertain rate, and failures to produce valid structured output. Report confidence intervals/sample counts where meaningful; do not rely on one headline accuracy.
4. Run it against the current prompt/model as a baseline. Keep synthetic fixtures identified as synthetic and don't represent them as real customer data.

### P0 — Version prompts and gate changes

1. Replace the hard-coded `v1` label with a stable prompt-template version or content hash recorded on each model call; record selected model and eval-set version too.
2. Add regression checks for prompt-invariant behavior: valid schema, known product facts only, required shot roles/durations, preserved revision role, and known altered-product critic cases.
3. Compare candidate prompt/model reports to a checked-in baseline. Set explicit release thresholds, especially a maximum allowed false-pass rate. Require an intentional review when the prompt changes; tests alone cannot prove open-ended generations are safe.

### P1 — Add end-to-end traces and actionable structured logs

1. Define a correlation context propagated through batch, job, reel, graph node, shot ID/version, provider call, and retry attempt. Persist those IDs explicitly instead of expecting operators to infer them from call keys.
2. Emit structured events for node start/end, model request/response validation, budget decision/reservation, media generation/download, critic verdict, fallback, assembly, and human review. Include duration, status, retry, model/prompt/eval version, and error category; avoid storing secrets or unnecessary raw prompts/product data.
3. Link every event and provider call to a trace/run ID; expose a single per-reel timeline with the complete chain and evidence. Make ambiguous provider submission vs. provider success vs. download failure distinguishable.

### P1 — Measure runtime health

1. Aggregate render success/failure, end-to-end latency, queue wait, per-stage/provider latency, retry rate, ambiguous-call rate, critic pass/fail/uncertain counts, fallback rate, and cost per completed/approved reel. Keep unknown provider cost explicitly unknown.
2. Add dashboard filters by time range, model, prompt version, and provider, then define a few operational targets and alert thresholds. Keep quality metrics from the offline eval separate from live monitoring metrics.
3. Validate the trace and metrics on one successful run, one retry, one uncertain provider outcome, one download-only retry, one critic rejection, and one human redo. Document the run evidence.

### P2 — Broaden customer impact evidence

After the operational and quality baseline exists, run a small authorized pilot and measure creator review time, approval rate, render completion, and cost per approved reel. Until then, report generated outputs and technical checks only, not business impact.

## Interview narrative (accurate today)

“I built a persisted, multi-step LangGraph workflow that orchestrates specialist LLM roles for planning, directing, budget recommendations, and visual identity review. Outputs pass schema and business-rule validation, and deterministic budget controls remain authoritative. We have reliability tests, a provider-call ledger, progress events, and a documented synthetic critic spot check. We do not yet have a labeled model-quality regression suite or end-to-end traces and operational SLOs; those are the next engineering steps.”

## Evidence

- `backend/src/workflow.ts:17-28` — two graphs and fixed reel-node order.
- `backend/src/agents.ts:8-12,31-45,72-105` — specialist roles, schema constraints, shared provider-call boundary, fixed prompt version.
- `backend/src/calls.ts:25-74` and `backend/src/schema.ts:80-87` — provider call ledger fields, idempotency/retry/uncertain states.
- `backend/src/progress.ts:3-10` and `backend/src/schema.ts` shot event schema — persisted current progress and append-only stage events.
- `backend/src/main.ts:84-92,119-130` — dashboard payload includes recent call logs and reel details include call/budget events.
- `frontend/src/main.tsx:107,311-317,320` — polling progress and user-facing recent activity/provider calls.
- `backend/test/reliability.test.ts`, `backend/test/api.test.ts`, `backend/test/models.test.ts`, `backend/test/video-models.test.ts` — deterministic behavior/reliability coverage.
- `docs/implementation-notes.md` — synthetic red-mug/blue-mug critic spot check and reliability limitations.
- `docs/grapes-interview-plan.md:18,20` — desired trace evidence and labeled eval/operational metrics are still listed as deliverables.

## Open questions / next evidence

- Confirm the correct product-image rights and permissions for any retained eval set.
- Determine how many existing tests execute live model outputs versus fakes; current test names and docs indicate reliability tests predominantly use fake providers.
- Confirm whether the current dashboard exposes all `ai_calls` needed for a trace or only the latest 50 workspace-wide calls; code indicates the latter.
- No tests were run for this audit. The plan above is not yet implemented.

## Activity log

- 2026-12-07: Inspected workflow graph, agent facade/prompts, provider-call schema and implementation, progress event persistence, dashboard activity rendering, tests, README, implementation notes, and interview plan. Scored two implemented, two partial, one absent. No application code changed and no tests run.

## Implementation follow-through (started 2026-12-07)

The user expanded the audit into an implementation objective: add real specialist delegation/tool use, LangGraph Postgres checkpoints, prompt-versioned correlated logs, Jaeger-compatible traces, runtime metrics/SLO alerts/dashboard, and a model-quality eval harness with explicit thresholds and a release decision/failure example. Current repo is the authoritative checkout. Existing working-tree modifications predate this work and must be preserved.

Implementation evidence so far: current graph has fixed planner and director→budget→make/critic→assemble nodes; DB jobs already persist for process recovery; agent prompts use fixed `v1`; call rows do not have direct job/reel/shot/version columns; progress is stored, while generic failures mostly use console logs. Recent official LangGraph JS docs confirm `PostgresSaver` can use an existing `pg.Pool` and requires `.setup()`; official OpenTelemetry JS supports traces/metrics, and Langfuse accepts OTel but Jaeger is selected as the local trace backend to keep the integration vendor-neutral. No service/API credentials will be printed or copied.

Planned deliverables: (1) read-only delegated Product Claims Reviewer tool invoked by Director with structured tool-call history, bounded to one delegation; (2) PostgreSQL LangGraph checkpointer per persisted job thread; (3) prompt hash/version and explicit run/job/batch/reel/shot/version/node correlation in provider ledger; (4) OTLP trace spans exportable to Jaeger, Prometheus scrape metrics, Grafana dashboard and alert rules, docs/local compose; (5) versioned synthetic critic benchmark and offline runner reporting aggregate quality metrics, with explicit release thresholds and blocking release decision; (6) update this record with the actual implementation and validation results. External live model evaluation may incur API cost; only run it when the project’s configured call gate makes authorization explicit or user approves after review.

## Implementation and measured results (2026-12-07)

Implemented the bounded Director → Product Claims Reviewer handoff and one Director refinement round; reviewer outcomes/findings are persisted in `agent_events`. Production LangGraph graphs use PostgresSaver checkpoints keyed to durable job IDs; test mode uses MemorySaver. Prompt content/schema hashes and run/job/batch/reel/shot/version/stage/agent correlation are persisted on model-call records. Added OTel spans with OTLP export, a protected Prometheus metrics endpoint, runtime metrics, local Jaeger/Prometheus/Grafana/Alertmanager Compose setup, dashboard, and sample SLO alerts. Added a 32-case synthetic visual-identity dataset, an offline runner, per-class/confusion metrics, absolute release thresholds and baseline-regression checks. Added model-selected calls to two allow-listed read tools for the Reviewer (tenant-scoped product facts and current shot plans), with a five-turn cap and persisted tool-use metadata. The broader workflow remains a deterministic graph; do not imply arbitrary agent autonomy.

### Actual evaluation and release decision

Ran `synthetic-product-identity-v1` using `gemini-3.5-flash-lite`. Dataset: 32 locally rendered synthetic vector image pairs (8 unchanged lighting/background controls; 6 each colour, shape, logo, printed text). No customer data was used. Report: `backend/evals/reports/2026-12-07T06-33-54-135Z-8679101e-8326-43e7-8bb7-e6f80862420c.json`. Prompt SHA-256: `1e56ef3ca586707cf597423c918078112b74b6523aebfeaa62e8436e2bd0993d`.

- Valid structured results: 32/32; provider errors: 0.
- Unchanged controls passed: 8/8; false rejects: 0.
- Changed product false accepts: 3/24 (12.5%): `shape-02`, `shape-06`, and `text-01`.
- Changed-slice recall: colour 6/6, shape 4/6, logo 6/6, printed text 5/6.
- Release decision: **BLOCK**. The gate requires zero false accepts. No baseline was accepted or written.

The first measured run (prompt hash `62adf824e2654b3dc74b2b429875b206b33ff522dbcc37de0ecc2597fd99cf5c`) had two false accepts among valid outputs (`shape-02`, `text-01`) and three provider 429 errors. I strengthened the critic prompt to explicitly compare silhouette geometry and legible characters and to name mismatches. The clean candidate run had no provider errors but still falsely passed `shape-02`, `shape-06`, and `text-01`; this is an unresolved quality issue, not a success story. I also found and fixed an evaluation adapter defect that labeled PNG benchmark inputs as JPEG; rerunning after MIME detection produced the same three misses. This narrows the likely issue to critic/model judgment and shows why the release gate matters. Do not claim the prompt change solved the issue. Next step is to improve the critic strategy (potentially use a stronger vision model or deterministic image comparisons where applicable), add more varied/realistic held-out imagery with permission, then rerun and accept a baseline only after all gates pass.

I also attempted a second-model comparison with `gemini-3.8-flash` using the same prompt and cases. Its first request timed out after the evaluator's 60-second limit. The provider circuit breaker stopped the rest of the calls and produced report `backend/evals/reports/2026-12-07T07-05-37-032Z-27e51b77-8054-44f0-9c46-8428ab29e634.json`: 32 errors (one timed-out call and 31 skipped), **BLOCK**. This is provider availability evidence, not a quality score. The evaluator now uses one provider attempt per case, a request timeout, and a circuit breaker; production retry settings are unchanged. No baseline was accepted.

### Verification

- `npm run build`: passed (frontend and backend TypeScript builds).
- `npm test`: passed 22/22, including checkpoint/replay, reviewer tool-selection/limits, and evaluation gate tests.
- `docker compose -f observability/docker-compose.yml config --quiet`: passed.
- Focused model-payload and evaluation-gate tests passed after the PNG/JPEG MIME fix.
- A direct Pino smoke call emitted JSON with the service name, event, request ID, and status. API/job/provider logs now include correlation fields and avoid raw model/user content.
- Local Jaeger, Prometheus, Alertmanager, and Grafana containers were started with port overrides because the default ports were already occupied. All four health endpoints returned HTTP 200. A test-mode backend emitted Pino JSON logs, returned `x-request-id`, and exposed `grapes_` metrics; Prometheus scraped the configured temporary target with `up=1`. The Node OTel SDK exported a smoke span that Jaeger queried. The test-mode backend and smoke stack were stopped; existing unrelated containers were untouched.
- Production alert routing, production-specific SLO targets, checkpoint retention, and a representative real-product eval corpus remain operational follow-ups.

## Updated capability judgment after implementation

| Capability | Current judgment | Remaining work |
| --- | --- | --- |
| Multi-step workflow | Implemented | Graph path is bounded/static; checkpoints are now persisted per job. |
| Agent orchestration | Implemented, bounded | The Reviewer now selects from two allow-listed read tools, must use both, and returns through a bounded five-step loop. One revision is allowed. The broader graph is fixed; there are no arbitrary tools or autonomous planning. |
| Logging | Structured application events and AI-call audit implemented; centralized aggregation not provisioned | Pino JSON logs cover HTTP, provider calls, and worker lifecycle; request ID is returned in `x-request-id`; call records are correlated/version-hashed. Logs go to stdout and need collection in deployment. Replay is graph-state based rather than a Langfuse-style prompt/session review product. |
| Observability | Local API metrics and trace smoke passed; production rollout unverified | The isolated test API was scraped by Prometheus (`up=1`) and a smoke span reached Jaeger. Production SLOs/alert receiver are not configured, and a representative real job trace still needs to be observed end-to-end. |
| Evaluations | Harness implemented; critic release currently fails | There is a real 32-case synthetic benchmark and blocking gate, but no accepted baseline and the current `gemini-3.5-flash-lite` candidate is blocked on 3/24 changed-item false accepts. `gemini-3.8-flash` could not be evaluated because its request timed out. The dataset is synthetic/small and not a validated product-quality benchmark. |

Do not report this as “all five capabilities production-ready.” A fair summary is: a durable multi-step workflow, bounded model-selected read-tool orchestration, and structured correlated AI/app logs are implemented; the local tracing backend passed a smoke check; Prometheus scraping for this app and production alerting are unverified; an eval harness exists but the current critic candidate remains blocked. Dynamic unrestricted agents and a Langfuse-style review UI are not implemented.
