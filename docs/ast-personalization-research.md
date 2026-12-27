# AST v6.2 personal acoustic review — disabled research foundation

The existing local YAMNet 1024-dimensional reviewed-example layer is unchanged.
AST has a different 768-dimensional representation: never convert, pad, or
reuse YAMNet examples or scores. The experimental evaluator in
`src/lib/ast-personalization-research.ts` intentionally has no runtime detector
integration, no storage, no network, no default enable switch, and returns
`enabled: false` even after passing verification. Factory weights, score
thresholds and night-level aggregation remain untouched.

## Input and consent

Use only explicitly opted-in, independently reviewed acoustic windows from the
enrolled person's solo recordings. Reviews are `sounds_like_snore` and
`other_sound`; unknown labels, shared-bedroom recordings, partner data and
health/clinical labels are outside this experiment. Negative reviews must be
real relevant non-snore sounds, not merely low model scores. Never record or
retain another person's identifiable audio/embedding without their own consent.
Use opaque local person/consent IDs, actual verified encoder/head SHA-256,
five-second 16 kHz AST embedding, and its actual factory window score. No raw
audio is accepted. Bound each evaluation to 100 examples, normalize finite
768-dimensional vectors, reject zero/malformed vectors and duplicates.

Group original recordings/copies/derived windows by capture lineage before
splitting into fit, calibration and locked verification. Provide separate
recording IDs and capture groups, at least two of each per class in each split
and at least six reviewed examples per class per split. This is a minimum
software guard, not a statistically sufficient study. The caller must attest
consent and provenance: the evaluator cannot identify the sleeper, verify legal
consent, measure overlap, or detect all near-duplicate/cross-night leakage.
No persistent collection or consent ledger is implemented here.

## Evaluation and release gate

Fit two normalized cosine centroids solely on fit captures. Select an
abstention margin from a fixed grid solely on calibration captures; review
suggestions are limited to factory window scores within 0.10 of the pinned
0.84 score boundary. Simulated decisions fall back to factory on abstention.
Require at least three correct suggestions per class, no wrong suggestions,
no previously correct decisions changed to errors, and positive improvement
over the factory **within the selected reviewed windows**. Apply the fixed
margin once to verification. Return only aggregate confusion counts, coverage,
regressions and margin, not embeddings or callable personalized classifier.
These are selected-window classification counts, not real-night FPR or a
validated probability estimate. Do not select or re-tune repeatedly on the
same verification holdout.

Before any opt-in detector integration, obtain additional independent nights and
reviewed difficult negatives, evaluate complete nights and untouched ESC-50
fold-3 against the frozen baseline, report sensitivity/FPR with uncertainty,
and predefine acceptable non-inferiority margins. Assess microphone/position
changes, household noise, partner ambiguity, privacy, retention/revocation,
on-device performance, and rollback to the unchanged factory. A passing synthetic
test or small personal verification set is insufficient. No medical inference,
apnea classification, AHI, clinical diagnosis, or cardiology recommendations
derive from this research experiment.
