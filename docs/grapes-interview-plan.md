# Catalog-to-video product and AI engineering interview plan

Use one project to demonstrate that you can take an AI workflow from product requirements to a working full-stack application. Start with a small D2C brand turning its own catalog into short vertical videos for human review. Offer paid pilots after the interview showcase, rights review, and cost measurement.

## Interview targets

| Target | What to show |
| --- | --- |
| Full-stack AI and agentic engineering | Walk through UI, API, state, structured handoffs, idempotency and provider recovery. Explain one measured regression. [Grazitti role benchmark](https://www.grazitti.com/job/full-stack-ai-engineer/) |
| Applied AI and forward deployment | Demonstrate a repeatable release, labeled evaluations, runtime tracing, and a measurable customer outcome. AWS lists orchestration and evaluation in an India production AI role. [AWS role benchmark](https://amazon.jobs/en-gb/jobs/10456171/solutions-architect) |
| Creative automation and AI video engineering | Compare the same source image across video engines, show the approved final reel and a shot correction, then explain creative throughput and provider cost. Check current listings with each employer. |

## Implementation order

| Priority | Deliverable | Evidence to bring |
| --- | --- | --- |
| P0 · Product flow | Import a brand CSV, start a new batch, follow progress, compare source with output, regenerate one shot, review, and download. Keep 9:16 as the first format. | One real catalog run with a playable output, one shot redo, and clear labels for generated footage and source-photo motion. |
| P0 · Reliability | Keep React, NestJS, LangGraph, Postgres, Supabase Storage and FFmpeg. Reuse persisted job leases and completed assets. Align job, reel and shot states. Retry safe transient failures with a bounded policy, resume downloads separately, and flag ambiguous provider submissions for an operator. | Worker restart during a controlled request, preserved completed shots, no duplicate provider submission, and a trace tying together job, shot version and provider outcome. |
| P0 · Hosted demo | Run API and render worker as separate processes from the same codebase. Use a container host with continuous workers, private storage, isolated demo data, secure sessions, persistent login rate limiting and restricted budget controls. | An invite-only demo with health checks and two isolated workspaces. Keep the local recording available as a fallback. [Render worker documentation](https://render.com/docs/background-workers) |
| P1 · Evaluation and operations | A first 32-case synthetic visual identity benchmark, per-slice metrics, explicit release gates, baseline comparison, correlated AI call records, OTel traces, runtime metrics, and a local dashboard are implemented. The live critic currently fails its gate with 3 false accepts, so do not call it release-ready. Next, improve critic behavior, grow an authorized held-out corpus, and validate traces and alerting on a running stack. | Show the blocked report and explain the exact failure and prompt change; show the gate preventing baseline acceptance. Then show a live trace/metrics view after starting the local observability stack. Keep business impact claims unmade until a pilot measures them. |
| P1 · Infrastructure and integration | Provision the chosen cloud deployment with Terraform after confirming the platform. Keep long-running FFmpeg rendering in a container. For AWS-focused interviews, explain whether a short callback belongs in Lambda and compare Postgres and DynamoDB access patterns. | Reproducible Docker build, successful CI run, deployment health, and one measured tradeoff. |
| P2 · Customer validation | Invite three small D2C brands after the hosted gates and rights review. Measure completion, creator review time, approval rate, cost per approved reel and willingness to pay. Prioritize brand kits, variations, localization, or more aspect ratios based on the feedback. | Pilot evidence before billing or adoption of an extra queue, MCP integration, vector retrieval, or model routing. |

## Rehearse a five-minute demo

1. **0:00–0:45** Explain the D2C workflow and show the source catalog and finished reel.
2. **0:45–2:00** Start a batch. Walk through Planner, Director, Product Claims Reviewer (which selects two tenant-scoped read tools), Budget and Critic, including typed output validation and the deterministic budget check. Open a prior recorded run while the new batch continues.
3. **2:00–3:15** Show an interrupted job or controlled download failure. Explain the saved state, lease, idempotency key, and when a timeout needs reconciliation. Use recorded evidence and label any simulated failures.
4. **3:15–4:15** Compare the original image with the hero shot, reject or regenerate one scene, then show the review decision and export.
5. **4:15–5:00** Explain the deployment and one measured limitation. Connect your NestJS, React and GKE experience to how you would own releases and incidents on their team.

Prepare answers to five follow-ups. Why did each agent need model judgment? What happens when a provider accepts a request but the response is lost? How do you isolate data and enforce costs? Which evaluations would catch a regression and what did the current critic gate block? What would cause you to add another worker or replace the queue?

## Baseline and release boundaries

- Existing evidence includes a mock.shop batch with playable renders, source-photo fallback, real image-conditioned clips, a controlled color-change critic example, and simulated recovery coverage. A worker crash during a live provider call is still outstanding. See [implementation notes](implementation-notes.md).
- Keep the checkout private while rights are unconfirmed. Use owned or authorized assets for any interview material you share. Review the assessment terms, applicable licenses and permissions before publishing or charging. Use an independently built version if the terms prevent reuse.
- The branch includes manual product entry and selection, a read-only workflow view, hosted video adapters, and deployment scaffolding. Compare paid video models on owned assets and gather cost and approval evidence before adding subscription tiers. Hosted deployment, Terraform provisioning, evaluation reports, and paid pilots remain separate milestones.
