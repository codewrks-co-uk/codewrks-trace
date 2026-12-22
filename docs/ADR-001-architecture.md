# ADR-001: CODEWRKS Trace — Architecture, Protocol Support & Differentiation

- **Status:** Accepted
- **Date:** 22 December 2026
- **Product:** CODEWRKS Trace (`@codewrks/trace` v0.1.0)
- **Author:** Luke Mawdsley trading as CODEWRKS Technologies

## 1. Context & Naming Availability

Checks conducted on 22 December 2026 against public registries and search indices confirm:
- **GitHub:** `codewrks-co-uk/codewrks-trace` has no existing collision.
- **npm:** `@codewrks/trace` has no existing collision.
- **Brand:** `CODEWRKS Trace` aligns with the CODEWRKS Technologies open-source programme (`@codewrks/license-guard`, `@codewrks/release-diff`).

## 2. Competitive Landscape & Differentiation

| Tool | Primary Focus | Gap Addressed by CODEWRKS Trace |
| :--- | :--- | :--- |
| `@modelcontextprotocol/inspector` | Interactive manual testing (Web/CLI/TUI) | Does not wrap live client-server sessions transparently or track cumulative context window consumption across a session. |
| `MCPJam` / `mcptest.io` | Protocol conformance, OAuth debugging, CI gates | Focused on manual/CI evaluation rather than live AI context intelligence and local-first zero-config-mutation wrapping. |
| `agentgateway` | Production L7 proxy, OTel/Prometheus | Heavy infrastructure gateway; not a zero-setup single-package local developer tool for token/schema bloat analysis. |
| `mcp-compressor` | Schema compression proxy | Mutates tool schemas in-flight; does not provide passive observability, latency percentiles, or visual traffic inspection. |

**Primary Differentiator:** CODEWRKS Trace is a **passive, transparent, local-first MCP observability wrapper** with a dedicated **AI Context Intelligence** engine. It helps developers see *measured* payload bytes and monotonic latencies alongside *estimated* token consumption, tool schema bloat, repeated identical calls, and context window saturation—without mutating protocol messages or requiring external services.

## 3. MCP Specification & Protocol Compatibility

CODEWRKS Trace supports JSON-RPC 2.0 over MCP across documented protocol revisions:
- **`2024-11-05`:** Initial stable specification (`stdio` NDJSON, legacy HTTP+SSE).
- **`2025-03-26`:** Streamable HTTP transport, tool annotations, optional JSON-RPC batching.
- **`2025-06-18`:** Structured tool output (`structuredContent`), resource links, elicitation (batching removed).
- **`2025-11-25`:** Icons metadata, URL elicitation, experimental Tasks.
- **Forward Compatibility:** Unknown JSON-RPC methods, notifications, and `_meta` fields are forwarded verbatim without failing validation or breaking framing.

### Transport Rules
1. **`stdio`:** Newline-delimited JSON-RPC 2.0 (`\n`). Proxy `stdout` is strictly reserved for upstream MCP server JSON-RPC messages; all Trace diagnostics go to `stderr` or the local dashboard.
2. **Streamable HTTP & SSE:** Single HTTP endpoint (`/mcp`) supporting `POST` (JSON or `text/event-stream` SSE response) and `GET` (SSE notification stream), preserving `Mcp-Session-Id`, `MCP-Protocol-Version`, and `Last-Event-ID` headers.

## 4. Technology & Dependency Licensing

- **Runtime:** Node.js `>=20.0.0` (tested on Node 26 LTS/current), TypeScript with `strict: true`.
- **Runtime Dependencies:** Minimal — `ws` (`MIT`) for the local dashboard WebSocket server; all transport, HTTP, crypto, timing, and storage logic uses Node.js built-ins.
- **Build-Time UI Dependencies:** React 19 (`MIT`), React DOM 19 (`MIT`), Vite (`MIT`), Tailwind CSS (`MIT`). Bundled into static assets at build time.
- **Dev/Test Dependencies:** `typescript` (`Apache-2.0`), `tsx` (`MIT`), `@types/node` (`MIT`), `@types/ws` (`MIT`).

## 5. Security & Privacy Architecture

- **Loopback-only:** Dashboard HTTP and WebSocket servers bind strictly to `127.0.0.1`.
- **Per-session authentication:** 256-bit random bearer token (`crypto.randomBytes(32)`) required on all `/api/*` and `/ws` requests; Origin header validated against loopback origins.
- **Metadata-only by default:** Payload bodies are not retained unless `--capture-payloads` is explicitly enabled; sensitive keys/tokens/credentials are redacted prior to storage, display, WebSocket broadcast, or JSONL export.
- **No unrestricted replay in v0.1.0:** Deferred until explicit user confirmation and side-effect isolation controls are designed.
