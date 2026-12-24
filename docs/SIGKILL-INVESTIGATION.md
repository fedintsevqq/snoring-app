# Этап 6 — расследование SIGKILL onboarding UI

**Дата:** 2026-12-18 · **Ветка:** `arena/01e6bee2-snoring-app` · **scope:** только синтетические данные и локальные UI fixtures.

## Результат

Первоначальный failing case — `skipping onboarding recovers from an invalid legacy birth date` в `tests/ui.test.tsx`. Он не падал на утверждении данных профиля: тест проходил вход в onboarding и клик «Пропустить», затем зависал на broad wait `screen.queryByRole("dialog") === null`. В изоляции Node test worker заканчивался `SIGKILL` примерно через 18–22 секунды. Это **не доказательство OOM**.

Фикс теста: ожидать сохранения нормализованного профиля через IndexedDB и лишь затем одним DOM assertion проверить, что `.profile-onboarding` удалён. Это проверяет durable outcome и закрытие UI, не повторяет role/DOM query во время teardown и не увеличивает timeout, heap limit, retries или количество повторов.

## Контролируемые сравнения

| Сценарий                                                                                                                   | Операция/результат                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Только исходный onboarding case, старое broad query                                                                        | Fail: worker `SIGKILL`; 0 test results (harness `# tests 0`); около 19.7 s                                                                                                  |
| Тот же isolated case с временными progress markers                                                                         | Последний marker — сразу после `user.click("Пропустить")`; после этого выполнялся broad `queryByRole("dialog")` wait. До конца teardown/fixture cleanup выполнение не дошло |
| Промежуточный вариант с `queryByRole("dialog", { name: "Настроить профиль" })`                                             | Один PASS (test 1.52 s), затем другой isolated запуск снова SIGKILL; accessibility role query не оставляли как final fix                                                    |
| DOM class-selector wait как промежуточный вариант                                                                          | PASS 1/1 два раза, но снова flaky при последовательном runner; не принят как final fix                                                                                      |
| Текущий вариант: ожидание persisted profile через IndexedDB, затем один DOM assertion                                      | Isolated PASS 1/1; test 1.04 s, harness 2.17 s                                                                                                                              |
| Три onboarding-соседних сценария в одном sequential worker (first launch save → skip invalid legacy date → recommendation) | Ранее PASS 3/3; около 5.2 s. Этот результат относится к прежнему wait; обновлённый вариант будет перепроверен финальным suite                                               |
| Полный UI runner в финальном chain                                                                                         | PASS 29/29; вместе с alarm 25/25 и unit/integration 241/241 полный `npm test` дал 295/295 PASS, 0 skipped/crashed/retried                                                   |

Сравнение показало, что в isolated worker падение происходит после пользовательского click при ожидании конца async skip-flow. Broad role query зависал; DOM class-selector временно помогал, но оставался нестабилен в последовательном runner. Финальная проверка теперь сначала ждёт durable profile update через storage API, затем выполняет один assertion на unmount; полный официальный suite прошёл UI 29/29 и `npm test` 295/295. Причину внутреннего JSDOM/Testing Library stall и механизм внешнего SIGKILL не удалось точно установить; утверждать внутренний дефект библиотеки или OS OOM преждевременно. Реальный браузер здесь не запускался: это test-fixture isolation issue.

## Память и диагностические сигналы

К тесту временно подключались некоммитные диагностические хуки для `process.memoryUsage()`, React commit counts и числа DOM-узлов. На последнем наблюдаемом commit в однотестовом запуске: RSS около **211 MB**, `heapUsed` около **80 MB**, `external` около **9.6 MB**, `arrayBuffers` около **5.8 MB**, DOM **317 элементов**, React commits **5**. Ранее в wait видна синхронная пауза; диагностический interval, будучи unref'ed, не даёт непрерывного профиля на заблокированном worker. Эти значения — моментальный снимок, не peak и не полный time-series.

- Исходный Node limit: `--max-old-space-size=768`; его не повышали.
- Наблюдение системной RAM и отсутствие cgroup counter не позволяют назвать убийцу или исключить внешний лимит.
- В доступном коротком окне не видно доказательства unbounded JS heap/DOM growth (317 DOM nodes/5 React commits); из-за остановки диагностического worker полный trend и peak не известны.
- `free -h`, RSS одной выборки и exit signal `SIGKILL` недостаточны для диагноза OOM.
- `waitFor`/DOM-query fixture больше не ждёт исчезновения посторонних dialog roles. Тест не ослаблялся; ожидание теперь точнее проверяет обещанное действие.

## Что не запускалось

Не увеличивались memory cap, retries или timeout; не запускались многократные повторы для получения зелёного результата. Не запускались profiling-сборки, браузерный heap benchmark, Mac/Tauri, DMG или GitHub Actions. В данной среде нельзя подтвердить OS-level killer/cgroup OOM.

## Оставшийся риск и действие

Если `SIGKILL` появится на другом case, сохранить его полное имя, последний успешный marker/operation и process RSS/heap/external/arrayBuffers. Не применять общий timeout increase. Сначала проверить, что ожидание действительно ограничено конкретным UI элементом и что `finally` размонтирует fixture/удаляет IndexedDB.
