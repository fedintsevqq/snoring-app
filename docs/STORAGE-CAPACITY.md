# Модель потребления пространства — ХрапаНет

Это **расчётная модель**, не измерение реального файла на диске. Фактический WebM/MP4/Ogg зависит от браузера, кодека, bitrate negotiation, пауз и final fragments; IndexedDB quota и WebView cache также платформозависимы. Для устойчивой оценки на реальном Mac нужен локальный эксперимент с каждым поддерживаемым режимом.

## Формулы и допущения

- UI принимает bitrate: **16, 20 или 32 kbit/s**.
- Payload audio: `bitrate × секунды ÷ 8`; 1 MiB = 1,048,576 bytes. Это нижняя расчётная оценка сырого потока без container/codec metadata и файловой системы.
- Ночные горизонты предполагают **8 часов записи за ночь**: 7 ночей = 56 часов; 30 = 240 ч; 365 = 2,920 ч.
- Analytics proxy: около **0.14 MiB на час** для одной compact JSON-текстовой точки/секунду (`second`, `rms`, `peak`, примерно 40 байт сериализованного текста на точку). Это не фактический IndexedDB allocation; JS structured-clone, B-tree, marker events и биометрические ряды могут отличаться/увеличить объём. Персональные embeddings могут быть дополнительными несколькими KiB на каждый оценённый пример; пользовательские биометрические импорты variable.
- Native extra copies: Desktop mirror содержит приблизительно вторую копию аудиопотока. Web: 0 extra mirror. JSON/CSV exports здесь не включены, т.к. они создаются по запросу в папке пользователя.
- В «Total baseline» показано **аудио + только описанный signal-sample proxy**. Это не верхняя граница и не размер резервной копии.

## Таблица расчёта

Все значения — MiB; в аудио- и итоговых ячейках порядок: **16 / 20 / 32 kbit/s**. Extra copies показывает объём дополнительного desktop mirror по тому же порядку.

| Длительность    |  Часы |       Audio payload (16/20/32) | Analytics proxy | Дополнительные копии — Web |     Дополнительная копия — Mac |  Total baseline Web (16/20/32) |  Total baseline Mac (16/20/32) |
| --------------- | ----: | -----------------------------: | --------------: | -------------------------: | -----------------------------: | -----------------------------: | -----------------------------: |
| 1 час           |     1 |               6.9 / 8.6 / 13.7 |             0.1 |                          0 |               6.9 / 8.6 / 13.7 |               7.0 / 8.7 / 13.8 |             13.9 / 17.3 / 27.5 |
| 8 часов         |     8 |            54.9 / 68.7 / 109.9 |             1.1 |                          0 |            54.9 / 68.7 / 109.9 |            56.0 / 69.8 / 111.0 |          110.9 / 138.5 / 220.9 |
| 12 часов        |    12 |           82.4 / 103.0 / 164.8 |             1.7 |                          0 |           82.4 / 103.0 / 164.8 |           84.1 / 104.7 / 166.5 |          166.5 / 207.7 / 331.3 |
| 24 часа         |    24 |          164.8 / 206.0 / 329.6 |             3.4 |                          0 |          164.8 / 206.0 / 329.6 |          168.2 / 209.4 / 333.0 |          333.0 / 415.4 / 662.6 |
| 7 ночей × 8 ч   |    56 |          384.5 / 480.7 / 769.0 |             7.8 |                          0 |          384.5 / 480.7 / 769.0 |          392.3 / 488.5 / 776.8 |        776.8 / 969.2 / 1,545.8 |
| 30 ночей × 8 ч  |   240 |    1,647.9 / 2,059.9 / 3,295.9 |            33.6 |                          0 |    1,647.9 / 2,059.9 / 3,295.9 |    1,681.5 / 2,093.5 / 3,329.5 |    3,329.4 / 4,153.4 / 6,625.4 |
| 365 ночей × 8 ч | 2,920 | 20,050.0 / 25,062.6 / 40,100.1 |           408.8 |                          0 | 20,050.0 / 25,062.6 / 40,100.1 | 20,458.8 / 25,471.4 / 40,508.9 | 40,508.8 / 50,534.0 / 80,609.0 |

Mac extra-copy values = nominal audio payload; Mac total adds 2× audio + analytics. Rounding can produce 0.1 MiB variation.

## Что ещё занимает место

- Local reviewed embeddings: dimension 1,024 values; serialized JS number vectors usually several KiB per example. Maximum 100 examples, plus one model layer. Precise structured-clone size not measured.
- Alarm custom melody: settings normalizer accepts bounded encoded data URL up to roughly 15 MiB decoded payload; actual decode/codec may differ. It is stored once inside settings, not audio mirror.
- Biometrics: user-selected import may contain many samples, bounded by parser/import policy; not part of raw audio model above.
- Browser/WebView cache: shipped JS, fonts, ONNX/YAMNet assets and cached resources are counted by OS quota estimates where supported but are not explicitly purgeable from app UI.
- User-created backup/export files outside app data are not included in app storage estimate. On Mac audio mirrors occupy app data folder and approximately double audio usage. This mirror is not a restore format.

## Предупреждения о свободном месте

- Before recording, the app reads `navigator.storage.estimate()` if available. A remaining estimated quota **below 80 MiB** triggers a warning. It is a fixed threshold, not based on selected duration/bitrate; it may be too cautious for a short capture or too optimistic for a long one.
- During capture, durable chunks are written periodically. `QuotaExceededError` halts further capture while keeping already committed chunks; failed/in-flight and memory-only parts cannot be promised. Queue overload also stops capture before unbounded RAM growth.
- Unsupported/rejected estimates appear as unknown, never as “0 bytes used”; UI cannot guarantee enough space where API returns unknown.
- Mac's IndexedDB data and filesystem mirror can fail independently. Mirror failure explicitly warns and cancels the mirror path while core IndexedDB capture continues; however physical disk-full, fsync and WebView behavior require Mac manual QA.
- Persistent-storage request is best effort and browser-controlled; `navigator.storage.persist()` false does not mean bytes are already lost and true does not replace backup.

## Контрольные замеры для Mac QA

For each 16/20/32 kbit/s option and 1/8/12 hour synthetic/local test, record before/after browser storage estimate, audio blob size, native mirror size, elapsed save time, memory high-water mark, and warnings. Do not collect/retain room audio for performance tests; use synthetic tone/noise and delete the fixture after checking. Never infer the physical number from this table alone.
