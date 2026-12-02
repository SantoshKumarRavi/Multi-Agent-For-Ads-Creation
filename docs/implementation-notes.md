# Implementation and verification notes

## Configuration

The app uses a Supabase PostgreSQL session pooler with certificate and hostname verification. The private `grapes` schema stores users, catalog records, jobs, asset metadata, budgets and call logs. Media bytes are stored under `backend/media`. Normal startup requires `DATABASE_URL`; the embedded database is used for isolated automated tests only.

`npm run setup:piper` installs the Windows Piper release and the `en_US-ljspeech-medium` voice locally. The voice model card lists its training dataset as public domain. Piper synthesized a real voice sample and Groq Whisper returned word-level timestamps. ElevenLabs is optional and disabled by the current `TTS_PROVIDER=piper` setting.

`npm run seed` creates ten brand-isolated demo users (A through J) and verifies all logins. Usernames and generated passwords are in the ignored `backend/.env` file. Do not publish this file or reuse those credentials in a production deployment.

The Gemini 2.5 Flash generation endpoint returned HTTP 404 for this account despite appearing in the model listing. Google recommended `gemini-3.5-flash-lite`, which successfully generated structured text and vision output. The image adapter uses LangChain's `image_url` message format. The planner and director use schema-constrained JSON outputs. The schema must use an inclusive integer minimum because Google's response schema rejects `exclusiveMinimum`.

The app has no Weights & Biases Weave dependency, tracing middleware, or configured Weave environment variables. Calls from this backend use LangChain's Google integration directly. Other tools' routing or account settings are independent of this application.

## Media storage and redo visibility

When `SUPABASE_URL` and the server-side `SUPABASE_SECRET_KEY` are configured, startup verifies/creates a private `SUPABASE_STORAGE_BUCKET` (default `grapes-media`) and migrates available existing asset rows and successful generated clips to it. Uploaded photos, generated clips, composed shots and final reels use tenant/reel-scoped object keys. Authenticated app routes stream them through the backend, which verifies tenant ownership. FFmpeg uses a temporary working directory. The publishable key is not accepted as a server storage credential. Do not expose the secret key to Vite or the browser.

Shot progress and timestamped stage events are stored in PostgreSQL. Hugging Face generation uses the Gradio client's prediction flow, and progress updates continue while it waits for the provider result. If generation returns successfully but the file download fails, the response URL is saved before download, and later attempts retry only the download. If an earlier app version already lost that temporary URL, its uncertain provider call cannot be reconciled automatically. The user can explicitly start a fresh shot version, which can consume another provider run and app reservation. Generated-video output duration and Hugging Face GPU compute seconds remain distinct units.

Provider concurrency uses expiring slot leases, separate from held budget amounts. Active calls renew their leases. A confirmed ZeroGPU quota rejection releases its unused reservation, including legacy records previously marked uncertain for that exact rejection. Uncertain outcomes continue to hold the financial reservation, while their provider-slot lease expires after the configured provider timeout plus a 60-second margin. Busy jobs are requeued for 15 seconds with a saved waiting status. Capacity waiting preserves finished shots and does not itself trigger still-photo fallback.

Hugging Face client connection failures before submission have a separate error type with bounded retries. These failures release the unused budget reservation after retries are exhausted. Failures after submission remain uncertain. The generic job Retry endpoint explains when an uncertain call requires a fresh shot version. Worker error progress is attached to the latest unfinished shot, even when a redo job initially targeted an already completed hook.

On 3 December 2026, Brand D Product 3 (Leggings) was recovered after repeated connection failures. Its saved hero attempts had no downloadable result. A fresh hero version generated successfully and passed the identity critic at 99% confidence. The saved hook was reused, the CTA finished, and the final reel loaded in Chrome as a 720×1280 video of approximately 12.02 seconds with no media error. Brand D then had five finished reels and four genuine image-to-video reels.

## Rotation-directed hero retest on 2 December 2026

The Hoodie hero's first regenerated clip still looked like a push-in even though the identity critic passed. The next prompt held the camera framing fixed and explicitly rotated the hoodie about its vertical axis, then returned it to a front view. Sampled frames visibly changed from front to side and back. The critic passed at 99% confidence, and the assembled reel completed with five finished reels and two genuine image-to-video reels.

At the verification refresh, Hugging Face reported 109.40 GPU seconds and 3 runs remaining. The app's test caps were 200 shared video seconds and 60 for Brand A, with 100 shared credits and 30 for the brand. Recorded usage was 21 generated-video seconds and 6 app credits in each ledger. These app usage units remain separate from provider GPU seconds and runs.

## Live run on 2 December 2026

The selected public image-to-video Space was `Saravutw/WAN2.2_I2V_LIGHTNING_4-8step_custom`. Its published API described `frame_multiplier` choices as strings, but the actual endpoint rejected the string `"16"`; the correct accepted value was the integer `16`. That validation error used no GPU runs, verified using the provider's ZeroGPU quota API. Its reservation was retained and the corrected request retried. Accepted clips were conditioned on the original catalog photo. The critic sampled generated frames against the original photo and recorded attribute-level decisions.

The mock.shop batch produced the following outputs. FFprobe confirmed H.264 video, AAC audio, 720×1280 resolution and approximately 12.02 seconds for each final reel.

| Product | Final hero | Critic |
|---|---|---|
| Hoodie | Hugging Face image-to-video | pass |
| Black Sunnies | Hugging Face image-to-video | pass |
| High Top Sneakers | source-photo motion | source photo preserved |
| Men's T-shirt | source-photo motion | source photo preserved |
| Leggings | source-photo motion | source photo preserved |

The first run temporarily had only one genuine clip because one held reservation prevented other clips from starting before their concurrency wait expired. A targeted redo of the hoodie hero produced the second clip while reusing its hook and CTA assets. The prior batch and clip records were retained. `evidence/live-batch.json` contains the latest dashboard snapshot and `evidence/provider-smoke.json` contains the provider smoke results. These are local runtime evidence files and are ignored by Git.

The real vision critic also inspected a controlled fixture with an original red mug and a modified blue mug. It returned `fail` and identified the colour change. The fixture is synthetic. It demonstrates the real vision comparison path but does not guarantee detection of every product change.

## Reliability and remaining work

- Two-brand login and catalog isolation, duplicate requests, concurrency reservation, bounded 429 handling, resume from stored outputs, one-shot redo and FFmpeg composition are covered by automated tests. The actual cloud database was separately checked with concurrent reservations.
- In-flight external generation can have an ambiguous outcome after a disconnect. The app conservatively keeps the reservation and marks the job `needs_person`; an operator must reconcile the provider result before retrying.
- A real process-kill/restart during a live provider call remains to be demonstrated. The in-memory automated graph test simulates interruption after a completed shot.
- The dashboard reads Hugging Face's ZeroGPU quota API when the configured token permits it. Gemini and Groq remaining account balances are unavailable from this app. The application tracks its own generated-video seconds and credits independently of provider GPU seconds.
- The dashboard refreshes the provider quota automatically and offers a manual refresh. Each product's shot details show the saved Budget Agent recommendation, reservation outcome, final method, critic result, provider calls and available shot versions. New budget-gate decisions are saved with timestamps and reasons. Older shots may lack an exact gate decision because it was not recorded at the time.
- For assignment testing, every signed-in account can enable the admin-editing checkbox on the quota page and edit the shared cap and its own brand cap. Brand identity comes from the session. Values are total limits, and cannot be reduced below used plus reserved amounts. These app limits measure output-video duration and app call credits, while Hugging Face reports GPU compute seconds and runs. They cannot be synced by copying values between those different units.
- The CSV import control is disabled in the interface and labeled as in development, awaiting end-to-end verification. The backend endpoint remains available for isolated automated tests.
- Sampled frames from the Hoodie hero show a distinct product rotation rather than only a push-in. The identity critic passed at 99% confidence. The app offers a fresh-generation action with a locked-camera rotation direction, and preserves the provider result URL so a failed media transfer can retry without another generation.
- The music bed is a locally generated tone. Review the reels and improve the music bed if the assignment's presentation quality needs it.
- A repository link and a 3–5 minute screen recording are still needed for submission. Review the output claims, product identity and playability before submitting.
