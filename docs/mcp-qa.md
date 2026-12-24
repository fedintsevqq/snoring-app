# Local ХрапаНет MCP server

The MCP server communicates with Codex over **stdio**. It exposes repository QA checks and, on macOS, can connect to a running ХрапаНет desktop app over a private Unix domain socket. No TCP port is opened. The app creates the socket at:

```text
~/Library/Application Support/net.xrapa.hrapanet/mcp/control.sock
```

The socket is created with owner-only permissions (`0600`) and is removed/re-created when the app starts. The app must be running and fully open for app-control tools; repository QA tools work without it. The app-control bridge becomes ready only after the UI registers its MCP event listener; requests before that receive an immediate readiness error instead of timing out. Listener registration failures are recorded by the native bridge and returned as diagnostic errors; response failures are logged to the app's WebView console. The MCP server accepts only the named tools below and never accepts arbitrary shell commands.

## Codex configuration

From the repository root, configure Codex to launch the local server:

```json
{
  "mcpServers": {
    "xrapa-net": {
      "command": "npm",
      "args": ["run", "qa:mcp"],
      "cwd": "/absolute/path/to/snoring-app"
    }
  }
}
```

Open the macOS desktop app before calling its app-control tools. If needed, override the default socket path with `HRAPANET_MCP_SOCKET` in the MCP server environment.

## Repository QA tools

- `list_qa_suites` — list fixed, safe-to-run checks.
- `run_qa_suite` — run `tests`, `typecheck`, `lint`, `format`, `build`, or `all`.
- `get_last_qa_report` — retrieve the latest bounded output and exit status.

The test step includes aggregate `testCounts` for UI, alarm and core tests even when the console log is truncated. Reports are written to `.qa/last-report.json`, which is git-ignored. Test/build logs contain compiler and test output, not app profile or audio data.

## Running app tools (macOS)

- `app_status` — current screen and recording state plus a bounded alarm summary (never custom alarm audio or schedule labels/times).
- `list_recordings`, `get_recording` — read local recordings and journals.
- `read_recording_audio_part` — explicitly fetch one compressed audio part as base64; parts are usually around ten seconds.
- `get_app_settings`, `update_app_settings` — read or modify local settings, alarm, and profile. Reads omit custom audio data. Successful updates return only `{ "saved": true }`.
- `start_recording`, `stop_recording` — control the microphone recorder (the app may request macOS microphone permission).
- `navigate_app` — return the page after the UI commits the change. Close open dialogs before navigating.
- `delete_recording` — permanently remove a selected recording and its journal/audio mirror.
- `clear_app_data` — permanently delete all local recordings, journals, profile, alarm settings, and personalization data.

App tools intentionally provide the broad local access requested by the owner. Responses can contain sensitive sleep, health, profile, journal, or raw audio data and are passed to the connected MCP client. `delete_recording` and `clear_app_data` are destructive and cannot be undone. Audio is transferred only when `read_recording_audio_part` is explicitly called. The MCP transport is local-only and has no authentication beyond the current macOS user's socket permissions; do not share the socket or MCP process with untrusted users.

Requests and compact replies are limited to 1,000,000 UTF-8 bytes per frame including the newline. For compatibility with older apps, only status and settings commands accept up to 21 MiB from the local socket before stripping embedded alarm audio. The bridge enforces a 50-second deadline. Restart the local MCP server after updating its script.

The QA commands use isolated fixtures. App-control tools operate on the real local app and its real IndexedDB, so avoid using them for destructive test runs with personal data. For end-to-end smoke tests, create a separate macOS user/profile with disposable test data.
