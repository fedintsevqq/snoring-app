# ХрапаНет — независимый продуктовый аудит, этап 7

**Дата:** 18 декабря 2026 · **Ветка:** `arena/01e6bee2-snoring-app` (`pr_open`) · **Область:** текущие исходники, README и QA/product docs этапов 1–6; доступные официальные страницы десяти продуктов. Это аудит продукта/позиционирования, не клиническая оценка и не заключение о точности модели.

## Executive summary

ХрапаНет — русскоязычный local-first журнал ночного аудио для экспериментального исследования звуковых событий, с записью/восстановлением, локальной историей, ручной аннотацией, дневником факторов и расписаниями сигналов будильника. Сильнейшая ценность — управляемое локальное владение ночными записями плюс раздельное представление model candidate и пользовательской оценки. Основная продуктовая слабость — сложность первой ночи и утренней интерпретации: много режимов, статусов, графиков, ограничений платформы и терминов.

Позиционировать как **персональный локальный аудиодневник/исследовательский инструмент**, не как «AI-диагностику сна» или замену sleep study. Следующий этап — не набор новых функций: сначала верифицировать zero/partial/error states и сделать контролируемый UX audit + instrumentation по ключевым journeys. BUG-014 (непреднамеренное аудио при наведении) исправлен небольшим изменением с регрессионным assertion; крупных фич не внедрялось.

## Метод и пределы уверенности

- Reviewed `README.md`, feature/product docs, stage 2–6 QA reports, main sleep tools/components, tests and current interaction path.
- Competitor evidence and URLs: [`COMPETITOR-COMPARISON.md`](COMPETITOR-COMPARISON.md). Официальные vendor claims описывают заявленную функцию, но не подтверждают производительность или клиническую валидность.
- Не выполнено usability study с пользователями, browser/macOS field test, pricing audit или independent competitor app installation. PrimeNap current status uncertain.
- Не было evaluation на размеченных записях; никаких заявлений accuracy/recall/false positive rate нет.
- Результаты synthetic fake-indexeddb/Node остаются функциональными тестами/наблюдениями, не реальными browser latency, reliability или storage capacity guarantees.

## 16 направлений оценки текущего продукта

Оценки: **4 — явная опора/сильное покрытие; 3 — рабочая базовая способность с ограничением; 2 — неполно/повышенное UX-риск; 1 — нет достаточного покрытия или доказательства.** Баллы — продуктовая зрелость по доступным материалам, не точность алгоритма.

| Направление                          |  /4 | Конкретное наблюдение                                                                                             | Главный риск / следующий вопрос                                                                             |
| ------------------------------------ | --: | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 1. Ценность и позиционирование       |   3 | Local-first журнал аудио и candidate sound; README называет продукт experimental MVP.                             | Не дать фичам сна/будильника затмить основную задачу; проверить понятность value proposition.               |
| 2. Onboarding и запуск первой ночи   |   2 | Есть локальный profile/setup, mic check, permission flow.                                                         | Не доказано, что новичок понимает разрешения, модель fallback и необходимость оставить app открытым.        |
| 3. Запись и восстановление           |   4 | Pause/resume, segmented write, interrupted state/recovery и lifecycle fault tests; BUG-004/005/010/013 tracked.   | Реальный WebKit/Tauri/Mac hard interruption и длинная запись требуют manual QA.                             |
| 4. Извлечение/обработка аудио        |   3 | AST v6.2 local when assets present; YAMNet fallback; worker path.                                                 | Две разные модели влияют на сопоставимость; нужна видимая provenance/coverage. Качество не оценено.         |
| 5. Утренний результат                |   2 | NightDetail: candidate events, rate/time/share, model label, waveform, user review.                               | Первый экран конкурирует за внимание между цифрами и подробным графиком; 10-second scan не проверен.        |
| 6. Объяснимость/доверие              |   3 | Candidate labels, model name, uncertainty copy; no apnea/stage claim; manual review not overwriting model.        | Проверить, что «0», unknown, partial and unanalysed visually distinct everywhere.                           |
| 7. Личная история/тренды             |   3 | Period trend, prior-period comparison, calendar, local filters/search.                                            | Это described observations, small samples and incomplete nights need careful context.                       |
| 8. Факторы/журнал                    |   3 | Pre-sleep and morning notes/events; local journal; export excludes free-text from CSV.                            | Co-occurrence could be misread as causality; avoid inferential phrasing.                                    |
| 9. Приватность и владение данными    |   4 | No account/cloud audio upload by default; local IndexedDB and exports/deletion; no automatic feedback submission. | Local DB is not app-encrypted; Tauri mirrored copies and backups require explicit disclosure/QA.            |
| 10. Экспорт/совместимость            |   3 | JSON metadata/journal, CSV aggregate, individual audio; BUG-013 MIME selection fix.                               | No complete round-trip audio backup/restore; reports don’t constitute medical record.                       |
| 11. Alarm/wake readiness             |   2 | Multiple weekly schedules, sound, ring panel, stop/snooze, experimental quiet-window.                             | Requires awake/open app; no validated sleep phase; physical delivery under OS suspension unverified.        |
| 12. Accessibility                    |   3 | Semantic buttons/status/alerts, contrast testing, keyboard UI coverage.                                           | Real screen reader/focus journey not verified; audio interaction needed explicit intent (BUG-014).          |
| 13. Platform fit                     |   2 | Web/static build and Tauri desktop; macOS gets specific native path.                                              | No iPhone/Watch/HealthKit; web background capture unreliable; Windows/Linux manual work pending.            |
| 14. Reliability/performance evidence |   3 | QA tests and synthetic scale baseline through 3,000 nights.                                                       | One-run Node fake DB not browser/hardware benchmark; no real-device journey reliability.                    |
| 15. Privacy-respecting extensibility |   3 | Local feedback, journal and authorized MCP testing surface.                                                       | MCP can expose personal data/control app if trusted client; guard use with disposable profile.              |
| 16. Commercial/retention readiness   |   1 | No signup/paywall/cloud/analytics dependency in core; public repo docs indicate experimental MVP.                 | No validated retention, customer support/service policy, pricing or release product research in this audit. |

**Aggregate:** 44/64 as a diagnostic summary only; not a market score. Biggest quality leverage: simplify the morning result, make session constraints explicit before bedtime, and test access/privacy pathways before adding breadth.

## Этап 6 — отдельная оценка

### Delivered surface

- Alarm ring panel prioritizes alert/stop; schedule fields are hidden while ringing; snooze remains.
- Daily quote deterministic by local date/profile, no new remote call or profile fields.
- NightDetail waveform visualizes signal levels; the thresholds describe signal intensity only, not a snore event or a clinical rule.
- Recording MIME fallback corrected and regression-tested (BUG-013).
- Engineering evidence in `QA-ARCHITECTURE-STAGE-6.md`, `RESOURCE-LIFECYCLE.md`, `PERFORMANCE-BASELINE.md`, `SIGKILL-INVESTIGATION.md`, `TECHNICAL-DEBT-BACKLOG.md`.

### UX risk finding — BUG-014 (confirmed and corrected)

**Observed:** waveform segment had `onMouseEnter` and `onFocus` handlers invoking `playSample()`. Merely hovering a chart or moving keyboard focus could play a private recording without explicit request. This is confirmed by the event binding in `src/app/page.tsx`, not a hypothetical concern.

**Small correction:** playback now occurs only on explicit segment activation (`onClick`, which also supports native keyboard activation of the `<button>`); hover/focus no longer starts playback. Labels/tooltips explain click-to-play. Added a regression in `tests/ui.test.tsx`: hover leaves play count unchanged, then click starts expected sample at the requested clip boundary. BUG-014 is the next free ID after BUG-013. Do not treat this as a broad redesign; physical assistive-technology verification remains open.

### Other stage-6 product-level risks

- The visually red waveform bucket means higher input signal, not a detected snore. Keep legend/context explicit and avoid using it as a diagnosis cue.
- A “wake window” driven by sound/movement is experimental, not validated sleep-stage detection; no sleep-stage claim.
- Alarm behavior after system sleep, output loss or app suspension is not proven by DOM tests; carry hardware check as P1.
- Quotes are daily surface polish but should not distract from the record/analysis state in morning flow.

## Recommended next development stage

**Stage 8 — Morning clarity, journey validation and reliability evidence.** First work should be bounded to:

1. Conduct 5–8 moderated, synthetic-data usability sessions around first night, morning report, clip review, export and deletion; no health/user recording data collection.
2. Validate morning summary’s 10-second comprehension and error-state vocabulary; collect task completion and interpretation errors, not medical outcomes.
3. Manual Mac/Tauri test: mic permission, real short recording/playback, interrupt/recover, alarm ring/stop/snooze across wake/sleep, and audio export in disposable profile.
4. Add only small, evidence-backed fixes with regression tests; separately approve any substantial navigation/redesign.
5. Keep model evaluation as a separate track requiring an authorized, representative, consented, labeled dataset and prespecified metrics; do not change threshold/weights based on anecdote.

Suggested exit criteria: no unintentional audio playback; participants can distinguish `no result`, `analyzed zero`, and `interrupted`; product limitations accurately recalled; full QA suite and manual checklist results documented. These are proposed acceptance criteria, not previously achieved outcomes.

## Scope and decisions

No major feature, medical threshold, model retraining, cloud, analytics, account system, paid dependency, or visual redesign was implemented. No DMG/Actions/commit/push/merge/publication was performed. Five detailed deliverables: this report plus [`COMPETITOR-COMPARISON.md`](COMPETITOR-COMPARISON.md), [`USER-JOURNEYS.md`](USER-JOURNEYS.md), [`FEATURE-PRIORITIZATION.md`](FEATURE-PRIORITIZATION.md), [`product-roadmap-stage-7.md`](product-roadmap-stage-7.md).
