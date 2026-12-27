# W1 bilingual editorial QA preview (development only)

This is a UI/validation scaffold, not medical content or a product capability.
The real W1 document is deliberately not copied, bundled, fetched, or imported.
The only connected data is one synthetic nonmedical card and synthetic citation
metadata. Its example URLs demonstrate link rendering, not evidence for a claim.

## Explicit local developer preview

Only a development server with `NEXT_PUBLIC_VOX_W1_PREVIEW_QA=1` shows the panel
inside Vox medical help. Default is off. Production is always off even if that
flag is set; the medical panel uses a compile-time development-only lazy import
so the synthetic fixture and validator can be excluded from production assets.
The production build and QA desktop pipeline must not enable real W1 content
through this flag. No local storage, user query, recording, health data,
RAG retrieval, generated answer, diagnostic route, or automatic request is used.
The user explicitly chooses language/card; plain validated HTTPS links open only
when clicked. The preview labels the fixture as synthetic/unreviewed, not medical
advice or a health assessment.

## Validation and fail-closed boundaries

The adapter accepts bounded subsets of the draft schema for small synthetic tests
(1–12 cards, 1–3 claims per card, at most 24 claims total, 1–16 allowed source entries). It checks exact
fields, `AI_GENERATED_UNREVIEWED`, every eligibility/public/review flag false,
RU/EN translations, unique IDs, source attribution/notice/credit relationships,
canonical HTTPS URLs on fixed supported hosts, ISO date syntax, and actual SHA256
for both claim-text translations. Source metadata and review-hash fields are
validated for shape only; their presence does not mean evidence, rights, or review
has been validated. The fixture uses deliberately synthetic placeholder hashes.
The parser receives a local developer object; there is no runtime JSON upload.
A future raw-JSON import must reject duplicate object keys before parsing and use
an authenticated, size-bounded, independently approved payload, not this fixture.

## Before real educational W1 content

1. Independently validate each claim and translation against its precise source;
   verify evidence scope, version/date, rights/attribution, and corrections.
2. Record approved file SHA256, reviewed schema, claim-level evidence and rights
   receipt. Do not flip the draft flags or treat AI output as independent review.
3. Design a separate reviewed-content adapter and explicit reviewed manifest;
   this unreviewed parser intentionally rejects any promoted eligibility flag.
4. Review the content integration and test production/QA build exclusion, source
   links, accessibility under real WebViews, offline operation, no risky routing,
   and no personal data. Medical RAG/training/evaluation remains separate and
   disabled pending explicit independent validation and approval.
