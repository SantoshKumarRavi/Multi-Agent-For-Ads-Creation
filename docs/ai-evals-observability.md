# AI evaluation and production observability

## Bounded agent delegation

The Director proposes the hook/hero/CTA plan. LangGraph then delegates a separate factual-claim review to the Product Claims Reviewer. The Reviewer receives an allow-list of two read-only tools and chooses when to call them: `get_product_facts` and `get_shot_plans`. It must inspect both sources before returning a structured review. The orchestrator enforces a five-model-step cap, rejects repeated or unknown tools, and executes the database reads under the job's tenant and reel scope. A `pass` continues to budget allocation; `revise` or `uncertain` sends the findings to one Director refinement pass and then reviews again. A second non-pass stops the job for human attention. The delegation, findings, and tool call names/status/duration/result hashes are persisted in `agent_events`; model turns are in `ai_calls`.

This is deliberate, bounded agent-to-agent delegation with a model-selected read-tool loop, explicit handoff, and retry limit. Models do not receive arbitrary network, filesystem, or database tools, and cannot override tenant checks, schemas, or the deterministic spend reservation. Tool results are surfaced to the reviewer and are represented by result hashes in the audit event. The visual critic remains a separate review of generated frames against the source image.

## Durable graph checkpoints

Production graphs use LangGraph's `PostgresSaver` in the private `grapes` schema. Each worker job ID is the graph `thread_id`, so retries of the same durable job resume its checkpoints after a process restart. A newly created redo job gets a new graph thread while continuing to use the existing persisted shot/version records. The existing jobs, assets, and shot rows remain the application source of truth; checkpointer state is the graph execution history. In-memory unit tests use `MemorySaver`.

The saver initializes its tables during backend startup. Do not delete checkpoint rows while jobs are active. Establish a retention period before pruning completed job threads; no automatic checkpoint pruning is configured yet.

## Prompt versions and trace correlation

Each AI prompt call stores a SHA-256 hash over the role, prompt text, and JSON schema; the short hash is its displayed prompt version. Image-to-video prompt text is hashed too. Provider ledger rows explicitly store OpenTelemetry trace ID, run/job/batch/reel/shot/version IDs, graph stage, agent role, provider/model, retry attempt, duration, usage, cost availability, and outcome. The reviewer delegation row stores its task, findings, outcome, duration, and correlation IDs. Dashboard call history exposes this metadata.

The backend also writes Pino JSON logs for HTTP completion/failure, provider-call completion, and workflow job lifecycle. Request logs carry an `x-request-id`; provider and job logs carry the available run/job/reel/shot/stage/agent correlation fields. Log records omit raw prompts, model responses, images, and user content. Configure stdout collection in the deployment's log collector; no hosted log aggregation service is provisioned by the local stack.

No raw prompt, product image, provider credential, or full model response is exported as an OpenTelemetry span attribute. The application database still stores its existing provider call response fields, subject to the project's database access controls.

## Jaeger, Prometheus, Grafana, and alerts

Start the optional local stack from the repository root:

```powershell
docker compose -f observability/docker-compose.yml up -d
```

The host ports default to Jaeger `16686`/OTLP `4317`/`4318`, Prometheus `9090`, Alertmanager `9093`, and Grafana `3001`. If a local stack already uses them, set `JAEGER_UI_HOST_PORT`, `OTLP_GRPC_HOST_PORT`, `OTLP_HTTP_HOST_PORT`, `PROMETHEUS_HOST_PORT`, `ALERTMANAGER_HOST_PORT`, and/or `GRAFANA_HOST_PORT` before running Compose. Update `OTEL_EXPORTER_OTLP_ENDPOINT` to the selected host's OTLP/HTTP port. If the backend listens on another port, edit `observability/prometheus.yml`, or set `PROMETHEUS_CONFIG_FILE` to a compatible config file.

Configure `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318`, restart the backend, and open Jaeger at `http://localhost:16686`. The OTLP/HTTP exporter sends to `/v1/traces`; the graph job, named stages, and provider calls form nested spans. If preferred, point the OTLP endpoint at a compatible collector or Langfuse deployment; configure any required OTLP headers in the environment, and restrict access to traces.

Prometheus scrapes `http://host.docker.internal:3000/api/metrics`. In production the metrics route requires `METRICS_TOKEN` as a bearer token; configure the Prometheus scrape authorization through the deployment's secret store. The sample local Grafana credentials are `admin` / `admin`; change them before exposing Grafana beyond a local development machine. Grafana is at `http://localhost:3001` and loads the provisioned **Catalog to Reels · Runtime SLOs** dashboard. Prometheus rules cover terminal job intervention rate, provider failure/uncertain rate, p95 queue wait, and p95 reel-job duration. Firing alerts are visible in Prometheus and Alertmanager. Add an authenticated email, Slack, or webhook receiver in `observability/alertmanager.yml` for notifications; the local stack intentionally has no external notification destination.

Exported metrics use bounded labels only. They cover HTTP request/status/latency, provider-call outcome/latency, job outcome/duration, queue wait, graph-stage duration, live critic verdict counts, local-motion fallback count, and completed reel count. Offline evaluation metrics are reported separately and should not be interpreted as production accuracy.

## Offline visual-identity evaluation and release gate

The current benchmark is `backend/evals/critic-dataset-v2.json`, with 32 locally rendered synthetic image pairs. Eight are same-product controls, including lighting or background variations. Four categories have six cases each for changes in colour, silhouette, logo, and printed text. V2 corrects a printed-text case whose original and candidate were identical. The runner checks all inputs before calling the provider and stops if a case labeled as changed renders identical images. V1 remains available to interpret historical reports. Some recipes repeat, and the benchmark uses one synthetic product, so its case counts should not be treated as independent measurements of real product quality.

Run the real visual critic against all cases (this makes provider calls and paces requests at 5 seconds by default):

```powershell
$env:CRITIC_EVAL_MODE = 'establish-baseline'
npm run eval:critic -w backend
Remove-Item Env:CRITIC_EVAL_MODE
```

The runner requires the configured cloud-call gate and a seeded test tenant so calls are tenant-scoped and auditable. Eval calls use one provider attempt and a 60-second request timeout; repeated provider errors or a timeout open a circuit breaker and mark remaining cases skipped/error so the report can still block the release without hammering an unavailable provider. It writes a JSON report to `backend/evals/reports/`; baseline mode stores the accepted first baseline at `backend/evals/baselines/critic-baseline.json` only when every absolute gate passes. For a prompt/model candidate, supply that baseline:

```powershell
$env:CRITIC_EVAL_BASELINE = 'evals/baselines/critic-baseline.json'
npm run eval:critic -w backend
Remove-Item Env:CRITIC_EVAL_BASELINE
```

The release decision is **BLOCK** if there are fewer than 32 cases or 6 cases in any required slice, any model/schema/provider case errors, any changed item is falsely accepted as a pass, the unchanged-product false-reject rate exceeds 15%, the uncertain rate exceeds 15%, the dataset differs from baseline, or the configured baseline-regression tolerance is exceeded. The report includes the confusion counts, per-slice recall/pass rates, failed case IDs and explanations, prompt hash, model, and decision. Change `critic-release-gates.json` only through reviewed version control along with the dataset and reason.

The test suite verifies metric aggregation and that false acceptance blocks a release; it does not pretend to be a model-quality evaluation. A live baseline/candidate report and release decision must be retained to answer an interview question about an actual release. Record the first real failure and the prompt/model change it caused in `Impact/` only after a measured run; do not invent that story from synthetic expectations.

## Current limits

- The benchmark is synthetic and small; passing it alone does not establish broad product identity accuracy.
- Alert rules are local examples; production SLO targets and an authenticated notification destination must be agreed with operators.
- Checkpoint retention is not automated yet.
- Model/prompt release comparison runs cost provider usage and remain behind `FREE_TIER_CONFIRMED`.
