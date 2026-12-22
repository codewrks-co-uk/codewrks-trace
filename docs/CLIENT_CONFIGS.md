# MCP Client Configuration Examples (Apple Silicon macOS Priority)

CODEWRKS Trace wraps developer-controlled MCP connections explicitly. It **never** modifies your existing MCP client configuration files automatically.

## Reversible Local Testing Procedure (macOS Apple Silicon)

Before testing with any live MCP client:
1. **Back up** the client's config file first (e.g., `cp <config> <config>.bak`).
2. **Wrap one server entry** using the local compiled CLI (`node "/Users/lukemawdsley/codewrks technology development /repositories/codewrks-trace/dist/cli.js"`) or `npx -y @codewrks/trace` once published.
3. **Revert cleanly** when finished: `mv <config>.bak <config>` and restart the client.

> **Security Note:** Keep `--capture-payloads` disabled unless actively debugging request/response bodies. By default, CODEWRKS Trace operates in metadata-only mode with automatic secret redaction.

---

## 1. Antigravity

File: `~/.gemini/config/mcp_config.json`

### Local `stdio` server wrapped with CODEWRKS Trace
```json
{
  "mcpServers": {
    "filesystem-traced": {
      "command": "npx",
      "args": [
        "-y",
        "@codewrks/trace",
        "stdio",
        "--port",
        "4319",
        "--",
        "npx",
        "-y",
        "@modelcontextprotocol/server-filesystem",
        "/path/to/workspace"
      ]
    }
  }
}
```

### Remote Streamable HTTP server via local Trace HTTP proxy
Start the proxy:
```bash
npx -y @codewrks/trace http --target https://mcp.example.com/mcp --listen 4320 --port 4319
```
Then point Antigravity's `serverUrl` to the local proxy:
```json
{
  "mcpServers": {
    "remote-traced": {
      "serverUrl": "http://127.0.0.1:4320/mcp"
    }
  }
}
```

---

## 2. OpenCode (Verified on `v2.4.4` macOS Apple Silicon)

File: `~/.config/opencode/opencode.json` (or `./opencode.json` in project root)

> **Verified `v2.4.4` Note:** OpenCode `v2.4.4`'s runtime engine reads server entries directly under top-level `"mcp"` (and initiates an MCP `2026-07-28` `server/discover` probe followed by `2025-11-25` `initialize`).

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "git-traced": {
      "type": "local",
      "command": [
        "npx",
        "-y",
        "@codewrks/trace",
        "stdio",
        "--port",
        "4319",
        "--",
        "uvx",
        "mcp-server-git"
      ],
      "enabled": true
    },
    "remote-http-traced": {
      "type": "remote",
      "url": "http://127.0.0.1:4320/mcp",
      "enabled": true
    }
  }
}
```

---

## 3. LM Studio (Verified on macOS Apple Silicon)

File: `~/.lmstudio/mcp.json` (macOS/Linux) or `%USERPROFILE%\.lmstudio\mcp.json` (Windows)

> **Verified Security Note:** LM Studio's dynamic `/api/v1/chat` `ephemeral_mcp` integration rejects `127.0.0.1` loopback URLs by default (`URL resolves to a non-public address`). Local `CODEWRKS Trace` connections should therefore be configured via `stdio` in `~/.lmstudio/mcp.json`:

```json
{
  "mcpServers": {
    "filesystem-traced": {
      "command": "npx",
      "args": [
        "-y",
        "@codewrks/trace",
        "stdio",
        "--port",
        "4319",
        "--",
        "npx",
        "-y",
        "@modelcontextprotocol/server-filesystem",
        "/path/to/projects"
      ]
    }
  }
}
```

---

## 4. Claude Desktop

File:
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "sqlite-traced": {
      "command": "npx",
      "args": [
        "-y",
        "@codewrks/trace",
        "stdio",
        "--port",
        "4319",
        "--",
        "uvx",
        "mcp-server-sqlite",
        "--db-path",
        "/path/to/local.db"
      ]
    }
  }
}
```

---

## 5. Cursor

File: `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (project)

```json
{
  "mcpServers": {
    "workspace-traced": {
      "command": "npx",
      "args": [
        "-y",
        "@codewrks/trace",
        "stdio",
        "--port",
        "4319",
        "--",
        "node",
        "/path/to/your-mcp-server.js"
      ]
    }
  }
}
```

---

## 6. Cline (VS Code Extension)

File: `~/.cline/data/settings/cline_mcp_settings.json`

```json
{
  "mcpServers": {
    "custom-traced": {
      "command": "npx",
      "args": [
        "-y",
        "@codewrks/trace",
        "stdio",
        "--port",
        "4319",
        "--",
        "node",
        "/path/to/your-mcp-server.js"
      ],
      "disabled": false,
      "autoApprove": []
    }
  }
}
```
