# CODEWRKS Trace

**See what your MCP servers are really doing: latency, payload size, errors and estimated token cost, locally, with no account and no telemetry.**

Trace sits between an AI client (Antigravity, OpenCode, LM Studio, Cursor, Cline, Claude Desktop …) and one MCP server you choose. It records the traffic that passes through it and shows it in an authenticated dashboard on `127.0.0.1`.

Maintained by **Luke Mawdsley trading as CODEWRKS Technologies** · [codewrks.co.uk](https://codewrks.co.uk) · MIT licence.

> **Upgrading from 0.1.0?** 0.2.0 fixes a low-severity issue where the dashboard token could end up in MCP client logs. See [CW-TRACE-2026-001](docs/security/CW-TRACE-2026-001.md) ([GHSA-2qqp-5mrm-ppp4](https://github.com/codewrks-co-uk/codewrks-trace/security/advisories/GHSA-2qqp-5mrm-ppp4)).
>
> **Published:** `@codewrks/trace@0.2.0` is live on [npm](https://www.npmjs.com/package/@codewrks/trace) and [GitHub Releases](https://github.com/codewrks-co-uk/codewrks-trace/releases/tag/v0.2.0).

---

## What Trace can and cannot monitor

| Trace **can** show you | Trace **cannot** show you |
| :--- | :--- |
| Every JSON-RPC message between the client and the wrapped server (`tools/list`, `tools/call`, `resources/*`, `prompts/*`, notifications, errors, unknown methods) | The model's full prompt or context window |
| Measured round-trip latency (monotonic clock) and payload bytes | Model inference time or provider billing |
| **Estimated** tokens for requests, responses and advertised tool schemas (deterministic heuristic, always labelled an estimate) | Exact token counts for any specific model |
| Repeated identical calls, oversized responses, slow tools, schema bloat | Traffic of MCP servers you did not wrap |
| Request correlation, concurrency, cancellations | Anything other than the connections you explicitly route through Trace |

Trace never intercepts unrelated network traffic and never modifies a client configuration without showing you a preview first.

---

## Quick start (about 3 minutes)

You need **Node.js 20 or newer**.

### 1. Install from npm (recommended)

```bash
# Run directly with npx (no global install needed)
npx -y @codewrks/trace setup

# Or install globally
npm install -g @codewrks/trace
codewrks-trace --version          # 0.2.0
```

<details>
<summary>Alternative: install from source or release tarball</summary>

```bash
git clone https://github.com/codewrks-co-uk/codewrks-trace.git
cd codewrks-trace
npm ci
npm run build
node dist/cli.js --version        # 0.2.0
```

Or install a downloaded tarball from [GitHub Releases](https://github.com/codewrks-co-uk/codewrks-trace/releases/tag/v0.2.0):

```bash
shasum -a 256 -c codewrks-trace-0.2.0.tgz.sha256
npm install ./codewrks-trace-0.2.0.tgz
npx codewrks-trace --version
```

</details>

### 2. Connect one of your MCP servers

```bash
npx -y @codewrks/trace setup      # or: codewrks-trace setup
```

The interactive command:

1. detects supported clients on your machine (Antigravity, OpenCode, LM Studio, Claude Desktop, Cursor, Cline),
2. lets you pick **one** existing local (stdio) MCP server,
3. shows a **preview** of the exact change (secrets are masked; environment values are never printed),
4. saves an exact **backup** (owner-only permissions) and asks for confirmation,
5. rewrites only that server entry.

Payload capture stays **off**. Remote (HTTP) servers are not rewritten by `setup`; see [HTTP servers](#http-servers).

Restart the client so it picks up the change.

### 3. Watch real traffic

```bash
node dist/cli.js status       # live sessions, request count, latency, token estimate
node dist/cli.js open         # opens the authenticated dashboard in your browser
```

Use the server normally in your client; calls appear in **Live Traffic**, with latency and estimated tokens.

### 4. Undo any time

```bash
node dist/cli.js undo         # restores the original configuration (byte-identical if untouched)
node dist/cli.js undo --list
```

If you edited the file after connecting, only the one wrapped entry is restored and your other edits are kept.

---

## macOS app

On macOS you can build a small native controller app (no Terminal needed afterwards):

```bash
./macos/build-desktop-app.sh        # creates ~/Desktop/CODEWRKS Trace.app (ad-hoc signed, built locally)
```

* **Live** (default): shows connection status for servers you have connected; *Connect MCP Server…* (preview, backup), *Open Live Dashboard*, *Disconnect & Restore…*. Live mode **never** starts or substitutes demo data.
* **Demo (synthetic)**: a clearly labelled sample session with fabricated data, for exploring the interface.

The app is built from source on your machine. No signed or notarised binary is distributed.

![Live mode](docs/screenshots/10-macos-app-live.png)

---

## Manual configuration (any client)

Replace a server's command with Trace and move the original command after `--`. Example (`mcpServers` format used by Antigravity, LM Studio, Cursor, Claude Desktop, Cline):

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

OpenCode (`mcp` block, local server): `"command": ["node", "/abs/path/dist/cli.js", "stdio", "--", "uvx", "mcp-server-git"]`.

Client-by-client details, file locations and evidence levels: [docs/CLIENT_CONFIGS.md](docs/CLIENT_CONFIGS.md).

### HTTP servers

```bash
node dist/cli.js http --target https://mcp.example.com/mcp --listen 4320
```

Point the client at `http://127.0.0.1:4320/mcp`. (LM Studio rejects loopback URLs for remote MCP; use stdio there.)

---

## Dashboard

Overview · Live Traffic · Token Inspector · Performance · Tools · Errors · Sessions · Settings, in light and dark themes.

![Overview](docs/screenshots/01-overview.png)

Screenshots 01–09 in `docs/screenshots` were taken from the synthetic demo session. Screenshots 12–15 show **real** Antigravity traffic (metadata-only).

![Live traffic from Antigravity](docs/screenshots/13-live-traffic.png)

---

## Security and privacy

* Dashboard binds to **127.0.0.1** only; strict `Host` and `Origin` validation.
* Per-session 256-bit token. Browsers receive a **single-use, 30-second launch link** that is exchanged for an opaque, revocable session cookie; the token is never put in your address bar. When stderr is captured (an MCP client's log), no token is printed.
* **Metadata-only by default.** `--capture-payloads` is opt-in; secrets are redacted before storage, display, WebSocket broadcast and JSONL export.
* No telemetry, no accounts, no cloud storage, no uploads. Request replay is intentionally not implemented.
* `setup` backups contain a copy of your client configuration (which may include credentials) and are stored in `~/.codewrks-trace/backups` with owner-only permissions. Delete them after you no longer need to undo.

See [SECURITY.md](SECURITY.md).

---

## Commands

| Command | Purpose |
| :--- | :--- |
| `codewrks-trace setup` | Interactive wrap of one server (preview, backup, confirm) |
| `codewrks-trace setup --list [--json]` | Detected clients and servers, no changes |
| `codewrks-trace setup --client <id> --server <name> [--config <file>] [--open] [--dry-run] [--yes]` | Non-interactive form |
| `codewrks-trace undo [--id <id>] [--list]` | Restore the original configuration |
| `codewrks-trace status [--json]` | Live sessions and measured/estimated figures |
| `codewrks-trace open` | Open the authenticated dashboard of a live session |
| `codewrks-trace stdio … -- <cmd>` / `http --target <url>` | Run the proxy directly |
| `codewrks-trace demo` | Synthetic demo session |

Options for `stdio`/`http`: `--port`, `--open`, `--name`, `--capture-payloads`, `--context-window 8k…256k`, `--max-events`, `--max-payload-bytes`, `--quiet`.

---

## Verified compatibility

Protocol revisions and test evidence: [docs/PROTOCOL_SUPPORT.md](docs/PROTOCOL_SUPPORT.md).

| Client | Evidence |
| :--- | :--- |
| OpenCode 2.4.4, LM Studio | Real-client acceptance runs with disposable configurations (`tests/acceptance-realworld.mjs`) |
| Any stdio client | Clean-install acceptance with a simulated client and synthetic MCP server (`npm run test:acceptance`) |
| Antigravity | **Tested live** (v0.2.0): one local server (`chrome-devtools`, read-only `list_pages`) connected via `setup`, observed through the desktop app and dashboard, then restored byte-for-byte. Negotiated MCP `2025-11-25`; Antigravity also sent a `server/discover` probe |
| Cursor, Cline, Claude Desktop | Configuration format confirmed or documented; **not** run live. Please report results. |

## Development

```bash
npm ci && npm run typecheck && npm run build && npm run test:unit && npm run test:acceptance
```

Architecture: [docs/ADR-001-architecture.md](docs/ADR-001-architecture.md) · Roadmap: [docs/ROADMAP.md](docs/ROADMAP.md) · Changes: [CHANGELOG.md](CHANGELOG.md) · Contributing: [CONTRIBUTING.md](CONTRIBUTING.md)

## Licence

MIT. © 2026 Luke Mawdsley trading as CODEWRKS Technologies. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
