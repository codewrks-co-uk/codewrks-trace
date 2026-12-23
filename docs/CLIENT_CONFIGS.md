# MCP Client Configuration

The easiest route is `codewrks-trace setup`, which previews, backs up and can undo each change. This page documents the underlying formats so you can edit by hand, and states what has actually been verified.

> Until `@codewrks/trace` is published to npm, use the absolute path to the built CLI (`node /absolute/path/to/codewrks-trace/dist/cli.js …`) or an installed tarball. `npx -y @codewrks/trace` examples apply only after publication.

## Manual procedure (reversible)

1. Copy the client's config file somewhere safe (`cp mcp.json mcp.json.bak`).
2. Pick **one** local (stdio) server entry and wrap it: Trace's command first, then `stdio --name <label> --`, then the original command and arguments.
3. Restart the client.
4. To undo: restore the backup (or run `codewrks-trace undo` if you used `setup`).

Keep `--capture-payloads` off unless you are actively debugging bodies. Environment values (`env`) stay untouched in the entry.

## Evidence levels

| Client | Config file | Format evidence | Live traffic through Trace |
| :--- | :--- | :--- | :--- |
| Antigravity | `~/.gemini/config/mcp_config.json` (active); `~/.gemini/antigravity/mcp_config.json` also detected | `mcpServers` with `command`/`args`/`env` | **Tested live** (read-only `list_pages` through a wrapped `chrome-devtools` server; restart/refresh of MCP servers required after changing config) |
| OpenCode | `~/.config/opencode/opencode.json` | Verified on 2.4.4: top-level `mcp`, `type: local`, `command` array | **Tested** (isolated, disposable config) |
| LM Studio | `~/.lmstudio/mcp.json` | File exists on the test Mac; `mcpServers` | **Tested** (isolated, stdio) |
| Claude Desktop | macOS `~/Library/Application Support/Claude/claude_desktop_config.json`; Windows `%APPDATA%\Claude\claude_desktop_config.json` | Vendor documentation | Not tested |
| Cursor | `~/.cursor/mcp.json` (or project `.cursor/mcp.json`) | Vendor documentation | Not tested |
| Cline | `~/.cline/data/settings/cline_mcp_settings.json`, or VS Code `globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json` | Files exist on the test Mac; local entries use `command`/`args` | Not tested |

`setup` supports JSON files only (no comments) and only **local stdio** servers. Remote/HTTP entries are listed but never rewritten.

## `mcpServers` format (Antigravity, LM Studio, Cursor, Claude Desktop, Cline)

Before:
```json
"filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/folder"] }
```
After:
```json
"filesystem": {
  "command": "node",
  "args": [
    "/absolute/path/to/codewrks-trace/dist/cli.js",
    "stdio", "--name", "filesystem", "--",
    "npx", "-y", "@modelcontextprotocol/server-filesystem", "/path/to/folder"
  ]
}
```
Other fields (`env`, `disabled`, `autoApprove`, …) are kept as they are.

## OpenCode

```json
"git": { "type": "local", "command": ["uvx", "mcp-server-git"], "enabled": true }
```
becomes
```json
"git": {
  "type": "local",
  "command": ["node", "/absolute/path/to/codewrks-trace/dist/cli.js", "stdio", "--name", "git", "--", "uvx", "mcp-server-git"],
  "enabled": true
}
```
OpenCode 2.4.4 probes with an MCP `2026-07-28` `server/discover` request, then `initialize`; Trace forwards both unchanged.

## LM Studio

Use stdio entries in `~/.lmstudio/mcp.json`. LM Studio's ephemeral MCP integration rejects `127.0.0.1` URLs ("non-public address"), so route local servers through stdio rather than the HTTP proxy.

## Remote (HTTP) servers

```bash
node dist/cli.js http --target https://mcp.example.com/mcp --listen 4320
```
Then point the client at `http://127.0.0.1:4320/mcp`. Antigravity uses `serverUrl`; OpenCode uses `{"type":"remote","url":…}`. Authorization headers are forwarded to the upstream and redacted from anything Trace stores or displays.

## Privacy notes

* `setup` backups (`~/.codewrks-trace/backups/<id>/config.bak`) are exact copies of your config, which may contain credentials. They are created with owner-only permissions and are never uploaded. Delete them once you no longer need undo.
* The dashboard token is never written to client logs; use `codewrks-trace open` for an authenticated browser link.
