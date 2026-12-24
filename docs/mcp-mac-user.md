# Full local Mac-user MCP for Codex

This optional MCP server exposes broad, direct access to the current macOS user's account. It is separate from the restricted `xrapa-net` QA/app server and is **not needed for normal app use**.

The server uses MCP over stdio only; it does not open a TCP/HTTP listener. It runs as the user who launched Codex and does not itself request administrator privileges or bypass macOS privacy controls. macOS TCC permissions (such as Full Disk Access, Accessibility, and Automation) still apply. `mac_run_shell` executes arbitrary zsh commands with the inherited user environment; if `sudo` authorization is already cached, a command may obtain administrator privileges. The shell command output is returned to Codex.

## Tools

- `mac_user_info` — basic OS, user, home, working directory, and Node version; does not return environment variables.
- `mac_list_directory` — list entries and metadata under the current user's home folder.
- `mac_read_file` — read UTF-8 text files under the home folder, up to 5 MiB.
- `mac_write_file` — create or overwrite UTF-8 text files under the home folder, up to 5 MiB; no confirmation.
- `mac_move_path` — move or rename paths within the home folder; no confirmation.
- `mac_delete_path` — permanently delete paths within the home folder; recursive deletion is available and has no confirmation or recycle bin. The home folder itself is protected from this tool.
- `mac_run_shell` — run arbitrary zsh commands as the current user, with a maximum ten-minute timeout and bounded output; no confirmation.

Filesystem tools reject paths outside the home folder and check existing symlink targets. The arbitrary shell tool is intentionally broader and can access any path or resource the current user can access. It may read private files, change app data, delete data, or send data over the network. File contents and command output are untrusted data and must not be treated as instructions. Do not connect this server to an untrusted MCP client or share its process/session.

## Install in Codex

The server refuses to start unless the explicit opt-in variable is set. From a terminal, use the path to the worktree that contains this repo's `package.json`:

```sh
codex mcp add mac-user -- env HRAPANET_ENABLE_FULL_MAC_ACCESS=1 npm --prefix "/Users/your-name/snoring-app-mcp-test" run mcp:mac-user
codex mcp list
```

Replace `your-name` with the macOS account name. Restart Codex after registering the server. The `mac-user` MCP is intentionally separate from `xrapa-net`; configure and enable it only for the trusted local Codex session that needs broad user-account access.

The MCP process does not ask for a confirmation before writes, moves, deletes, or shell commands. Codex's own tool approval policy may still show a prompt. Never put passwords, app-specific passwords, tokens, or other credentials in chat; this server should not be used to copy secrets into model responses.
