# Product roadmap — audited proposal 0.2.0–1.0.0

**Status:** proposal for decision; not an implementation plan approved for automatic execution. Version labels are target milestones, not release promises. Current code/docs identify `0.1.0` as experimental MVP. Do not claim a version shipped until release artifact and manual gates exist.

## Principles across all milestones

- Local-first audio and personal notes; no account, cloud upload or analytics in current scope.
- Treat detector output as candidate sound labels; no medical diagnosis, apnea/stage inference, numerical accuracy claims or model threshold changes absent prespecified evaluation.
- Preserve backward compatibility and recovery of existing local data.
- Every high-risk export, delete, audio playback and permission action must be intentional and clear.
- Manual platform QA is distinct from unit/UI test success.

## Milestones

| Version                                       | Outcome / user value                                                           | Scope candidate                                                                                                                                                                                             | Exit evidence / gates                                                                                                                            | Not included                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| **0.2.0 — ясный первый цикл**                 | Make the first recording and morning interpretation understandable             | first-night readiness copy; morning report prototype using current fields; distinguish analyzed 0 / unavailable / interrupted; explicit playback semantics (BUG-014 narrow fix already in current worktree) | synthetic-data usability sessions; keyboard + screen reader review; regression tests; no accidental playback; no new personal data fields        | redesign, new score, clinical advice, remote service                                                                 |
| **0.3.0 — проверенная надёжность**            | Improve confidence in recording/alarm and recovery on supported desktop        | browser-native generated audio fixture; Mac/Tauri manual recording, export, recovery and alarm test plan; responsive/zoom verification                                                                      | results across supported macOS/browser versions; test logs; known limitations published; existing `npm test`, typecheck, lint, format, web build | DMG/signing/release pipeline changes unless separately requested; hardware-dependent guarantees beyond tested matrix |
| **0.4.0 — прозрачная история**                | Let a user interpret model and journal changes without implying causality      | audit per-night model/coverage provenance display; refine local trend labels and small-sample/partial-night context; export content preview design                                                          | history edge-case regression suite; content comprehension study; privacy review                                                                  | change detector thresholds, accuracy claims, inference-driven health suggestions                                     |
| **0.5.0 — безопасный экспорт**                | Make local data portability and deletion easier to understand                  | design (not default implementation) of complete backup/restore; include audio only after conflict, integrity, versioning, encryption and consent design; export scope preview                               | threat model, fixture compatibility plan, restore/rollback simulation, explicit user approval                                                    | automatic sync, server/cloud storage, silent overwrite                                                               |
| **0.6.0 — accessibility and platform finish** | Improve usable access in desktop/web for more people                           | keyboard/screen-reader/remediation pass; copy/contrast/zoom improvements; focused OS alarm feedback if manual QA confirms an issue                                                                          | AT matrix, WCAG-informed issues with reproducible results, platform smoke tests                                                                  | native mobile companion, claims of full compliance before audit                                                      |
| **0.7.0 — localization readiness**            | Prepare for a second locale without mixed-language screens                     | inventory/extract strings, date/time/unit strategy, full copy review for Russian; evaluate English translation demand                                                                                       | all visible strings mapped; QA both locales; correct DST/time formats                                                                            | half-translated toggle; automated machine-only medical text                                                          |
| **0.8.0 — evidence-ready evaluation tooling** | Enable a responsible future model evaluation without changing production model | separate research harness documentation; consent/licensing and label schema; prespecified split/metrics plan, aggregate-only evaluation report                                                              | dataset authorization, participant-level split, independent holdout, reproducibility and privacy review before any result claim                  | retraining/deployment until separate approval and quality gate                                                       |
| **0.9.0 — release candidate / data safety**   | Verify stability and limits before a wider release                             | freeze scope; local data migration/restore checklist; dependency/license/security review; manual Mac/Windows/Linux checks for currently claimed support; release support/privacy docs                       | all blocking defects resolved; recovery tested on fixtures; known platform matrix; quality checks PASS; release notes and rollback plan          | adding new feature in RC; CI/Actions/DMG runs are not part of this audit request                                     |
| **1.0.0 — dependable local diary**            | A stable, supportable local-first product with honest scope                    | ship only the feature set proven in 0.2–0.9; versioned local data compatibility; transparent limitations and user-controlled export/delete                                                                  | signed-off product, accessibility, privacy and platform gates; end-to-end manual QA; approved release process                                    | medical device positioning, diagnostic claims, cloud sync, unsupported platforms advertised as complete              |

## Recommended next stage (Stage 8)

Start with `0.2.0` discovery/validation work, not feature breadth:

1. 5–8 synthetic-data moderated sessions, focusing first night, 10-second morning scan, clip check, export, delete.
2. Mac/Tauri manual check for mic permission, short real record/playback, interruption recovery, alarm while app foreground and OS sleep/wake, export.
3. Real screen reader/keyboard/focus check for waveform; BUG-014 has a unit regression but needs human verification.
4. Write down what fails, how often, and which test/evidence supports it; only then propose small fixes.
5. Separate model evaluation track must first establish labeled/authorized dataset and metrics. No model changes in stage 8 by default.

### Decision gates

- **Privacy gate:** no network transmission of personal audio/profile/journal; if a future proposal changes this, require separate threat model and consent decision.
- **Evidence gate:** no accuracy/clinical assertions from synthetic tests, vendor marketing, user anecdotes or unlabelled recordings.
- **Data gate:** no destructive migration or restore without backup/rollback and compatibility fixtures.
- **Platform gate:** never infer Mac/Windows/iOS behavior from JSDOM alone.
- **Scope gate:** significant redesign, native/mobile work, cloud/account/analytics or medical content needs explicit separate approval.

## Relationship to older planning

Existing [`product-roadmap.md`](product-roadmap.md) remains an earlier roadmap and contains useful constraints (validated stage waking, opt-in sync risks, localization, clinical review, UI automation and reliability). This stage-7 proposal adds release-shaped 0.2.0–1.0.0 milestones without silently replacing or implementing those decisions.
