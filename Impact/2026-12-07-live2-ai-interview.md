# Live2.ai interview research

Recorded 2026-12-07 for Catalog-to-Reels.

**Status: On hold for a future iteration.** This is an interview proposal. Start implementation only when Santhosh explicitly requests this iteration.

## Core problem

Live2.ai helps consumer brands understand social conversations and campaign performance, then use relevant content with verified rights in commerce channels. The [platform](https://live2.ai/) connects campaign audits, creator and trend intelligence, and content activation. Brand marketing and e-commerce teams are the operators. Shoppers experience the interactive content. Live2.ai's [shoppable-video product profile](https://www.linkedin.com/products/live2-ai-live2ai-interactive-shoppable-video/) features Rare Rabbit, Pee Safe, Swisse Wellness, and Drape Story.

## Proposed workflow and how to build it

Add an assistive product-matching step to the documented [Shoppable Videos catalog selection flow](https://docs.live2.ai/shoppable-videos). Take an approved creator video, sample frames and extract text or speech, retrieve product variants from that brand's catalog, and propose a SKU and timestamp range with supporting evidence. A merchant reviews the suggestions before publishing the clickable product tag. This proposal fits the website's UGC-to-commerce journey. It does not assert a gap in Live2.ai's current internal capabilities.

## Guardrails and reliability

Similar packaging, shades, blurred labels, expired creator permissions, and stale catalog records can lead to a wrong product link. Restrict retrieval to the brand's catalog, require explicit evidence for the exact SKU, abstain on ambiguity, and verify rights and product link eligibility when publishing. Use durable jobs, idempotent processing, bounded retries, and logs that connect the clip, timestamps, catalog version, model, evidence, and reviewer decision.

## Evaluation and impact

Use human-labeled retailer clips with lookalike variants, multi-product scenes, low visibility, and no-match examples. Measure wrong exact-SKU suggestions, coverage, reviewer corrections, and time to approval. Start with suggestions and measure the operating impact before considering more automation. These are proposed measurements.

Catalog-to-Reels already imports tenant catalogs, associates a reel with a known product, runs a claims reviewer with bounded catalog and shot reads, samples clips for a visual identity check, and supports retry, photo fallback, and human review. It persists jobs and checkpoints and records correlated logs. Its manual synthetic eval caught a confidently missed outline change. It also exposed a mislabeled text fixture, corrected in v2. The corrected set has no new live quality result, and the manual gate does not control a deployment. See the [evaluation evidence](2026-12-07-evaluation-interview-answer.md).

## Interview answer

Live2.ai connects how brands understand social content with how they use it to sell. I would start with helping a merchant attach the right catalog variant to a creator video. The model would suggest a product and show its evidence, while application rules verify rights and catalog eligibility and a merchant approves the tag. My Catalog-to-Reels work gives me a related reliability example. We compared generated frames to a known source product and found that a critic could confidently miss a shape change. I would bring the same approach to verifying matches, recording evidence, and testing failure cases before giving a model authority to publish.
