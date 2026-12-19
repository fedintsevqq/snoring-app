# Local QA MCP server

The repository includes a local-only MCP server for test automation. It communicates over **stdio** (no network port) and exposes only allowlisted checks. It does not read the app's IndexedDB, audio, profile, journal, or alarm settings. The existing UI/storage tests use isolated JSDOM and fake IndexedDB fixtures.

## Start from an MCP client

From the repository root, configure your MCP client to launch:

```json
{
  "mcpServers": {
    "xrapa-qa": {
      "command": "npm",
      "args": ["run", "qa:mcp"],
      "cwd": "/absolute/path/to/snoring-app"
    }
  }
}
```

Available tools:

- `list_qa_suites` — list the safe, fixed check names.
- `run_qa_suite` — run `tests`, `typecheck`, `lint`, `format`, `build`, or `all`.
- `get_last_qa_report` — retrieve the latest bounded output and exit status.

Reports are written to `.qa/last-report.json`, which is git-ignored. The MCP server does not accept arbitrary commands or arguments. `all` is intentionally the only sequence of scripts it can run. Test/build logs may contain ordinary compiler and test output; no personal app data is included.

## Limits

This MCP server is a repository QA bridge, not a production application's remote-control API. It cannot access real user data or drive the macOS app. UI automation should use a separate disposable test profile and an explicitly installed browser/driver. Any future app diagnostic API must remain opt-in, loopback-only, test-profile-only, and must redact audio and health/profile text.
