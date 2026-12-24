# Stage 17 — independent regression audit

Audit record: 2026-12-18. This catalog counts all uniquely named `node:test` cases across the repository's test files, including individually registered dynamic titles. Parameterized loops/matrices are counted once by their single test name, not once per input combination. Final verification: the complete `npm test` pipeline and `npm run build` both passed on 2026-12-18; `npm run typecheck`, `npm run lint`, `npm run format:check`, and `git diff --check` also passed. This documents web/test verification only, not native Mac readiness.

## Audit scope and findings

- Static catalog: **383 distinct, uniquely named test cases** in **57 files**; no duplicate titles. Requirement threshold: 200. The catalog-generation check runs from `npm test` via `scripts/verify-stage17-regression-scenarios.mjs`; template-based registrations are explicitly parsed and unsupported title patterns fail closed.
- Browser UI/alarms/morning report, storage/backup, recording lifecycle/recovery, analytics, privacy/security, worker/detector, desktop IPC behavior and accessibility checks are included. The added stage-14/15 tests are included.
- Reconciliation: the earlier **358** catalog counted only literal `test("title", ...)` calls and omitted 25 separately registered titles from the Stage 10 scenario list (its template-title registration loop). The old **361** figure was a historical runtime total at a different checkpoint (29 UI + 25 alarm + 7 morning-report + 300 unit/integration); it is not directly comparable to the then-incomplete static catalog. The current canonical run executes **383** tests: 30 UI + 25 alarm + 7 morning-report + 3 bedtime-scene + 3 desktop-actions + 3 modal-focus + 312 remaining Node tests. The 25-title scanner omission is fixed; all current named tests run, no test-loss evidence was found.
- Parameterized coverage is kept separate: matrix/fixture/cycle cases count once; specifically the 156-item history UX matrix is one named scenario, as are repeated pause/resume loops and large fixture-count sweeps. The separate load smoke is one scenario over 10,000 fixture nights, not 10,000 tests.
- Independent code review found and fixed **BUG-021** (desktop-actions tests were not in the canonical test script and lacked CSS/Tauri test shims) and **BUG-022** (alarm auto-stop mode could never satisfy the runtime stop predicate). Details follow.

### Defect register (continued after BUG-020)

| ID      | Severity          | Reproduction                                                                                                                                                                                                     | Resolution / evidence                                                                                                                                                                                                                                                                                                             |
| ------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BUG-021 | P2 test-coverage  | Run the desktop actions suite directly: CSS imports crashed the test module; after loader setup, teardown/event API mocks and stale audio fixtures masked real assertions. The suite was absent from `npm test`. | Registered a no-op CSS loader, Tauri event internals in the JSDOM harness, used recording fixtures with accurate byte/duration metadata, corrected a test-created live row, and added `bedtime-scene`, `desktop-actions`, and `modal-focus` suites to the canonical test script. `tests/desktop-actions.test.tsx` now passes 3/3. |
| BUG-022 | P1 automation     | Select auto-stop mode `alarm`; at a due target, `evaluateAutoStop` previously accepted `duration` and `time` only, so alarm mode always returned no stop reason.                                                 | Treat alarm targets as local wall-clock stop targets; the live resolver chooses the nearest enabled alarm and honors primary-alarm stop consent. `tests/night-automation-stage15.test.ts` covers due targets, weekday selection, and manual/alarm resolver behavior (6/6 pass).                                                   |
| BUG-023 | P2 audit accuracy | The stage-17 catalog parser counted only literal test title calls and silently omitted 25 named tests created from the Stage 10 scenario array.                                                                  | Extended the validator to parse generated titles and fail on unsupported template-based registrations; the canonical suite now validates 383 unique named scenarios across 57 files, including all 25 Stage 10 entries. `npm test` runs the validator.                                                                            |

### Load smoke

`tests/stage17-load-audit.test.ts` builds 10,000 synthetic, non-personal recording rows once and runs sorting, interruption filtering, observed-rate forecast, and selected-byte total. Latest focused run: PASS; one pass took 46.5 ms and reported a 4.6 MiB heap delta in this sandbox. These values are informational, environment-specific, and not a browser/device SLA. No massive repeated benchmark was run.

### Device/production checks explicitly not represented

No real microphone, Mac capture/AST, long suspend/resume on hardware, actual notification delivery while backgrounded, VoiceOver/NVDA/JAWS, physical 320px phone layout, native Tauri build, signing/notarization, or public release QA is claimed.

## Named scenario catalog (each row is one test; no parameter expansion)

|   # | Test file                                    | Scenario title                                                                                                       |
| --: | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
|   1 | `accessibility-contrast.test.ts`             | reported light/dark interface surfaces keep readable foreground contrast                                             |
|   2 | `accessibility-contrast.test.ts`             | night recording controls retain readable contrast and touch-size affordances                                         |
|   3 | `acoustic-motion.test.ts`                    | motion score handles phase wrap and responds to echo changes                                                         |
|   4 | `acoustic-motion.test.ts`                    | a failed echo calibration cannot emit false smart-wake movement signals                                              |
|   5 | `acoustic-motion.test.ts`                    | smart wake requires multiple recent movement signals inside the alarm window                                         |
|   6 | `acoustic-motion.test.ts`                    | rejects invalid motion-signal thresholds instead of waking without bursts                                            |
|   7 | `acoustic-motion.test.ts`                    | motion sensor setup disconnects every node when a graph connection fails                                             |
|   8 | `acoustic-motion.test.ts`                    | motion sensor setup cleans the graph if its worklet port cannot start                                                |
|   9 | `alarm-audio.test.ts`                        | custom alarm audio accepts supported lengths and rejects excessive decoded duration                                  |
|  10 | `alarm-audio.test.ts`                        | metadata duration probe releases its temporary Blob URL                                                              |
|  11 | `alarm-audio.test.ts`                        | missed alarms are skipped only after the one-hour grace window                                                       |
|  12 | `alarm-panel.test.tsx`                       | browser alarm settings use platform-neutral device wording                                                           |
|  13 | `alarm-panel.test.tsx`                       | saved alarm summary names each schedule, repeat days, and enabled state                                              |
|  14 | `alarm-panel.test.tsx`                       | saving the alarm persists it and reports that it was saved                                                           |
|  15 | `alarm-panel.test.tsx`                       | a settings refresh after a delayed alarm tick does not skip the due occurrence                                       |
|  16 | `alarm-panel.test.tsx`                       | a second alarm that becomes due while another is ringing is not skipped                                              |
|  17 | `alarm-panel.test.tsx`                       | re-enabling an alarm after its occurrence has passed schedules the next one                                          |
|  18 | `alarm-panel.test.tsx`                       | disabling a queued alarm while another rings cancels its old occurrence                                              |
|  19 | `alarm-panel.test.tsx`                       | batched alarm edits to separate repeat days preserve both selections                                                 |
|  20 | `alarm-panel.test.tsx`                       | alarm save keeps unrelated settings merged from another tab while it was pending                                     |
|  21 | `alarm-panel.test.tsx`                       | alarm controls stay locked during a save and expose later draft changes                                              |
|  22 | `alarm-panel.test.tsx`                       | a scheduled alarm opens its hidden panel so it can be stopped or snoozed                                             |
|  23 | `alarm-panel.test.tsx`                       | a later alarm with an earlier smart-wake window is not skipped                                                       |
|  24 | `alarm-panel.test.tsx`                       | when several alarms are overdue, the earliest scheduled occurrence rings first                                       |
|  25 | `alarm-panel.test.tsx`                       | overlapping smart-wake windows choose the alarm with the nearest scheduled time                                      |
|  26 | `alarm-panel.test.tsx`                       | snoozing one alarm does not suppress a different scheduled alarm                                                     |
|  27 | `alarm-panel.test.tsx`                       | snoozing an early smart-wake alarm delays its scheduled-time fallback                                                |
|  28 | `alarm-panel.test.tsx`                       | stopping an early smart-wake alarm prevents stale motion from ringing it again                                       |
|  29 | `alarm-panel.test.tsx`                       | alarm settings cannot be saved before a selected custom sound finishes loading                                       |
|  30 | `alarm-panel.test.tsx`                       | editing an alarm time cancels its pending snooze for the old occurrence                                              |
|  31 | `alarm-panel.test.tsx`                       | an unreadable saved custom alarm sound falls back to a tone instead of staying silent                                |
|  32 | `alarm-panel.test.tsx`                       | unreadable custom audio is rejected instead of replacing the alarm sound                                             |
|  33 | `alarm-panel.test.tsx`                       | a newer successful alarm save cancels the older saved-status timer                                                   |
|  34 | `alarm-panel.test.tsx`                       | invalid bedtime values cannot be silently replaced by settings normalization                                         |
|  35 | `alarm-panel.test.tsx`                       | invalid extra alarm times cannot be silently dropped by settings normalization                                       |
|  36 | `alarm-panel.test.tsx`                       | AudioContext construction failure is reported instead of silently showing a playing alarm                            |
|  37 | `analytics-stage9.test.ts`                   | Stage 9 metric semantics distinguish zero, missing data, and incomplete coverage                                     |
|  38 | `analytics-stage9.test.ts`                   | period filters include local calendar range boundaries without mutating inputs                                       |
|  39 | `analytics-stage9.test.ts`                   | overlapping detector markers merge to one interval episode without changing their raw metadata                       |
|  40 | `analytics-stage9.test.ts`                   | incomplete status without persisted result metadata stays unknown                                                    |
|  41 | `analytics-stage9.test.ts`                   | calendar handles leap February, year boundaries, multiple recordings, and zero result                                |
|  42 | `analytics-stage9.test.ts`                   | wall-clock heatmap eligibility rejects paused or legacy sessions with no trustworthy end timestamp                   |
|  43 | `analytics-stage9.test.ts`                   | DST spring gap and autumn repeated hour are split by actual local clock boundaries                                   |
|  44 | `analytics-stage9.test.ts`                   | hourly heatmap leaves uncovered cells null and combines repeated local-hour bins                                     |
|  45 | `analytics-stage9.test.ts`                   | median, IQR quantile, and observations handle empty/constant values                                                  |
|  46 | `analytics-stage9.test.ts`                   | fixed-seed 5000-case property checks for period filtering, median, and safe metrics                                  |
|  47 | `async-lock.test.ts`                         | releases a lock when disable is requested during a pending acquisition                                               |
|  48 | `async-lock.test.ts`                         | reacquires a lock if it becomes wanted while a release is pending                                                    |
|  49 | `audio-encoder.test.ts`                      | AST v6.2 uses non-overlapping five-second mono windows at 16 kHz                                                     |
|  50 | `audio-encoder.test.ts`                      | YAMNet requires TensorFlow only when its fallback encoder is selected                                                |
|  51 | `audio-encoder.test.ts`                      | YAMNet fallback reads a finite snoring class probability                                                             |
|  52 | `audio-encoder.test.ts`                      | AST classifier converts ONNX logits to a stable probability                                                          |
|  53 | `audio-window-buffer.test.ts`                | final partial AST window is zero-padded instead of silently ignored                                                  |
|  54 | `audio-window-buffer.test.ts`                | exact final boundary creates no duplicate window                                                                     |
|  55 | `audio-window-buffer.test.ts`                | overlapping windows preserve the hop grid and include only a new uncovered tail                                      |
|  56 | `audio-window-buffer.test.ts`                | short startup/tail clips get one padded analysis window with accurate sample offset                                  |
|  57 | `audio-window-buffer.test.ts`                | sample-index event timestamps remain within one 16 kHz sample over 8–12 active hours                                 |
|  58 | `backup-archive.test.ts`                     | backup archive validates its manifest, checksums, audio link, and Cyrillic journal in a round trip                   |
|  59 | `backup-archive.test.ts`                     | archive names reject traversal, absolute paths, backslashes, and empty components                                    |
|  60 | `backup-archive.test.ts`                     | ZIP parser refuses duplicate entry paths                                                                             |
|  61 | `backup-archive.test.ts`                     | backup validation refuses altered payload bytes                                                                      |
|  62 | `backup-restore-stage13.test.ts`             | restore skips journal and audio for a conflicting recording ID without overwriting local metadata                    |
|  63 | `backup-restore-stage13.test.ts`             | audio part restore is add-only and idempotent                                                                        |
|  64 | `bedtime-scene.test.tsx`                     | bedtime scene stays inactive when microphone recording fails to start                                                |
|  65 | `bedtime-scene.test.tsx`                     | bedtime scene prevents a second recording start while the first is pending                                           |
|  66 | `bedtime-scene.test.tsx`                     | bedtime scene cannot close while an uncancellable recording start is pending                                         |
|  67 | `breathing-cycle-gate.test.ts`               | default breathing-cycle configuration matches the short-series gate                                                  |
|  68 | `breathing-cycle-gate.test.ts`               | two rhythmic bursts 1.8 seconds apart are enough to confirm a short snore series                                     |
|  69 | `breathing-cycle-gate.test.ts`               | breathing-cycle gate confirms regular bursts with EMA smoothing                                                      |
|  70 | `breathing-cycle-gate.test.ts`               | 15-second synthetic breathing series is accepted while continuous speech and a lone noise are rejected               |
|  71 | `breathing-cycle-gate.test.ts`               | one-off household burst and irregular bursts do not emit a snore event                                               |
|  72 | `breathing-cycle-gate.test.ts`               | cycle intervals within the configured bounds are accepted                                                            |
|  73 | `breathing-cycle-gate.test.ts`               | cycle gate rejects out-of-order timestamps and invalid configuration                                                 |
|  74 | `chronosense.test.ts`                        | ChronoSense aligns watch time series with audio event epoch timestamps                                               |
|  75 | `chronosense.test.ts`                        | provider joins future pause-like acoustic patterns to wearable changes by timestamp                                  |
|  76 | `chronosense.test.ts`                        | recurring pause-like acoustic annotations prompt cautious specialist guidance                                        |
|  77 | `chronosense.test.ts`                        | parses Health Auto Export metrics and binds only timestamps inside the selected night                                |
|  78 | `chronosense.test.ts`                        | wearable JSON provider validates, sorts, and ignores out-of-range values                                             |
|  79 | `clock-store.test.ts`                        | clock snapshot can be refreshed immediately when a backgrounded app returns                                          |
|  80 | `daily-quote.test.ts`                        | daily quote is stable for a profile and changes when the local date changes                                          |
|  81 | `daily-quote.test.ts`                        | daily quote falls back to a neutral salutation without profile details                                               |
|  82 | `data-integrity-stage5.test.ts`              | an aborted schema upgrade rolls back and leaves the previous database readable                                       |
|  83 | `data-integrity-stage5.test.ts`              | deleting a night also removes only its linked personal examples and retrains the local layer                         |
|  84 | `data-integrity-stage5.test.ts`              | partial personal-store deletion failure is explicit and leaves local review data available for retry                 |
|  85 | `data-integrity-stage5.test.ts`              | history remains readable across six compact synthetic retention horizons                                             |
|  86 | `deep-audit-property.test.ts`                | 100 injected IndexedDB transaction failures at different fragment indexes roll back atomically                       |
|  87 | `deep-audit-property.test.ts`                | 100 injected write failures at different queue positions do not poison later writes                                  |
|  88 | `deep-audit-property.test.ts`                | exhaustive lifecycle truth table covers 256 wake-lock races and all lease modes                                      |
|  89 | `deep-audit-property.test.ts`                | seeded 1,000-case event and duration properties preserve finite bounded metrics                                      |
|  90 | `deep-audit-property.test.ts`                | seeded 1,000-case nested settings patches are reversible and become no-ops                                           |
|  91 | `deep-audit-property.test.ts`                | 100 repeated normalized settings saves survive storage round trips unchanged                                         |
|  92 | `deep-audit-property.test.ts`                | 1,000 history rows with duplicate timestamps sort deterministically across repeat reads                              |
|  93 | `desktop-actions.test.tsx`                   | Mac recording does not confuse browser storage persistence with FileVault                                            |
|  94 | `desktop-actions.test.tsx`                   | Mac security help opens FileVault and audio export uses native save-dialog commands                                  |
|  95 | `desktop-actions.test.tsx`                   | Windows desktop exports use a browser download instead of Mac-only IPC                                               |
|  96 | `desktop-platform.test.ts`                   | Mac-only native services are not selected for Windows, Linux, or browsers                                            |
|  97 | `experiments-stage11.test.ts`                | experiment restore is add-only and keeps local choices on colliding IDs                                              |
|  98 | `export-names.test.ts`                       | repeated CSV exports get distinct, date-readable names                                                               |
|  99 | `export-names.test.ts`                       | repeated diary backups cannot silently reuse the same filename                                                       |
| 100 | `export-names.test.ts`                       | audio export names retain enough id characters to avoid prefix collisions                                            |
| 101 | `export-names.test.ts`                       | audio exports for separate recordings on the same date get distinct safe names                                       |
| 102 | `export-names.test.ts`                       | audio export names remain valid when stored start dates are corrupt                                                  |
| 103 | `feedback.test.ts`                           | support report only serializes explicitly supplied issue details and platform                                        |
| 104 | `fetch-snore-model.test.ts`                  | model fetcher parses SHA256SUMS paths and GNU binary markers                                                         |
| 105 | `mac-user-mcp.test.ts`                       | full Mac-user MCP requires explicit opt-in                                                                           |
| 106 | `mac-user-mcp.test.ts`                       | optional Mac-user MCP exposes bounded home-file and shell tools                                                      |
| 107 | `mcp-status.test.ts`                         | MCP app-status alarm summary omits custom audio payload and private schedule details                                 |
| 108 | `modal-focus.test.tsx`                       | Escape closes only the topmost modal when dialogs are nested                                                         |
| 109 | `modal-focus.test.tsx`                       | Escape follows the focused modal even if a background modal comes later in the DOM                                   |
| 110 | `modal-focus.test.tsx`                       | Tab navigation in stacked modals is trapped only by the topmost modal                                                |
| 111 | `morning-report-storage.test.ts`             | history and audio-availability checks compute metadata without reading stored Blob rows                              |
| 112 | `morning-report-storage.test.ts`             | morning check-in persists inside the existing NightJournal record                                                    |
| 113 | `morning-report-ui.test.tsx`                 | empty, loading, and active-recording states don't suggest a fabricated night                                         |
| 114 | `morning-report-ui.test.tsx`                 | completed night shows measured summary and doesn't autoplay clips                                                    |
| 115 | `morning-report-ui.test.tsx`                 | known zero events render as zero without a clip or autoplay                                                          |
| 116 | `morning-report-ui.test.tsx`                 | missing audio hides playback clips and preserves unknown quality as a visible status                                 |
| 117 | `morning-report-ui.test.tsx`                 | all report actions route to the existing app features                                                                |
| 118 | `morning-report-ui.test.tsx`                 | optional morning check-in saves only selected fields through the existing callback                                   |
| 119 | `morning-report-ui.test.tsx`                 | morning report component contains no autoplay attribute or direct media play call                                    |
| 120 | `morning-report.test.ts`                     | summary merges overlapping labels and reports known zero-event nights as zero                                        |
| 121 | `morning-report.test.ts`                     | missing metrics stay unknown rather than becoming zero, and zero-duration share is undefined                         |
| 122 | `morning-report.test.ts`                     | status copy distinguishes interrupted, missing audio, unavailable detector and partial analysis                      |
| 123 | `morning-report.test.ts`                     | short, overnight-long, and corrupted duration metadata use safe elapsed-time fallbacks                               |
| 124 | `morning-report.test.ts`                     | timeline labels known processed windows, missed coverage and overlapping event intervals                             |
| 125 | `morning-report.test.ts`                     | legacy aggregate coverage does not fabricate timed analysis gaps                                                     |
| 126 | `morning-report.test.ts`                     | comparisons exclude the current night, require model and coverage compatibility, and compute 7/30-night medians      |
| 127 | `morning-report.test.ts`                     | clip choice ranks scores, avoids overlap, limits count and spreads selections                                        |
| 128 | `morning-report.test.ts`                     | Russian plural forms and elapsed-time formatting handle edge counts                                                  |
| 129 | `morning-report.test.ts`                     | latest report ignores a next active recording and selects the most recent finished metadata                          |
| 130 | `morning-report.test.ts`                     | statistics are metadata-only and do not inspect recording samples or audio blobs                                     |
| 131 | `night-automation-stage15.test.ts`           | night automation settings default safely and normalize imported values                                               |
| 132 | `night-automation-stage15.test.ts`           | duration auto-stop counts active time and local-clock stop is wall-clock based                                       |
| 133 | `night-automation-stage15.test.ts`           | local clock targets roll to tomorrow and reject invalid clock inputs                                                 |
| 134 | `night-automation-stage15.test.ts`           | weekday reminder schedule skips disabled weekdays and a user-skipped date                                            |
| 135 | `night-automation-stage15.test.ts`           | alarm auto-stop chooses the nearest enabled repeat and ignores disabled or invalid schedules                         |
| 136 | `night-automation-stage15.test.ts`           | live auto-stop target resolver respects manual defaults and alarm stop consent                                       |
| 137 | `pcm-capture.test.ts`                        | PCM worklet downmixes stereo by the same channel mean used by training                                               |
| 138 | `pcm-capture.test.ts`                        | PCM worklet keeps mono samples exact across arbitrary input block boundaries                                         |
| 139 | `personal-insights-stage10.test.ts`          | Stage 10: 5,000 deterministic mathematical property checks for median and quartiles                                  |
| 140 | `personal-insights-stage10.test.ts`          | Stage 10: scales to zero through 3,000 nights without synthetic rows or lost dates                                   |
| 141 | `personal-insights-stage10.test.ts`          | Stage 10: empty history yields no observations                                                                       |
| 142 | `personal-insights-stage10.test.ts`          | Stage 10: active recording is ignored                                                                                |
| 143 | `personal-insights-stage10.test.ts`          | Stage 10: future recordings are ignored                                                                              |
| 144 | `personal-insights-stage10.test.ts`          | Stage 10: custom date range includes both local calendar endpoints                                                   |
| 145 | `personal-insights-stage10.test.ts`          | Stage 10: same local date combines recording sessions                                                                |
| 146 | `personal-insights-stage10.test.ts`          | Stage 10: representative session is latest on a multi-session date                                                   |
| 147 | `personal-insights-stage10.test.ts`          | Stage 10: unknown factor stays excluded instead of becoming no                                                       |
| 148 | `personal-insights-stage10.test.ts`          | Stage 10: explicit false is a known factor                                                                           |
| 149 | `personal-insights-stage10.test.ts`          | Stage 10: explicit true is a separate known group                                                                    |
| 150 | `personal-insights-stage10.test.ts`          | Stage 10: less than 95 percent coverage excludes snore rate                                                          |
| 151 | `personal-insights-stage10.test.ts`          | Stage 10: 95 percent coverage admits event rate and normalizes analyzed time                                         |
| 152 | `personal-insights-stage10.test.ts`          | Stage 10: event share requires complete coverage                                                                     |
| 153 | `personal-insights-stage10.test.ts`          | Stage 10: known zero analysis remains a valid zero                                                                   |
| 154 | `personal-insights-stage10.test.ts`          | Stage 10: group difference is percentage points for share                                                            |
| 155 | `personal-insights-stage10.test.ts`          | Stage 10: small groups are marked preliminary, not causal                                                            |
| 156 | `personal-insights-stage10.test.ts`          | Stage 10: five or more measured nights per group qualifies for extended description                                  |
| 157 | `personal-insights-stage10.test.ts`          | Stage 10: quartiles and IQR are present in group summaries                                                           |
| 158 | `personal-insights-stage10.test.ts`          | Stage 10: position is self-reported and categorized independently                                                    |
| 159 | `personal-insights-stage10.test.ts`          | Stage 10: morning check-in feeling is an independent factor                                                          |
| 160 | `personal-insights-stage10.test.ts`          | Stage 10: morning check-in congestion preserves yes/no distinction                                                   |
| 161 | `personal-insights-stage10.test.ts`          | Stage 10: morning check-in self-rating is used for rested metric                                                     |
| 162 | `personal-insights-stage10.test.ts`          | Stage 10: recording duration is explicitly labeled as recorded duration                                              |
| 163 | `personal-insights-stage10.test.ts`          | Stage 10: time grouping handles the midnight boundary circularly                                                     |
| 164 | `personal-insights-stage10.test.ts`          | Stage 10: regularity summary does not invent missing end times                                                       |
| 165 | `personal-insights-stage10.test.ts`          | Stage 10: removing a recording removes its row on recomputation                                                      |
| 166 | `personalization.test.ts`                    | personal review candidates are emitted only for supported 1024-d embeddings                                          |
| 167 | `personalization.test.ts`                    | personal layer requires multiple explicit examples of both labels                                                    |
| 168 | `personalization.test.ts`                    | personal threshold calibration waits for multiple nights and selects an individual operating point                   |
| 169 | `personalization.test.ts`                    | personal layer stays additive and preserves factory score when disabled                                              |
| 170 | `personalization.test.ts`                    | personal example writes and resets complete after IndexedDB commits                                                  |
| 171 | `personalization.test.ts`                    | personal training excludes examples outside borderline score range                                                   |
| 172 | `psg-upload.test.ts`                         | archive uploads are disabled by default                                                                              |
| 173 | `psg-upload.test.ts`                         | a server restart removes incomplete upload parts whose in-memory sessions were lost                                  |
| 174 | `psg-upload.test.ts`                         | a second tab cannot silently abort an active archive upload                                                          |
| 175 | `psg-upload.test.ts`                         | PSG upload API accepts a same-origin ZIP and saves it only in the data directory                                     |
| 176 | `psg-upload.test.ts`                         | AST model upload API stores a ZIP in the ignored model-uploads workspace                                             |
| 177 | `psg-upload.test.ts`                         | PSG upload API rejects uploads from a different origin                                                               |
| 178 | `qa-mcp.test.ts`                             | local MCP exposes fixed QA and macOS app tools over stdio                                                            |
| 179 | `qa-mcp.test.ts`                             | app tools relay a request through the configured local socket                                                        |
| 180 | `recording-lifecycle.test.ts`                | a stale wake-lock request retries only when current recording state still needs it                                   |
| 181 | `recording-lifecycle.test.ts`                | falls back when a selected microphone disappears or no longer matches                                                |
| 182 | `recording-lifecycle.test.ts`                | microphone capture retries with browser-default constraints after overconstraint failures                            |
| 183 | `recording-lifecycle.test.ts`                | a stalled microphone permission request times out and stops any stream granted later                                 |
| 184 | `recording-lifecycle.test.ts`                | microphone permission failures do not retry with weaker constraints                                                  |
| 185 | `recording-lifecycle.test.ts`                | recording startup requires at least one live microphone track                                                        |
| 186 | `recording-lifecycle.test.ts`                | stopping a paused recorder does not add time from the paused segment                                                 |
| 187 | `recording-lifecycle.test.ts`                | signal buckets preserve the valid zero-second start until their first samples are flushed                            |
| 188 | `recording-lifecycle.test.ts`                | signal buckets use their start time so the final interval stays inside the recording                                 |
| 189 | `recording-lifecycle.test.ts`                | elapsed recording segments use monotonic elapsed time and reject backward clocks                                     |
| 190 | `recording-lifecycle.test.ts`                | active preparation and finalization keep recording leases fresh without an active MediaRecorder                      |
| 191 | `recording-lifecycle.test.ts`                | 50 pause/resume cycles preserve active elapsed time and never produce negative segments                              |
| 192 | `recording-recovery-alarm-state.test.ts`     | alarm snoozes and dismissed occurrences survive reload and are cleared with local data                               |
| 193 | `recording-recovery-audio-integrity.test.ts` | export rejects a stored recording with no audio parts                                                                |
| 194 | `recording-recovery-audio-integrity.test.ts` | export keeps available chunks, diagnoses gaps, and uses the recording MIME type                                      |
| 195 | `recording-recovery-audio-integrity.test.ts` | export does not let a generic part MIME mask the audio container                                                     |
| 196 | `recording-recovery-audio-integrity.test.ts` | export counts and identifies missing trailing chunks without deleting available audio                                |
| 197 | `recording-recovery-audio-integrity.test.ts` | savePart cannot mutate a finalized recording but a pending recovery may resume                                       |
| 198 | `recording-recovery-audio-integrity.test.ts` | late finalization cannot overwrite an already-ready recording                                                        |
| 199 | `recording-recovery-audio-integrity.test.ts` | finishRecording clips stored and new acoustic events at final duration                                               |
| 200 | `recording-recovery-audio-integrity.test.ts` | replacing the last chunk with a shorter duration recalculates metadata from remaining parts                          |
| 201 | `recording-recovery-audio-integrity.test.ts` | export diagnostic reports declared size and duration drift without deleting parts                                    |
| 202 | `recording-recovery-history.test.ts`         | recovery scans candidates with a cursor instead of materializing full recording history                              |
| 203 | `recording-recovery-history.test.ts`         | history batches 1,000 nights and journals in one transaction while omitting heavy analysis payloads                  |
| 204 | `recording-recovery-indexeddb.test.ts`       | 8-, 12-, and 16-hour synthetic nights preserve all fragment order and metadata                                       |
| 205 | `recording-recovery-indexeddb.test.ts`       | simulated quota rollback of a chunk write leaves audio and metadata unchanged                                        |
| 206 | `recording-recovery-indexeddb.test.ts`       | abrupt transaction abort restores only the committed audio prefix during recovery                                    |
| 207 | `recording-recovery-indexeddb.test.ts`       | paused recording remains leased while elapsed duration and audio stay unchanged                                      |
| 208 | `recording-recovery-indexeddb.test.ts`       | concurrent tabs share the lease but unique chunk indexes retain accurate size and duration                           |
| 209 | `recording-recovery-indexeddb.test.ts`       | recording history reads do not materialize all audio-part rows with getAll                                           |
| 210 | `recording-recovery-queue.test.ts`           | bounded serialized queue preserves order, drains, and rejects overload without retaining it                          |
| 211 | `recording-recovery-queue.test.ts`           | failed write does not poison the following serialized write                                                          |
| 212 | `remedy-use-stage11.test.ts`                 | nightly remedy-use keeps unknown, explicit non-use, and use as distinct states                                       |
| 213 | `reports.test.ts`                            | CSV report exports useful aggregates without audio or free-text notes                                                |
| 214 | `reports.test.ts`                            | CSV report leaves all diary flags blank when no journal was entered                                                  |
| 215 | `reports.test.ts`                            | CSV report leaves newer diary fields blank when legacy notes never captured them                                     |
| 216 | `reports.test.ts`                            | CSV report neutralizes spreadsheet formulas in untrusted string values                                               |
| 217 | `reports.test.ts`                            | CSV report excludes out-of-range microphone samples instead of inflating aggregates                                  |
| 218 | `reports.test.ts`                            | CSV report does not double-count duplicate signal sample seconds                                                     |
| 219 | `reports.test.ts`                            | CSV report excludes samples outside a recording's duration                                                           |
| 220 | `reports.test.ts`                            | CSV report tolerates invalid signal samples and omits invalid dates                                                  |
| 221 | `security.test.ts`                           | CSP hashes only actual inline scripts and deduplicates identical blocks                                              |
| 222 | `security.test.ts`                           | web CSP permits only Arena preview embedding and blocks unsafe scripts                                               |
| 223 | `security.test.ts`                           | desktop bundler caches Windows tools in the workspace instead of the service profile                                 |
| 224 | `security.test.ts`                           | desktop CSP allows only required Tauri IPC and secure response headers                                               |
| 225 | `server.test.ts`                             | static server sets headers, serves HEAD safely, and rejects write methods                                            |
| 226 | `server.test.ts`                             | static server blocks encoded traversal, hidden paths, and symlink escapes                                            |
| 227 | `settings-sync.test.ts`                      | snore threshold is included in settings patches and survives save reconciliation                                     |
| 228 | `settings-sync.test.ts`                      | equivalent normalized alarm arrays do not create a false unsaved-settings patch                                      |
| 229 | `settings-sync.test.ts`                      | settings edits made while a save is pending remain visible instead of being discarded                                |
| 230 | `settings-sync.test.ts`                      | profile edits made during a profile save remain available as an unsaved draft                                        |
| 231 | `settings-sync.test.ts`                      | a non-profile save does not roll back a profile change from another tab                                              |
| 232 | `settings-sync.test.ts`                      | a non-profile save merges newer cross-tab profile fields with a local profile draft                                  |
| 233 | `settings-sync.test.ts`                      | startup rereads settings when a focus refresh overlaps initialization                                                |
| 234 | `settings-sync.test.ts`                      | startup keeps its last valid settings snapshot if a reconciliation read fails                                        |
| 235 | `single-flight.test.ts`                      | duplicate recording starts do not run while microphone preparation is pending                                        |
| 236 | `single-flight.test.ts`                      | a rejected start cannot leave the single-flight gate stuck                                                           |
| 237 | `sleep-insights.test.ts`                     | reports acoustic metrics as relative levels, never calibrated dB SPL                                                 |
| 238 | `sleep-insights.test.ts`                     | excludes out-of-duration and out-of-range signal samples from all trends                                             |
| 239 | `sleep-insights.test.ts`                     | does not double-count duplicate signal points at the same second                                                     |
| 240 | `sleep-insights.test.ts`                     | ignores signal samples at or after the recording duration                                                            |
| 241 | `sleep-insights.test.ts`                     | clips and merges overlapping candidate markers for a transparent night-share score                                   |
| 242 | `sleep-insights.test.ts`                     | clips recovered candidate events to the saved audio duration                                                         |
| 243 | `sleep-insights.test.ts`                     | ignores candidate events with model scores outside the probability range                                             |
| 244 | `sleep-insights.test.ts`                     | does not double-count duplicate ids in recovered candidate markers                                                   |
| 245 | `sleep-insights.test.ts`                     | candidate-sound trends do not double-count duplicate event ids                                                       |
| 246 | `sleep-insights.test.ts`                     | groups candidate-sound trends by elapsed recording time and marks partial nights                                     |
| 247 | `sleep-insights.test.ts`                     | does not count an incomplete night with zero analysis coverage as analyzed                                           |
| 248 | `sleep-insights.test.ts`                     | does not treat non-finite analysis coverage as a completed night                                                     |
| 249 | `sleep-insights.test.ts`                     | marks ready-status nights with low explicit coverage as partial                                                      |
| 250 | `sleep-insights.test.ts`                     | marks ready-status nights with invalid explicit coverage as partial                                                  |
| 251 | `sleep-insights.test.ts`                     | does not call a zero-coverage ready marker analyzed without events                                                   |
| 252 | `sleep-insights.test.ts`                     | keeps events after the first 24 hours in a dedicated trend bucket                                                    |
| 253 | `sleep-insights.test.ts`                     | handles long recordings with sample counts beyond JavaScript argument limits                                         |
| 254 | `sleep-insights.test.ts`                     | excludes zero-duration model events from counts and rates                                                            |
| 255 | `sleep-insights.test.ts`                     | does not fabricate rates or levels for empty, invalid or zero-duration nights                                        |
| 256 | `sleep-insights.test.ts`                     | rejects invalid quiet-duration inputs rather than waking immediately                                                 |
| 257 | `sleep-insights.test.ts`                     | returns no age when the supplied clock date is invalid                                                               |
| 258 | `sleep-insights.test.ts`                     | calculates adult-only profile helpers and chooses a quiet wake moment only by audio level                            |
| 259 | `sleep-insights.test.ts`                     | summarizes device, rest and symptom notes without counting partial audio analysis                                    |
| 260 | `sleep-insights.test.ts`                     | compares only fully user-reviewed candidate markers across equal periods                                             |
| 261 | `sleep-insights.test.ts`                     | candidate trend summary distinguishes unavailable analysis from a completed zero-marker result                       |
| 262 | `sleep-insights.test.ts`                     | candidate marker comparison refuses a directional claim until both periods contain two high-coverage ready nights    |
| 263 | `sleep-insights.test.ts`                     | candidate marker rate comparison normalizes different recording exposure and excludes partial and interrupted nights |
| 264 | `snore-detection.test.ts`                    | streaming resampler keeps phase continuous across audio worklet blocks                                               |
| 265 | `snore-detection.test.ts`                    | streaming resampling is identical regardless of worklet block boundaries                                             |
| 266 | `snore-detection.test.ts`                    | event tracker requires consecutive windows and merges one sound into one marker                                      |
| 267 | `snore-detection.test.ts`                    | missing or inaccessible local v6 assets quietly select the fallback detector                                         |
| 268 | `snore-detection.test.ts`                    | calibrated head threshold is the default unless a user or personal threshold overrides it                            |
| 269 | `snore-detection.test.ts`                    | model confidence values must be finite probabilities before marking inference complete                               |
| 270 | `snore-detection.test.ts`                    | v4 linear head scores normalized YAMNet embeddings                                                                   |
| 271 | `snore-detection.test.ts`                    | YAMNet head parser retains its calibrated threshold without bundling trained weights                                 |
| 272 | `snore-detection.test.ts`                    | head parser accepts the v5 dual-output artifact while preserving the v4 adapter                                      |
| 273 | `snore-detection.test.ts`                    | v6.2 head uses the calibrated threshold and ONNX logits as the score source                                          |
| 274 | `snore-detection.test.ts`                    | AST hysteresis requires two strong adjacent windows and holds events at 80% threshold                                |
| 275 | `snore-detection.test.ts`                    | event tracker ignores scores outside the model probability range                                                     |
| 276 | `snore-detection.test.ts`                    | event tracker rejects negative relative offsets before they reach persistence                                        |
| 277 | `snore-detection.test.ts`                    | event tracker closes a marker across a missing inference interval                                                    |
| 278 | `snore-detection.test.ts`                    | worklet port startup failure removes its listener and cleans the audio graph                                         |
| 279 | `snore-detection.test.ts`                    | bundled YAMNet runs locally and returns the expected sound-class scores                                              |
| 280 | `snore-detection.test.ts`                    | bundled YAMNet files match their pinned SHA-256 provenance                                                           |
| 281 | `snore-training.test.ts`                     | manifest requires rights clearance and retains annotation provenance                                                 |
| 282 | `snore-training.test.ts`                     | manifest preserves validated auxiliary respiratory pattern targets                                                   |
| 283 | `snore-training.test.ts`                     | group split is repeatable and keeps every fragment of a person together                                              |
| 284 | `snore-training.test.ts`                     | manifest sampling is capped per source, class and group-based split                                                  |
| 285 | `snore-training.test.ts`                     | weak labels are never sampled for validation or test                                                                 |
| 286 | `snore-training.test.ts`                     | decodes WAV and extracts the exact YAMNet 16 kHz input window                                                        |
| 287 | `snore-training.test.ts`                     | whole-wave resampling matches the streaming YAMNet window grid                                                       |
| 288 | `snore-training.test.ts`                     | classifier normalization, prediction and threshold metrics are transparent                                           |
| 289 | `stage17-load-audit.test.ts`                 | single-pass 10,000-night storage dashboard load smoke stays complete and ordered                                     |
| 290 | `storage-management-stage14.test.ts`         | audio-only cleanup atomically preserves night analytics and journal, then archive restore adds audio back            |
| 291 | `storage-management-stage14.test.ts`         | storage diagnostics are read-only and report orphan and size discrepancies                                           |
| 292 | `storage-management-stage14.test.ts`         | storage forecasts and list helpers behave with 0, 1, 100, 365, 1095 and 3000 fixture nights                          |
| 293 | `storage-management-stage14.test.ts`         | active recordings reject a cleanup lease and leave every audio part untouched                                        |
| 294 | `storage.test.ts`                            | storage estimates degrade safely on rejected or inconsistent browser reports                                         |
| 295 | `storage.test.ts`                            | normalizes malformed recording metadata before returning it to the interface                                         |
| 296 | `storage.test.ts`                            | normalizes malformed journal fields before returning them to the interface                                           |
| 297 | `storage.test.ts`                            | versioned journal preserves explicit no, unknown position, and no-device answers                                     |
| 298 | `storage.test.ts`                            | legacy journal entries keep device use unknown instead of implying no device                                         |
| 299 | `storage.test.ts`                            | persists validated wearable samples and borderline review vectors locally                                            |
| 300 | `storage.test.ts`                            | normalizes event review metadata without discarding valid model detections                                           |
| 301 | `storage.test.ts`                            | normalizes duplicate model event ids without discarding human review                                                 |
| 302 | `storage.test.ts`                            | read-only storage queries use IndexedDB readonly transactions                                                        |
| 303 | `storage.test.ts`                            | a denied persistent-storage status check does not become a startup failure                                           |
| 304 | `storage.test.ts`                            | normalizes invalid storage quota estimates rather than returning NaN or Infinity                                     |
| 305 | `storage.test.ts`                            | saves, orders, reconstructs, and deletes a night and its journal                                                     |
| 306 | `storage.test.ts`                            | recording history retains a compact signal summary while omitting raw per-second samples                             |
| 307 | `storage.test.ts`                            | MCP audio access returns one explicitly selected original part                                                       |
| 308 | `storage.test.ts`                            | removing a recording atomically refuses while its live lease is active                                               |
| 309 | `storage.test.ts`                            | a stale journal editor cannot overwrite a newer note from another tab                                                |
| 310 | `storage.test.ts`                            | journal version timestamps advance when consecutive saves share the same millisecond                                 |
| 311 | `storage.test.ts`                            | a stale journal editor cannot recreate a note after its recording is deleted                                         |
| 312 | `storage.test.ts`                            | replacing a saved audio chunk keeps recording byte counts accurate                                                   |
| 313 | `storage.test.ts`                            | finalizing a long recording retains signal samples saved in earlier batches                                          |
| 314 | `storage.test.ts`                            | normalizes legacy duplicate samples to one signal point per second                                                   |
| 315 | `storage.test.ts`                            | replaces duplicate signal samples for the same second across batches                                                 |
| 316 | `storage.test.ts`                            | uses measured chunk end times to recover short paused recordings accurately                                          |
| 317 | `storage.test.ts`                            | does not create orphan audio chunks or resurrect recordings deleted in another tab                                   |
| 318 | `storage.test.ts`                            | stores human review separately without changing the model score                                                      |
| 319 | `storage.test.ts`                            | finalizing preserves model events and reviews added by another tab                                                   |
| 320 | `storage.test.ts`                            | persists snore events and analysis availability on the recording locally                                             |
| 321 | `storage.test.ts`                            | analysis readiness cannot reverse a prior incomplete result                                                          |
| 322 | `storage.test.ts`                            | late analysis readiness cannot overwrite the finalized incomplete status                                             |
| 323 | `storage.test.ts`                            | recovery rechecks staleness before committing over a concurrent audio chunk                                          |
| 324 | `storage.test.ts`                            | two tabs cannot start overlapping live recordings                                                                    |
| 325 | `storage.test.ts`                            | a recently recovered recording blocks a second tab until its owner heartbeats                                        |
| 326 | `storage.test.ts`                            | a heartbeat outside the recovery grace period cannot restore an old lease                                            |
| 327 | `storage.test.ts`                            | does not recover a recording that is still active in another tab                                                     |
| 328 | `storage.test.ts`                            | a heartbeat cannot reactivate a recently finalized interrupted recording                                             |
| 329 | `storage.test.ts`                            | a delayed heartbeat cannot revive a long-finalized interrupted recording                                             |
| 330 | `storage.test.ts`                            | a late heartbeat cannot resurrect a finalized recording                                                              |
| 331 | `storage.test.ts`                            | a live tab heartbeat restores recording status after a false stale recovery                                          |
| 332 | `storage.test.ts`                            | recovery clips signal samples and model events to the last saved audio fragment                                      |
| 333 | `storage.test.ts`                            | recovers stale recordings after the system clock moves backwards                                                     |
| 334 | `storage.test.ts`                            | recovers interrupted nights and keeps the duration of saved fragments                                                |
| 335 | `storage.test.ts`                            | upgrades the original v1 database without losing old nights                                                          |
| 336 | `storage.test.ts`                            | fills newly introduced profile and alarm defaults when reading older settings                                        |
| 337 | `storage.test.ts`                            | normalizes corrupted alarm settings and drops unusable extra schedules                                               |
| 338 | `storage.test.ts`                            | preserves valid custom alarm audio data URLs with MIME parameters                                                    |
| 339 | `storage.test.ts`                            | normalizes malformed profile and recorder preferences before returning settings                                      |
| 340 | `storage.test.ts`                            | saveSettings normalizes malformed stored preferences before returning and persisting them                            |
| 341 | `storage.test.ts`                            | saveSettings returns the same normalized profile that later reads expose                                             |
| 342 | `storage.test.ts`                            | settings snapshots do not share mutable default alarm arrays                                                         |
| 343 | `storage.test.ts`                            | partial settings updates retain unrelated and nested saved preferences                                               |
| 344 | `storage.test.ts`                            | clear-all refuses to erase data while a live recording exists in another tab                                         |
| 345 | `storage.test.ts`                            | clears recordings, audio parts, journals, and saved settings together                                                |
| 346 | `tauri-acl.test.ts`                          | desktop main window has the event permissions required by the MCP bridge                                             |
| 347 | `ui.test.tsx`                                | journal editor cannot dismiss while its save is pending                                                              |
| 348 | `ui.test.tsx`                                | Escape closes only the topmost dialog when multiple modals are open                                                  |
| 349 | `ui.test.tsx`                                | nested modal focus trapping keeps Tab navigation inside the top dialog                                               |
| 350 | `ui.test.tsx`                                | batched diary edits to separate flags preserve both values                                                           |
| 351 | `ui.test.tsx`                                | journal editor refreshes untouched entries without discarding a local draft                                          |
| 352 | `ui.test.tsx`                                | profile setup locks its fields and prevents duplicate saves while persistence is pending                             |
| 353 | `ui.test.tsx`                                | first launch can save a local profile and proceed into the app                                                       |
| 354 | `ui.test.tsx`                                | skipping onboarding recovers from an invalid legacy birth date                                                       |
| 355 | `ui.test.tsx`                                | week chart updates its guide scale when a night exceeds eight hours                                                  |
| 356 | `ui.test.tsx`                                | medical recommendations remain available before the first recorded night                                             |
| 357 | `ui.test.tsx`                                | sleep trends show diary device context and cautious medical guidance                                                 |
| 358 | `ui.test.tsx`                                | support form previews and copies a local report without attaching profile or audio data                              |
| 359 | `ui.test.tsx`                                | settings refuse to save profile values outside the validated ranges                                                  |
| 360 | `ui.test.tsx`                                | an unavailable storage estimate is shown as unknown rather than zero usage                                           |
| 361 | `ui.test.tsx`                                | overview lists every enabled alarm when multiple schedules are active                                                |
| 362 | `ui.test.tsx`                                | settings refresh from another tab when the application regains focus                                                 |
| 363 | `ui.test.tsx`                                | saving a profile preserves alarm settings changed in another tab                                                     |
| 364 | `ui.test.tsx`                                | settings and local-storage actions show a visible success result                                                     |
| 365 | `ui.test.tsx`                                | an in-progress recording cannot be deleted and history refreshes after another tab finishes it                       |
| 366 | `ui.test.tsx`                                | an open night closes and releases its audio URL when another tab deletes it                                          |
| 367 | `ui.test.tsx`                                | bulk deletion is blocked while another tab has a live recording                                                      |
| 368 | `ui.test.tsx`                                | bulk deletion explains when another tab starts recording during confirmation                                         |
| 369 | `ui.test.tsx`                                | history search, date/status filters and CSV export work together                                                     |
| 370 | `ui.test.tsx`                                | history shows model-marked events and plays only their nearby audio interval                                         |
| 371 | `ui.test.tsx`                                | microphone preflight captures a live meter then releases the device without saving audio                             |
| 372 | `ui.test.tsx`                                | a MediaRecorder start failure releases the microphone and removes its empty placeholder                              |
| 373 | `ui.test.tsx`                                | microphone permission denial is explained and never creates an empty recording                                       |
| 374 | `ui.test.tsx`                                | recording survives 100 pause/resume cycles before finalizing audio locally                                           |
| 375 | `ui.test.tsx`                                | trends distinguish no detector results and no signal samples from real zero values                                   |
| 376 | `ui.test.tsx`                                | night automation controls persist choices, keep stop mode explicit, and never start microphone capture               |
| 377 | `ux-history-scenarios.test.ts`               | history UX matrix covers 156 concrete size, range, status, search and combined-filter scenarios                      |
| 378 | `ux-history-scenarios.test.ts`               | history filter preserves newest-first order for ties and keeps separate captures on the same day                     |
| 379 | `worker-request-registry.test.ts`            | worker responses settle matching ids even if results arrive out of order                                             |
| 380 | `worker-request-registry.test.ts`            | an absent or wrong-id worker reply times out instead of hanging finalization                                         |
| 381 | `worker-request-registry.test.ts`            | worker termination rejects every pending inference and releases its timers                                           |
| 382 | `worker-request-registry.test.ts`            | synchronous worker postMessage failure immediately rejects and unregisters the request                               |
| 383 | `worker-request-registry.test.ts`            | invalid timeout and duplicate request ids are rejected                                                               |
