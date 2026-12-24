# Этап 6 — базовая линия производительности

**Среда:** Node 22.22.3, V8, `fake-indexeddb`, synthetic fixtures, одиночный последовательный проход; текущая рабочая копия. Значения округлены до 0.01 ms. Время не является браузерным/macOS/disk benchmark. Размер данных — JSON-байты synthetic history metadata плюс один 32 KiB audio part для open-night, не измеренный размер реальных ночей. В каждом наборе 12 samples/night; каждая третья ночь имеет одну synthetic event.

## Synthetic history horizons

| Ночей | History read, ms | Candidate trend, ms | Diary stats, ms | Filter (30-day), ms | Open-night export, ms | Read/one-part bytes, approx | Heap used after read / RSS after read | IndexedDB tx: history + export |
| ----: | ---------------: | ------------------: | --------------: | ------------------: | --------------------: | --------------------------: | ------------------------------------: | -----------------------------: |
|     0 |             0.31 |                0.11 |            0.29 |                0.05 |                     — |                           0 |                         9.5 / 86.8 MB |                              1 |
|    30 |             5.00 |                1.06 |            0.09 |                0.07 |                  1.56 |                      54,144 |                        10.8 / 87.0 MB |                              2 |
|   180 |            17.11 |                0.73 |            0.17 |                0.04 |                  0.57 |                     161,200 |                        11.9 / 89.7 MB |                              2 |
|   365 |            30.24 |                1.09 |            0.23 |                0.02 |                  0.98 |                     293,380 |                        12.6 / 94.5 MB |                              2 |
| 1,095 |            58.05 |                4.10 |            0.85 |                0.05 |                  0.68 |                     814,941 |                       21.8 / 110.3 MB |                              2 |
| 3,000 |           104.65 |                6.12 |            3.05 |                0.14 |                  2.87 |                   2,178,286 |                       27.8 / 129.6 MB |                              2 |

- `getRecordingHistory()` uses one readonly transaction across `recordings` and `journal` (`openCursor` + `getAll`), returns recording metadata and normalizes rows. 3,000-history synthetic path produced 3,000 analyzed nights and 1,000 markers. The independent `getCandidateSoundTrend`, diary stats and filter operate on the returned in-memory data; they add no IndexedDB transaction in this measured sequence.
- `exportRecording(id)` for one night uses one additional readonly transaction across recordings/parts/journal. At zero nights no export request is issued.
- The filter fixture has 30 recent matching rows by date; empty search was measured (non-empty localized text search can format dates repeatedly and is not represented here).
- RSS is process RSS after the operation, not an isolated delta. Heap deltas were noisy (GC can reduce heap) and intentionally not treated as a linear per-night memory estimate.
- 0.5–105 ms single-run numbers in fake IndexedDB are functional timing observations only, not statistically sampled latency distributions.

## Требуемая таблица до/после optimization

| Операция                                   | До                                                            | После                                                                                                         | Улучшение         | Метод измерения                                                                                            |
| ------------------------------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------- |
| History read / stats / filter / open-night | Нет сопоставимого до-измерения на одинаковом runtime/fixtures | Synthetic values in table above                                                                               | **Не заявляется** | One run per horizon, Node + fake-indexeddb; разные предыдущие stage tests не являются контрольной baseline |
| React render count (`Home`)                | Нет production-equivalent React Profiler baseline             | Diagnostic onboarding snapshot: 5 commits by last sampled point, 317 DOM nodes; not general page render count | **Не заявляется** | Temporary React DevTools hook in isolated JSDOM test; diagnostic sampling only                             |
| Memory by age (0–3,000 nights)             | Нет matching browser benchmark                                | V8 after-read heap/RSS in table; GC and process startup included                                              | **Не заявляется** | `process.memoryUsage()` in synthetic Node process; fake-indexeddb stores data in memory                    |
| Night audio MIME normalization             | No playback-success latency benchmark                         | MIME-only regression test; no audio decoder in fake-indexeddb                                                 | **Не заявляется** | Verify exported Blob type for recording-level and segment-level generic MIME cases                         |

## Подтверждённые optimization scope

В данном этапе не применялся массовый `useMemo`/`useCallback`, не менялись medical thresholds/model, не переписывался `page.tsx`. Обнаруженный локальный `Array.from` для 76 waveform buckets и агрегация sound samples выполняются в `NightDetail` render; вероятно, стоит вынести/мемоизировать только при наличии profiler trace на реальной записи. `CandidateSoundTrend` уже memoizes periods/trends/calendar, но calendar day→recording matching повторяет `filter` на каждую ячейку и может быть O(days × month recordings); при текущем одном месяце и synthetic horizon это не доказано bottleneck, не изменено.

В `Home` snapshot не указывает на массовый re-render loop: 5 commits в коротком изолированном onboarding run, 317 DOM nodes, около 80 MB JS heap. Это не общая profiler baseline приложения; отсутствуют per-component render timings и browser committed duration.

## Bundle/dependency observations

- `npm ls --depth=0`: project direct dependencies match package.json versions in this checkout; npm also displays `@emnapi/runtime`, `@img/sharp-wasm32`, `tslib` as extraneous installed modules. No dependency was upgraded/removed. Recheck production chunks after final build; installed `node_modules` entries alone do not prove inclusion in the browser bundle.
- `next.config.ts` uses `output: "export"`, no `productionBrowserSourceMaps` flag, `images.unoptimized`; no server-only API is included as a Next route by that config.
- Heavy audio inference path is isolated to `snore-inference.worker.ts`, which lazily imports TensorFlow.js when worker message requires it. `snore-detection.ts` itself is imported by client `page.tsx` and creates Worker using `new URL(..., import.meta.url)`. Verify production artifact chunk separation rather than assuming every module is excluded from the initial UI bundle.
- No mass dependency edits were made. Static dependency list is not license/security/deep transitive audit; `npm audit`/network checks were not run.
- Production Webpack output after the official build: `.next/static/chunks` totals about **2.9 MiB raw** (sum reported by `du`, rounded); route `app/page-*.js` is **284,136 bytes**. Larger chunks include `037f...js` **406,356 bytes** (contains ONNX runtime identifiers) and `863...js` **1,074,689 bytes** (contains TensorFlow identifiers). React loadable manifest maps `audio-encoder.ts → onnxruntime-web` and `snore-inference.worker.ts → @tensorflow/tfjs` to on-demand chunk groups; they are not simply erased from the build. `find .next/static -name '*.map'` returned no files. These are raw emitted sizes, not transfer/gzip/initial-route accounting; the test does not model browser network/cache. The audio model files are separate assets and their download size is not included in this chunk total.
