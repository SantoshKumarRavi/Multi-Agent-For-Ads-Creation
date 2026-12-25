# X launch week — Catalog to Reels

Goal: earn a few conversations with small ecommerce teams while learning whether catalog-first batch production is a real pain. This is a content bank, not permission to post seven repetitive ads. Publish at most one short post per day, vary the learning, and reply to a merchant's relevant question only when the reply answers it first. Do not mass-reply to unrelated posts or claim customer outcomes we have not measured.

## Published 25 Dec 2026

[First build-in-public post](https://x.com/Santhoshbuilds/status/2136402663361380603): introduces the product, asks merchants which part of product video slows them down, and links the existing repository. X showed an account-discovery notice about limited visibility while the account builds engagement. No customer feedback had arrived at the first check.

[Live preview post](https://x.com/Santhoshbuilds/status/2136409046509146452): links the public preview, explains that it uses no AI/video calls, and asks store owners what they need before trying it.

The public page now has an interactive three-step sample walkthrough: catalog, storyboard, and human review. The sample never presents an output as generated. The API health endpoint responds, but the hosted workspace remains closed until the provider-call guard is deployed and the signed-in workflow is verified. Future posts should point to the walkthrough and describe workspace access as unavailable.

Update after the local workflow build: a single-machine mode can now create silent source-photo-motion drafts from a catalog without AI or hosted storage calls. This path is not available through the hosted link and needs a local Node.js + FFmpeg setup. The next post should explain that limitation and show the actual local output only after reviewing it; do not imply that the public page generates videos. Two posts were already published today, so wait until the next daily posting window.

## Next post — Ask about the review step

For a product video draft, what do you check before publishing—product accuracy, claims, or pacing? I made a short no-AI walkthrough of the review flow while hosted sign-in stays closed: https://catalog-to-reels.vercel.app. Which check catches issues for your store?

## Day 3 — Share a product lesson

For product ads, “the AI face looks real” isn’t enough. Mute the video and ask: can you still tell what’s being sold, and is the product shown accurately?

That’s why product identity checks and human review are part of the workflow I’m building.

## Day 4 — Cost transparency

AI video “credits” can hide the real cost: retries, failed generations, resolution and duration all change how many usable videos a plan buys.

I’m keeping live generation off the public preview until I can show the cost and limits clearly. Would a per-approved-video estimate be useful to your team?

## Day 5 — Ask for a workflow example

I’m looking for a few small ecommerce teams to sanity-check a catalog-to-video workflow. No sales pitch: I want to watch how you currently turn product photos into short videos and where the handoffs slow you down.

Reply with your store category if you’re open to a short product feedback chat.

## Day 6 — Build note

One reliability detail from Catalog to Reels: if a shot needs a revision, the workflow can regenerate that shot and reuse the other completed shots. That should make iteration cheaper and easier to inspect.

Next I’m measuring how often people actually need that revision.

## Day 7 — Learn and recap

This week I’m testing one question: do small stores need more product videos, or a clearer/cheaper path from product catalog to a video they trust enough to publish?

If you’ve tried catalog-to-video tools, what made you keep or abandon them?

## Reply policy

- Search relevant merchant conversations; answer the question in front of you before mentioning the product.
- Disclose that Catalog to Reels is your project and link only when the thread is directly about the problem it addresses.
- Avoid repetitive copy, unsolicited mass replies, fake testimonials, unsupported quality or savings claims, and any claim that the preview performs a live generation.
- Record replies, profile visits and demo clicks weekly. With 0 followers at baseline, prioritize useful conversations and learning over impression counts.
- Keep the live service status honest: the sample walkthrough is public; workspace sign-in and video generation are currently unavailable.

## Feedback loop

Public one-minute anonymous product survey: https://docs.google.com/forms/d/e/1FAIpQLScFRTf5wyGeaAhcOBgK0i9MADsjpLet-8CWXKQICCIdGrYfag/viewform?usp=publish-editor

Use the survey link sparingly in relevant conversations. It does not request email addresses; ask about workflow friction rather than soliciting personal or confidential business information.

## Product update · December 25, 2026

The public preview links to anonymous feedback and provides the silent sample reel for download. Two posts are already live today, so no additional post was sent. The X search did not surface a clearly relevant merchant help request, so no cold reply was sent. The production API health endpoint has recovered, but signed-in customer access remains disabled pending hosted workflow verification and a zero-cost provider gate. Use the next daily post for a useful product lesson or a specific customer-discovery invitation, and describe the public preview accurately.

