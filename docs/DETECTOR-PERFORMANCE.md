# Detector performance — этап 3

**Дата замеров:** 2026-12-18<br>
**Ветка:** `arena/01e6bee2-snoring-app`<br>
**Ограничение:** никаких точностных/клинических метрик здесь нет. Все измерения помечены как mock/synthetic либо unavailable; они не подменяют реальные устройства и разрешённый размеченный audio holdout.

## Краткая таблица

| Измерение                                            | Среда / вход                                                                                                                                     |                                                                                                                                                                           Результат | Что это означает                                                                                                                                                                                                                           |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Mock Worker request registry                         | Node в sandbox; 1,000 последовательных request → microtask result, без аудио и модели                                                            |                                                      5.892 ms elapsed; 169,724.3 завершённых mock roundtrips/s; p50 0.0032 ms, p95 0.0055 ms, max 0.6781 ms; 0 pending по окончании | Только стоимость JS корреляции id/promise/timer и microtask в данном запуске. **Не** Worker IPC, inference latency, throughput AST/YAMNet или браузерный realtime. Воспроизводится скриптом ниже; один capture, системно-зависим.          |
| Full mock audio/model pipeline                       | Не измерено                                                                                                                                      |                                                                                                                                                                                   — | Для этапа нет законченного browser-worker harness, моделирующего реальный PCM transport + encode + scoring с достоверной нагрузкой. Registry mock — не заменитель полного mock inference.                                                  |
| Реальный AST v6 ONNX                                 | Node + `onnxruntime-web` WASM, синтетические нули, существующая sandbox                                                                          | Результат отсутствует. Memory guard завершил процесс через SIGTERM до получения результата; cgroup peak приблизился к установленному лимиту. `oom_kill` этой попытки не увеличился. | Нельзя дать latency, memory-per-session или realtime factor. Не повторять тот же профиль автоматически; требуется отдельное согласование runtime/resource profile. Это не доказывает, что AST в обычном браузере не работает или работает. |
| Реальная bundled YAMNet model в TFJS Node smoke test | Existing test `bundled YAMNet runs locally and returns the expected sound-class scores`; в двух прогонах функция теста заняла 1,348.7–1,467.6 ms |    PASS functional smoke; это не inference-only latency, так как включает setup/execute/assertions и не фиксирует warm/cold phases. Не использовать для throughput/realtime claims. | Тест подтверждает работающий local encoder path в Node backend для данного случая, но не браузерный Worker, длительный realtime режим или точность snore head.                                                                             |
| YAMNet / AST на реальном Safari / Chrome устройстве  | Не измерено                                                                                                                                      |                                                                                                                                                                                   — | Нужны поддерживаемый реальный браузер/устройство и memory instrumentation; смешивать с mock цифрами нельзя.                                                                                                                                |
| Capture/resample/window collector                    | Только unit tests на синтетических typed arrays                                                                                                  |                                                                                                                          Временные цифры не использовались как production benchmark | Тесты проверяют функциональные инварианты и chunk boundary, не скорость и не расход памяти на ночной записи.                                                                                                                               |

Mock цифры — замер одного запуска 1,000 последовательных операций с `performance.now()`, не агрегат серии/CI и не device-independent baseline. Таймаут Worker 30 s, init 60 s, head fetch 30 s — safety deadlines, не latency измерения.

## Воспроизведение mock измерения

```bash
npm exec tsx -- scripts/snore-training/benchmark-worker-mock.ts
```

Можно задать число итераций `ITERATIONS` от 1 до 100000. Скрипт намеренно выводит формулировку `no model or audio inference`; он не загружает ONNX/TFJS и не создаёт audio feature vectors. Число операций/с не следует использовать для расчёта ночного inference capacity.

## План корректного измерения модели

1. Зафиксировать устройство/OS/браузер, `AudioContext.sampleRate`, backend, browser build, модель/head version, warming policy и состояние энергосбережения.
2. Измерить отдельно холодную загрузку/init и прогретый inference; при этом не запускать непредусмотренные автоматические retries.
3. Для серии на синтетическом тоне/тишине/шуме записать latency p50/p95/p99, окна в секунду, audio realtime factor (`inference wall time / represented audio seconds`), peak process/cgroup memory и таймауты/ошибки.
4. Измерять AST и YAMNet отдельно; не объединять CPU/WASM/WebGL/Metal варианты. Mock Worker, если используется, публиковать в отдельной строке без вывода о модели.
5. Не включать реальные пользовательские записи и не отправлять аудио наружу. Метрики качества детекции требовали бы отдельной разрешённой размеченной выборки; этот документ их не содержит.
6. Для долгой записи выполнять 8/12 h soak на устройстве, проверять queue dropping через coverage, suspend/resume и persistence quota. Synthetic soak не доказывает поведение реальной ночи.

## Известное ограничение ресурса

Существующая stage-3 AST/WASM smoke попытка была остановлена sandbox memory guard до observable inference result (процесс завершился `-15`, cgroup приблизился к 3.70 GB профиля; `oom_kill` не изменился). Предыдущие stage-2 UI/общий cgroup SIGKILL описаны отдельно в [`QA-DEEP-AUDIT-STAGE-2.md`](QA-DEEP-AUDIT-STAGE-2.md). Причина общего давления не приписана отдельному процессу, инфраструктура не объявлена исправленной, третий полномасштабный тест ради повторов не запускался.
