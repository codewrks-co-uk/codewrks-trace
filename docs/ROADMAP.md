# CODEWRKS Trace — Product Roadmap

Planned progression for **CODEWRKS Trace** (`@codewrks/trace`), maintained by **Luke Mawdsley trading as CODEWRKS Technologies**.

All roadmap items preserve Trace’s core guarantees: **local-first**, **loopback-only**, **metadata-only by default**, **automatic secret redaction**, **no telemetry**, and **zero silent configuration edits**.

---

## Current Release — `v0.2.0` (Published on GitHub & npm)
- Published to npm (`@codewrks/trace@0.2.0`) and GitHub Releases (`v0.2.0`), with security advisory `GHSA-2qqp-5mrm-ppp4` published.
- Transparent `stdio` and `Streamable HTTP` / `SSE` MCP proxies (MCP `2024-11-05` through `2026-07-28`).
- AI Context Intelligence: measured payload bytes vs. deterministic token estimates, schema bloat ranking, grouped repeated-call detection, slow/oversized tool flags.
- Guided CLI onboarding (`setup`, `undo`, `status`, `open`) with preview, owner-only backups, and edit-safe restore.
- Native macOS controller app (local build) with Live mode, clearly labelled Demo mode, Connect MCP Server, and Disconnect & Restore.
- Live-verified against Antigravity, OpenCode `2.4.4`, and LM Studio.

---

## Immediate — `v0.2.1` (Polish)
1. **Probe classification fix** — classify `Method not found` responses to optional capability probes (such as `server/discover`) as *Info / Unsupported Capability* rather than inflating the session error rate.
2. **Cline `transport`-style config support** — detect and wrap Cline entries that use `transport` alongside `command`/`args`.
3. **Clean `package.json` `bin` paths** — strip leading `./` from `bin` entries (`dist/cli.js`) to eliminate npm publish normalisation warnings.

---

## Next Minor — `v0.3.0` (Multi-Server & Deeper Usability)
1. **Multi-server Client View (e.g. “Antigravity Unified View”)**
   - Select multiple local MCP servers in one client (`Antigravity`, `OpenCode`, `LM Studio`, `Cursor`) and aggregate them into a **single unified dashboard** with per-server filtering, combined schema token footprint, and side-by-side latency comparison.
   - Continues to respect MCP boundaries: monitors all selected MCP servers, never built-in host tools or unrelated traffic.
2. **Remote HTTP/SSE guided setup**
   - Guided `setup` support for wrapping remote MCP servers (such as `figma`, `mobbin`, `stripe`, `vercel`) via a local loopback `trace http` bridge with automatic revert.
3. **JSONC support**
   - Preserve comments and trailing commas in clients that use JSONC configs (such as OpenCode `opencode.jsonc`).
4. **Additional live client verification**
   - Live acceptance runs for Cursor, Cline, and Claude Desktop.
5. **Session history & comparison**
   - Opt-in local session snapshots so developers can compare “before vs. after” schema or tool optimisations (e.g. trimming a bloated tool description).

---

## Future — `v0.4.0` → `v1.0.0` (Ecosystem & Distribution)
1. **Signed & notarised macOS desktop app** — Apple Developer ID signing and notarisation so the macOS controller can be distributed directly in GitHub Releases (alongside Linux/Windows parity if demand warrants).
2. **Safe, opt-in request replay** — explicitly confirmed, read-only / isolated replay for debugging individual tool calls (deferred from `v0.1.x`/`v0.2.x` by design).
3. **CI / budget assertions (`trace assert`)** — fail a local test or CI build if an MCP server’s advertised schema exceeds a token budget or p95 latency threshold.
4. **Exportable optimisation reports** — generate a shareable Markdown/JSON summary of schema bloat and redundant calls for MCP server authors.
