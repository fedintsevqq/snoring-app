# Этап 6 — архитектурный аудит, оптимизация и устойчивость

**Дата:** 2026-12-18 · **Ветка:** `arena/01e6bee2-snoring-app` (`pr_open`) · **основание:** сохранены накопленные изменения этапов 1–5 и параллельные файлы MCP/QA-runner/navigation/focus; никакие параллельные изменения не удалялись. Новые дефекты этапа 6 нумеруются с BUG-012.

## Краткий итог

- Продолжение расследования onboarding `SIGKILL` установило конкретную test-side проблему: однотестовый сценарий ждал исчезновения **любого** `role=dialog`, а не именно onboarding; в изоляции runner застревал после click/до cleanup. Замена повторного accessibility role query на удаление конкретного `.profile-onboarding` DOM node сохранила критерий и перевела isolated test в два последовательных PASS; named role-query оставался flaky и не был принят как final fix. Не было увеличения heap/timeout/retries. Причину внешнего `SIGKILL` как OOM не подтверждаем.
- Добавлены: заметный `aria-live` сигнал звонящего будильника с крупной primary stop кнопкой; ежедневная детерминированная мотивационная цитата, зависящая от локальной даты и профиля; доступные цветные участки уровня сигнала в NightDetail с прослушиванием до 6 секунд при hover/focus/click. Красный цвет описывает высокий уровень микрофона, не медицинский вывод.
- Исправлен экспортный MIME type: generic `application/octet-stream` segment type больше не перекрывает recording-level audio container; если metadata generic/blank, выбирается first typed `audio/*` chunk. Добавлен regression coverage. Браузерный decode реальной ночи/macOS в sandbox не воспроизводим, поэтому physical/browser confirmation остаётся ручным QA.
- Нет массового `page.tsx` refactor, threshold/model changes, dependency upgrades/removals или массовых hooks optimization. Baseline документ не заявляет ускорение без пары одинаковых measurements.
- Все пять обязательных отчётов этапа созданы; synthetic 0/30/180/365/1095/3000 measurement приведён в [`PERFORMANCE-BASELINE.md`](PERFORMANCE-BASELINE.md).

## Подтверждённые новые находки

### BUG-012 — isolated onboarding test застревал на широком dialog wait и процесс умирал

- **Проблема:** `waitFor(() => screen.queryByRole("dialog") === null)` ожидал отсутствие любого диалога после skip. В тесте нужен был лишь исчезнувший onboarding.
- **Первопричина на уровне кода:** async skip/save UI teardown ожидался повторным `queryByRole("dialog")` на DOM с активным onboarding. После click isolated runner мог застревать в wait до внешнего `SIGKILL`. Named role и DOM class selector дали отдельные PASS, но оставались flaky в последовательном runner.
- **Исправление:** ожидать durable profile state через `store.getSettings()` (`setupComplete`, очищенная `birthDate`), затем одним assertion проверить `.profile-onboarding === null`. Не ослабляли проверки, не меняли Node memory cap/timeouts/retries.
- **Proof:** старое условие isolated test получило SIGKILL; debug markers показывали last successful op `user.click("Пропустить")`, дальше зависал DOM teardown wait. Текущий storage-first вариант isolated PASS 1/1, test 1.04 s; финальный UI runner PASS 29/29 и официальный `npm test` PASS 295/295. Ранее три соседних onboarding tests PASS 3/3 с промежуточным query. Диагностика с last observed commit: RSS≈211 MB, heap≈80 MB, external≈9.6 MB, ArrayBuffers≈5.8 MB, DOM=317, commits=5; этого недостаточно доказать OOM или внешний killer. Почему broad query/teardown combination зависала в JSDOM, глубже не установлено.

### BUG-013 — segment MIME мог маскировать recording container при воспроизведении

- **Проблема:** `exportRecording()` выбирал `chunks.find(chunk => chunk.type)?.type` раньше зафиксированного recording MIME. Generic non-audio per-part label (например `application/octet-stream`) становился MIME общего Blob и мог приводить к `HTMLMediaElement.error`/невозможности декодировать сохранённую ночь при корректном metadata container.
- **Исправление:** использовать valid `recording.mimeType` (`audio/*`) как source of truth; иначе first typed `audio/*` chunk; иначе legacy fallback `audio/webm`. Blob bytes/order/integrity metadata не изменены.
- **Регрессия:** тест доказывает оба пути выбора MIME и сохранение фрагментов; targeted recovery/data integrity tests PASS. Это подтверждает ошибку MIME selection и защиту от этого сценария, но не утверждает, что каждый report о playback имел именно эту первопричину. Нужны реальные Safari/Tauri sample recordings на локальной disposable фикстуре без пользовательских данных.

## Alarm, quote и waveform UX

- Alarm ring path уже вызывает page callback `setShowAlarmPanel(true)` и переводит локальный `ringing` flag; добавлены отдельное компактное wake panel «Пора просыпаться», assertive `role=alert` и крупная `button-primary` «Остановить будильник» в верхней части окна (редактирование расписаний скрыто в ringing state), с сохранением snooze. В CSS поверх обычной панели есть высокий z-index для `.is-ringing` и reduced-motion variant. `alarm-panel` regression проверяет, что callback раскрывает ring dialog, выдаёт alert и сохраняет доступные stop/snooze controls; физическое OS alert не тестировалось.
- Цитата выбирается чистой функцией по локальному date key + профилю; имя отражается только в salutation, guest получает neutral copy. Нет медицинской персонализации, удалённых запросов или storage новых profile fields. `tests/daily-quote.test.ts` проверяет stable same-day selection and guest fallback.
- NightDetail waveform оставлен в существующем layout. 76 buckets: green calm vs red higher signal (`rms >= 0.08 || peak >= 0.24`); каждый существующий sample становится accessible button. Hover/focus/click берёт участок с `second - 1` и ограничивает clip 6 s. Эти visual thresholds не изменяют detector threshold/model и не трактуются как храп/диагноз. График метит «уровень сигнала», а не утверждает классификацию.

## Фактический state model записи

Подробный реестр в [`RESOURCE-LIFECYCLE.md`](RESOURCE-LIFECYCLE.md). React `mode` фактически только `idle | preparing | recording | saving`. `paused` — отдельный boolean; `Recording.status` отдельно хранит `recording | ready | interrupted`; `error` — notice/status, не mode; `completed` соответствует сохранённому `ready`.

```text
idle -> preparing -> recording -> saving -> idle
             |            |           |
             +-> idle     +---------->+ (stop/error/track end/quota/alarm)
                         paused flag toggles only within recording
```

Start guard проверяет current mode и active id ref. При preparation failure mode возвращается idle и stream/context release; если start не дал ни одного part, placeholder удаляется (BUG-004). При audio prefix/error/write failure — persisted interrupted/partial. Stop drains write queues and detector stop before final DB state. `completed`, `interrupted`, `error` не являются React mode transitions.

## React и async review

- `Home` выполняет несколько интервалов/таймеров с эффектами для elapsed, alarm/wake/storage/visibility; React mode/state обновляется только из effect/event handlers; callbacks, чьи значения меняются, передаются через refs (stop, alarm, MCP, sampler). Проверены request/version guards для startup settings, device selection, open-night/export, WakeLock и stale Worker reply.
- Быстрый `level`/`elapsed`/motion/analyzer updates ограничиваются существующей sampler cadence; измерений в браузерном React Profiler нет. Диагностические 5 commits — только тестовый onboarding, не утверждение об общем render budget.
- Candidate chart memoizes period filters/trend/calendar; NightDetail по каждому render считает 76 waveform buckets и итерацию samples. Оптимизацию не вносили без profile evidence. Возможное O(days × monthRows) календарное сравнение оставлено backlog (см. [`TECHNICAL-DEBT-BACKLOG.md`](TECHNICAL-DEBT-BACKLOG.md)).
- В async catch review: teardown-driven `.catch(() => undefined)` встречается для AudioContext/WakeLock/cancel mirror cleanup, где cleanup failure уже обрабатывается/не может изменить главный результат. `Promise.all`/`race` и `void async` проверки Worker/recording/settings были прочитаны; bounded request registry, request IDs, `writeFailedRef`, queue drain и explicit partial result покрывают основные ошибки. Остались event-driven callbacks (MCP listener, native mirror) с console/error UI reporting; они не объявляют успешный write после failure.
- BUG-010/011 независимо перепроверяются в recovery/data-integrity suites; частичный отказ дополнительного personalization store остаётся видимым/повторяемым, основной audio store не rollback-ится после успешного удаления.

## Storage/data/perf/dependency audit

- Storage owners, release points, late events and outcome paths: [`RESOURCE-LIFECYCLE.md`](RESOURCE-LIFECYCLE.md).
- Synthetic scale: [`PERFORMANCE-BASELINE.md`](PERFORMANCE-BASELINE.md) — 0/30/180/365/1,095/3,000 history; one-run timings, approximate fixture bytes, heap/RSS, transaction count, stats/filter/export time. `fake-indexeddb` only; no real browser/drive benchmark.
- `npm ls --depth=0` shows declared framework/model dependencies and three `extraneous` installed nodes (`@emnapi/runtime`, `@img/sharp-wasm32`, `tslib`); no mass removal/upgrade. TFJS import is inside the inference Worker; output chunks are checked after production build. `next.config.ts` static export, no `productionBrowserSourceMaps` set. Bundle numbers and build outcome go in final run report if build output available.
- No actual private user recording/profile values used; no networked benchmark or user datasets.

## Recheck BUG-001—BUG-011

| ID      | Проверка исходного фикс/риск                                                                                                            | Stage 6 status                                                                                                                                 |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| BUG-001 | Concurrent archive upload start produces one accepted session/one 409; final upload remains intact                                      | Existing psg-upload regression stays in final npm test; no rewrite of session registry                                                         |
| BUG-002 | Restart removes abandoned temporary upload chunks/finalization, preserves completed archives                                            | Existing server test; no new upload behavior changes                                                                                           |
| BUG-003 | Alarm schedule list contrast/name/order and visible statuses                                                                            | Existing accessibility/alarm DOM tests; added ring active-state alert styling, no change to schedule data                                      |
| BUG-004 | Recorder start failure removes empty placeholder/releases microphone; post-part failure keeps interrupted data                          | Existing UI fault-injection; no lifecycle semantics changed                                                                                    |
| BUG-005 | Partial audio-window tail flush/coverage                                                                                                | Existing buffer tests; analysis thresholds unchanged                                                                                           |
| BUG-006 | Worker timeout, late/unknown response, stop/failure settles pending requests                                                            | Existing registry and snore detection tests; no timeout increased                                                                              |
| BUG-007 | Stereo channels downmixed consistently with training to mono                                                                            | Existing PCM test; no training/model change                                                                                                    |
| BUG-008 | Missing sample series remains absent, not zero                                                                                          | Existing sleep-insights tests; waveform only exposes sample buckets already present                                                            |
| BUG-009 | No analysis result remains explicitly unavailable, not zero events                                                                      | Existing trend tests; UI copy does not claim no snoring                                                                                        |
| BUG-010 | Missing trailing audio diagnostic should only count a tail when declared duration exceeds actual audio duration; preserve parts         | `recording-recovery-audio-integrity.test.ts`, includes 100 pause/resume test in preceding этап report; MIME change leaves diagnostic untouched |
| BUG-011 | Delete linked personal embeddings; partial failure reports primary deletion complete + retry path and keeps remaining local review rows | `data-integrity-stage5.test.ts` partial-storage failure regression; no silent success/rollback claim                                           |

## Финальная последовательность и результат

| Команда                | Результат                                                                                                                                                                                                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck`    | PASS                                                                                                                                                                                                                                                                                                                |
| `npm run lint`         | PASS                                                                                                                                                                                                                                                                                                                |
| `npm run format:check` | PASS                                                                                                                                                                                                                                                                                                                |
| `npm test`             | PASS: **295 total / 295 pass / 0 skipped / 0 crashed / 0 retried** (UI 29/29, alarm 25/25, unit/integration 241/241). Первый complete-chain attempt до обновления waveform class assertion остановился на UI test 24; после исправления теста на новые accessible waveform segments вся официальная цепочка прошла. |
| `npm run build`        | PASS: Next production static build (webpack), 5 static pages/header generation succeeded; TypeScript build checks also PASS                                                                                                                                                                                         |

Это финальные тестовые числа только для успешного официального run. Предыдущие этапы уже имеют исторические PASS/FAIL значения в `QA-DATA-INTEGRITY-STAGE-5.md`; они не складываются с 295.

## Новые документы этапа

- [`SIGKILL-INVESTIGATION.md`](SIGKILL-INVESTIGATION.md)
- [`RESOURCE-LIFECYCLE.md`](RESOURCE-LIFECYCLE.md)
- [`PERFORMANCE-BASELINE.md`](PERFORMANCE-BASELINE.md)
- [`TECHNICAL-DEBT-BACKLOG.md`](TECHNICAL-DEBT-BACKLOG.md)
- этот QA architecture report

## Вне scope / не выполнено

Не выполнялись `DMG`, GitHub Actions, commit, push, merge, публикация; dependency mass upgrade; mass hook memoization; threshold/model changes; browser/Mac wake lock/media decode validation. Old recordings/audio parts are not migrated or rewritten; exporter MIME correction applies at export boundary.
