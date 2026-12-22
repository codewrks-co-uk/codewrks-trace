# CODEWRKS Trace (`@codewrks/trace`)

**Local-first MCP observability, latency profiling, and AI context intelligence for developer-controlled Model Context Protocol connections.**

Maintained by **Luke Mawdsley trading as CODEWRKS Technologies** ([codewrks.co.uk](https://codewrks.co.uk) · [github.com/codewrks-co-uk](https://github.com/codewrks-co-uk)).

---

## Problem Statement

When debugging or running Model Context Protocol (MCP) servers, developers lack visibility into:
- **Tool schema bloat:** How many tokens advertised `tools/list` definitions consume before a user even sends a prompt.
- **Response bloat & repetition:** Which tool calls return oversized payloads, repeat identical requests, or consume disproportionate context window capacity.
- **Performance bottlenecks:** Monotonic round-trip latencies (average and p95) per tool and concurrent in-flight request behaviour.

CODEWRKS Trace wraps developer-controlled `stdio` and `Streamable HTTP` / `SSE` MCP connections transparently without mutating protocol messages or modifying your client configuration automatically.

## Explicit Non-Goals (`v0.1.0`)

- No telemetry, external analytics, cloud storage, or mandatory account.
- No automatic modification of MCP client configuration files.
- No unrestricted request replay in `v0.1.0` (deferred until explicit user confirmation and side-effect isolation controls are designed).
- Does **not** claim visibility into complete LLM system prompts, provider inference time, or provider billing; token counts are clearly labelled deterministic estimates (`heuristic-bpe-v1`), distinct from measured payload bytes.

---

## Quickstart

```bash
# Wrap a local stdio MCP server
npx -y @codewrks/trace stdio --port 4319 -- npx -y @modelcontextprotocol/server-filesystem /path/to/workspace

# Wrap a remote Streamable HTTP / SSE MCP server
npx -y @codewrks/trace http --target https://mcp.example.com/mcp --listen 4320 --port 4319

# Launch with built-in synthetic demo traffic
npx -y @codewrks/trace demo --port 4319 --capture-payloads
```

Open the authenticated loopback URL printed to `stderr` (e.g. `http://127.0.0.1:4319/?token=<64-char-hex-token>`).

On macOS, contributors can also build a standalone native Desktop application (`~/Desktop/CODEWRKS Trace.app`) that resolves Node.js automatically from Finder and authenticates via a single-use `HttpOnly` loopback cookie without exposing tokens in logs or Terminal windows:

```bash
./macos/build-desktop-app.sh
```

---

## CLI Reference

| Flag | Default | Description |
| :--- | :--- | :--- |
| `--port <n>` | `4319` | Loopback (`127.0.0.1`) dashboard HTTP/WebSocket port (`0` for ephemeral). |
| `--listen <n>` | `4320` | Loopback HTTP proxy port in `http` mode. |
| `--target <url>` | — | Upstream MCP Streamable HTTP / SSE endpoint (`http` mode). |
| `--capture-payloads` | `false` | Opt-in to storing redacted request/response payloads (metadata-only by default). |
| `--no-redact` | `false` | Disable automatic secret redaction (not recommended). |
| `--context-window <size>` | `128k` | `8k`, `16k`, `32k`, `64k`, `128k`, `256k`, or custom token count. |
| `--max-events <n>` | `2000` | Bounded FIFO ring buffer capacity. |
| `--max-payload-bytes <n>` | `262144` | Maximum captured payload bytes per message. |
| `--quiet` | `false` | Suppress startup banner on `stderr`. |

---

## Architecture

```mermaid
flowchart LR
  Client["MCP Client (Antigravity / Claude / Cursor / OpenCode)"] <-->|stdio or HTTP/SSE| Proxy["CODEWRKS Trace Proxy (Zero Mutation)"]
  Proxy <-->|stdio or HTTP/SSE| Server["MCP Server"]
  Proxy -.->|Passive Tap| Engine["Observability & Context Intelligence Engine"]
  Engine -->|Redacted + Bounded| Dash["Authenticated Loopback Dashboard (127.0.0.1)"]
```

- **Protocol Transparency:** Forwards `stdio` NDJSON and `Streamable HTTP` / `SSE` streams verbatim with backpressure handling; all Trace diagnostics go to `stderr` or the loopback dashboard, never `stdout`.
- **Client Configuration Examples:** See [`docs/CLIENT_CONFIGS.md`](./docs/CLIENT_CONFIGS.md) for Antigravity, OpenCode, LM Studio, Claude Desktop, Cursor, and Cline.
- **Architecture Decision Record:** See [`docs/ADR-001-architecture.md`](./docs/ADR-001-architecture.md).

---

## Security & Privacy

- **Loopback-only binding:** Dashboard HTTP and WebSocket servers bind strictly to `127.0.0.1`.
- **Per-session authentication:** Unpredictable 256-bit `crypto.randomBytes(32)` token required on all `/api/*` and `/ws` requests, paired with loopback `Origin` validation.
- **Metadata-only by default:** Payload bodies are not retained unless `--capture-payloads` is explicitly enabled.
- **Automatic redaction:** API keys, bearer tokens, JWTs, passwords, and private key blocks are redacted prior to storage, display, WebSocket broadcast, or JSONL export.

---

## Licence

MIT — Copyright © 2026 Luke Mawdsley trading as CODEWRKS Technologies. See [`LICENSE`](./LICENSE) and [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
