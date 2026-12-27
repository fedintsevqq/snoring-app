# Local web smoke QA

This browser harness exercises the production static frontend at **360×800, 390×844, and 1440×900**. It uses the installed Playwright CLI, not a new project dependency, and opens separate temporary Chrome sessions from `about:blank` without attaching to a personal browser profile.

## Run

Build the current checkout first, then run:

```sh
npm run build
node tests/web/smoke.mjs
```

By default the harness serves `out/` on an ephemeral port bound exclusively to `127.0.0.1`, with archive/model uploads disabled. To reuse an already running local static preview:

```sh
node tests/web/smoke.mjs http://127.0.0.1:4173/
```

The optional argument must be a literal HTTP loopback origin with an explicit port. The CLI must already exist (`~/.local/bin/playwright-cli` by default); set `PLAYWRIGHT_CLI=/absolute/path/to/playwright-cli` if needed. No installs are performed by the script. Chrome must be installed locally.

For every viewport, the harness checks fresh onboarding and skipping optional profile, the primary record button and cancelable preparation dialogue, Vox keyboard disclosure and medical disclaimer, responsive navigation and Escape focus restoration, history's true empty state, history search/period/status/reset on two synthetic metadata-only records, trends and history while browser transport is offline, default bedroom setting, Tab navigation, absence of horizontal overflow, and absence of unexpected console/page errors. It prevents microphone capture even if a regression accidentally calls the media API. No real personal profile, audio, recordings, external network requests, or authentication state is used.

**Optional models:** the browser intercepts the three optional ONNX file paths with synthetic HTTP 404 responses without changing the model files. The test only verifies the user interface remains usable; it does not start recording or assert that model inference itself ran. Actual ML/fallback behavior is covered in the dedicated local unit/integration suites.

Evidence is stored in the ignored `.qa/web-smoke/<run-id>/<viewport>/` directory: screenshots from major states, CLI logs, and a failure snapshot where available. The final `summary.json` has the viewport results. A failed check exits nonzero; a successful CLI invocation without the explicit browser-side PASS marker is also a failure. The harness does not substitute a mobile Tauri/iOS/Android native device test.
