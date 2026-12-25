# Product-specific reel motion and production narration

Recorded December 9, 2026 for Grapes Creative Studio.

## Core problem

Hero shots repeatedly rotated because the Director and the image-to-video prompt steered the camera toward an arc or turntable. Photo mode used the same small zoom for every shot. Production used eSpeak NG after ElevenLabs returned HTTP 402, while the local setup used the Piper voice.

## Solution and how it was built

The workflow passes the product title, reference photo aspect ratio, and shot number to the motion selector. Image-to-video gets one product-appropriate camera direction. A second generation attempt changes the direction. Photo mode eases the camera through a push-in, pull-back, horizontal pan, rise, or descent on a padded portrait canvas. The saved shot asset includes the chosen photo move. When ElevenLabs returns a payment error, the production image tries the same Piper voice model used by local setup and retains eSpeak NG as a recovery option.

## Guardrails and quality controls

The image-to-video prompt preserves visible product identity and requires the whole product to stay in frame. The visual critic still compares generated frames against the source image before accepting a generated shot. Photo mode uses the original photo and keeps a frame margin. Groq supplies word timings for the rendered narration.

## Evaluation and regression testing

The build and all 22 automated tests passed. A focused FFmpeg check rendered all six camera paths using tall, wide, and square fixtures, verified the expected movement direction or scale change, and checked every frame for clipping. Linux Piper produced a valid speech WAV using the pinned voice. A production Beanie test reel completed all three shots and decoded as a 12.02 s 720 × 1280 MP4. In the first hero take the identity check passed, while manual frame review showed the Beanie tipping over. That observation led to an explicit fixed product pose in the prompt and a list of unwanted motions in the Space's negative prompt. The identity critic checks product attributes and does not score camera direction.

The follow-up regenerated only the hero on the same reel. The critic rejected the first new take because it added a logo patch to the cuff. The accepted retry kept the Beanie upright through the sampled frames while the framing and light shifted. Faint generated text appeared below the product in some frames.

## Impact

Production backend commit `971f0b8` makes varied motion available for new renders and gives production a local voice matching the local Piper setup. The Beanie test used a photo pull-back for its hook, a photo push-in for its call to action, and Piper for all three voice-overs after ElevenLabs returned HTTP 402. After regenerating the hero, the hook and call-to-action asset IDs matched the originals, and the reassembled MP4 decoded end to end. Business and user impact are unmeasured. [Production app](https://catalog-to-reels.vercel.app/)

## Interview answer

The product videos repeated a fixed turntable and a near-static photo zoom. I used the product title, photo proportions, and shot number to select the camera movement, and kept the identity critic on generated footage. I checked the movement and framing in FFmpeg across six camera paths and verified that the Linux deployment build could synthesize speech using the same Piper model configured for local development.

## Evidence

- `backend/src/motion.ts` defines motion selection and the FFmpeg animation paths.
- `backend/src/prompts.ts` defines the camera and reference-image instructions.
- `backend/src/media.ts` and `backend/src/workflow.ts` put them into the reel pipeline.
- `Dockerfile` pins the Piper release and voice model and runs synthesis during the image build.
