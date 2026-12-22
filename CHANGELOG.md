# Changelog

All notable changes to **CODEWRKS Trace** (`@codewrks/trace`) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-22

### Security
- Desktop/browser sessions use a single-use (30 s) launch code exchanged for an opaque, revocable, server-side session id in an `HttpOnly; SameSite=Strict` cookie that is named per port and never contains the master token. Cookies are host-scoped (not port-scoped) in browsers, so this prevents one Trace session's credential from authenticating to, or being read as a token by, another loopback service.
- Strict `Host` validation (DNS-rebinding defence) on HTTP and WebSocket; `Origin` must match the bound port exactly; cookie-authenticated WebSockets require an explicit matching `Origin`.
- `POST /api/logout`, 12 h session expiry, and revocation of all sessions on shutdown.
- The macOS demo launcher never terminates other processes (including other Trace sessions); if port 4319 is busy it uses a free OS-assigned port.

### Added
- Transparent `stdio` NDJSON and `Streamable HTTP` / `SSE` MCP debugging proxies with backpressure handling and graceful child process cleanup.
- Observability engine with JSON-RPC request/response correlation, monotonic `performance.now()` timing, payload byte accounting, error classification, concurrent request tracking, bounded ring buffer, and sanitised JSONL export.
- AI Context Intelligence engine with deterministic token estimates (`heuristic-bpe-v1`), tool schema bloat ranking, repeated identical request detection, oversized response warnings, slow tool detection, and configurable context windows (`8K`–`256K` and custom).
- Monochrome graphite React 19 + Tailwind CSS dashboard (`Overview`, `Live Traffic` split-pane, `Token Inspector`, `Performance`, `Tools`, `Errors`, `Sessions`, `Settings`).
- Loopback-only (`127.0.0.1`) HTTP + WebSocket server with per-session 256-bit bearer authentication, origin validation, metadata-only default, and automatic secret redaction.
- Client configuration examples for Antigravity, OpenCode, LM Studio, Claude Desktop, Cursor, and Cline.
