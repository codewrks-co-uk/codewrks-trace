# MCP Protocol Compatibility Matrix

CODEWRKS Trace forwards all JSON-RPC 2.0 payloads verbatim without mutating protocol messages, enabling full forward and backward compatibility across MCP revisions.

## Supported & Tested Protocol Revisions

| Revision | Transport Model | Key Features Supported by Trace | Verification Status |
| :--- | :--- | :--- | :--- |
| **`2026-07-28`** | Stateless Streamable HTTP & `stdio` | Stateless requests (no mandatory `initialize`), `_meta` client/version metadata, `MCP-Protocol-Version` / `Mcp-Method` / `Mcp-Name` headers, `server/discover`, `input_required` (MRTR), `ttlMs` / `cacheScope` list caching | **Tested** (unit & synthetic HTTP/stdio suites) |
| **`2025-11-25`** | Streamable HTTP + `stdio` | `initialize` handshake, `Mcp-Session-Id`, tool/resource icons metadata, elicitation, tasks | **Tested** (protocol pass-through & header preservation) |
| **`2025-06-18`** | Streamable HTTP + `stdio` | `initialize` handshake, structured tool output (`structuredContent`), resource links, elicitation | **Tested** (synthetic E2E `stdio` & HTTP+SSE suites) |
| **`2025-03-26`** | Streamable HTTP + `stdio` | Streamable HTTP single endpoint (`/mcp`), tool annotations, optional JSON-RPC batching | **Tested** (JSON-RPC array batching & SSE pass-through) |
| **`2024-11-05`** | `stdio` & Legacy HTTP+SSE | Stateful `initialize`, `tools/*`, `resources/*`, `prompts/*`, `notifications/*` | **Tested** (legacy NDJSON & SSE event framing) |

## Unknown Methods & Forward Compatibility

Unknown JSON-RPC methods, custom notifications, and arbitrary `_meta` extensions are forwarded byte-for-byte and recorded in the observability timeline without breaking correlation or framing.
