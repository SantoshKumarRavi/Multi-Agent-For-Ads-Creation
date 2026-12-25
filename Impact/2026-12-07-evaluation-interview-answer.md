# Interview story for the visual critic evaluation

Recorded 2026-12-07 for Catalog-to-Reels.

**Correction after inspecting the image recipes.** One of the three reported false accepts, `text-01`, was mislabeled. Both images read `ORIGINAL`. The other two case IDs, `shape-02` and `shape-06`, repeat the same square outline mutation. The historical BLOCK remains justified by two case results for a real shape change. The historical 12.5% includes a label error and duplicate shape inputs. The runner now defaults to dataset v2, where `text-01` changes `ORIGINAL` to `ORIG1NAL`. Before any model calls, the runner rejects identical image pairs labeled as changed. V2 has no measured model result yet.

## Core problem

Generated video can make a product look plausible while changing its silhouette or branding. The critic needed a repeatable check before its verdict could be trusted to approve generated footage.

## Solution and how it was built

The [runner](../backend/src/critic-eval.ts) sends labeled image pairs through the same visual critic used by the application. It records the model, prompt hash, dataset version, scores by category, failed case IDs, and the gate decision.

## Guardrails and quality controls

The [gate](../backend/evals/critic-release-gates.json) requires at least 32 cases and six per category, zero false accepts, zero run errors, and false rejection and uncertainty rates of at most 15% each. Baseline mode saves an accepted baseline only on a passing run.

## Evaluation and regression testing

The [synthetic dataset](../backend/evals/critic-dataset-v1.json) has eight unchanged controls and six examples each for changes in color, silhouette, logo, and printed text. The [gate tests](../backend/test/critic-eval.test.ts) cover metric and gate behavior. Broader real product coverage and an accepted baseline remain open.

## Impact

The [live report](../backend/evals/reports/2026-12-07T06-33-54-135Z-8679101e-8326-43e7-8bb7-e6f80862420c.json) recorded three false accepts out of 24 altered products and returned BLOCK. All eight unchanged controls passed. No baseline was promoted. Customer impact was unmeasured.

## Interview answer

“I built an evaluation harness for the visual critic in Catalog-to-Reels. The critic checks whether AI-generated footage preserves the original product. I ran 32 labeled synthetic image pairs through the application’s critic. Eight kept the product unchanged with lighting or background variations, and 24 changed its color, silhouette, logo, or printed text. I tracked false accepts, false rejects, uncertainty, and detection by category. The release gate required zero false accepts and zero run errors, with false rejection and uncertainty capped at 15% each.

“One case changed the mug’s silhouette, and the critic confidently said it matched. I revised the prompt to compare proportions and visible lettering explicitly. The rerun still missed the shape change, so the harness returned BLOCK. When I inspected the flagged cases, I also found a text example with identical lettering in both images that was labeled as changed. I corrected it in a new dataset version and added a check to prevent that labeling mistake from being scored again.”

## Resume draft

Built a 32-case evaluation harness for an AI visual critic, using prompt version tracking and release gates to catch a silhouette mismatch and a benchmark labeling defect before baseline approval.

## Unknowns to confirm

Use first person for the parts Santhosh personally owned. The recorded decision applies to the critic candidate and baseline approval. Any effect on a production rollout would require separate evidence.

## Evidence reviewed

See the [role requirements audit](2026-12-07-role-requirements-audit.md) for the prompt revision and rerun history.

## Code walkthrough for one case

1. The [dataset](../backend/evals/critic-dataset-v1.json) says `shape-02` should return `fail` because it changes the mug to the `square` shape. This expected answer stays in the evaluator.
2. The [runner](../backend/src/critic-eval.ts) creates the original and modified mug images from SVG, renders them as PNGs with Sharp, and calls `Agents.critic()` with the title and the two images. The same critic method handles live product footage, where [Media](../backend/src/media.ts) supplies the original photo and three sampled video frames instead of a synthetic pair.
3. The [agent](../backend/src/agents.ts) sends the images and the [critic prompt](../backend/src/prompts.ts) to the model. It validates the returned verdict and confidence. The runner records the actual verdict next to the expected verdict, plus the model and prompt hash for the run.
4. The [scorer](../backend/src/evals/metrics.ts) counts `expected=fail` and `actual=pass` as a false accept. The saved report shows this happened on `shape-02`, `shape-06`, and `text-01`. Three false accepts divided by 24 altered cases gives 12.5%, exceeding the zero threshold.
5. The runner writes the JSON report and exits with code `2` when blocked. In baseline mode it only writes `critic-baseline.json` on a pass. The current gate runs through the manual `npm run eval:critic -w backend` command. The recorded block prevented baseline acceptance. There is no evidence of an Azure deployment being stopped by the command.

## What the block controls

Each eval run recreates the benchmark images from the dataset recipes and asks the critic for fresh verdicts under a new run ID. Scoring compares those verdicts to the expected answers during the same run. The call ledger stores structured responses and input metadata such as image count. The report stores aggregate metrics and failed cases with their IDs, expected and actual verdicts, and confidence when available. The ledger and report do not embed the image bytes.

Ground truth comes from how the synthetic examples were authored. For `shape-02`, the recipe deliberately changes the outline to the `square` variant, and its author sets `expected: fail` before any model calls. The harness does not do a fresh human annotation pass during evaluation. Reproduction means regenerating the same inputs and asking the critic again. If it returns `fail` on a rerun, that is a correct detection for that run. The three saved runs where `shape-02` returned `pass` at `1.0` show an observed repeated miss, with no guarantee about the next response. Repeated runs and a broader held-out dataset would help measure stability and generalization.

The live reviewer accepts model confidence values from 0 to 1 and changes a `pass` below 0.8 to `uncertain`. A wrong `pass` at 1.0 can still get through the runtime check. During a live job, a non-pass verdict causes the workflow to discard that clip and retry or fall back to source-photo motion. The separate benchmark can tell a confident pass is wrong because it has a known answer for the case. Its BLOCK result prevents that run from becoming the evaluation baseline. The application does not consult that result when choosing a critic model, and the pipeline does not invoke the evaluator. The report therefore provides evidence for a release decision without automatically disabling a model or blocking deployment.
