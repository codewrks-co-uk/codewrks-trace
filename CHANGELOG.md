# Changelog

All notable changes to **CODEWRKS Trace** (`@codewrks/trace`) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-22

### Added
- Transparent `stdio` NDJSON and `Streamable HTTP` / `SSE` MCP debugging proxies with backpressure handling and graceful child process cleanup.
- Observability engine with JSON-RPC request/response correlation, monotonic `performance.now()` timing, payload byte accounting, error classification, concurrent request tracking, bounded ring buffer, and sanitised JSONL export.
- AI Context Intelligence engine with deterministic token estimates (`heuristic-bpe-v1`), tool schema bloat ranking, repeated identical request detection, oversized response warnings, slow tool detection, and configurable context windows (`8K`–`256K` and custom).
- Monochrome graphite React 19 + Tailwind CSS dashboard (`Overview`, `Live Traffic` split-pane, `Token Inspector`, `Performance`, `Tools`, `Errors`, `Sessions`, `Settings`).
- Loopback-only (`127.0.0.1`) HTTP + WebSocket server with per-session 256-bit bearer authentication, origin validation, metadata-only default, and automatic secret redaction.
- Client configuration examples for Antigravity, OpenCode, LM Studio, Claude Desktop, Cursor, and Cline.
