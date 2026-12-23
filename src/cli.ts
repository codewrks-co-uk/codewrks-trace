#!/usr/bin/env node
import path from 'node:path';
import { openInBrowser, registerSession } from './registry.js';
import { runSubcommand } from './setup/commands.js';
import { parseContextWindowInput } from './intelligence/tokens.js';
import { ObservabilityEngine } from './observability/store.js';
import { HttpProxy } from './proxy/http-proxy.js';
import { StdioProxy } from './proxy/stdio-proxy.js';
import { DashboardServer } from './server/dashboard-server.js';

const VERSION = '0.2.0';

function printHelp(): void {
  process.stderr.write(
    [
      'CODEWRKS Trace v' + VERSION + ' — Local-first MCP observability & AI context intelligence',
      '',
      'Getting started:',
      '  codewrks-trace setup             Interactive: wrap one of your existing MCP servers (preview, backup, undo)',
      '  codewrks-trace open | status | undo',
      '',
      'Usage:',
      '  codewrks-trace stdio [options] -- <command> [args...]',
      '  codewrks-trace http --target <url> [--listen <port>] [options]',
      '  codewrks-trace demo [options]',
      '',
      'Options:',
      '  --port <port>                 Dashboard loopback port (default: 4319, 0 = ephemeral)',
      '  --listen <port>               HTTP proxy listen port (http mode, default: 4320)',
      '  --target <url>                Upstream MCP Streamable HTTP / SSE URL (http mode)',
      '  --capture-payloads            Opt-in to storing redacted request/response payloads',
      '  --no-redact                   Disable secret redaction (not recommended)',
      '  --context-window <size>       8k | 16k | 32k | 64k | 128k | 256k | <tokens> (default: 128k)',
      '  --max-events <n>              Bounded ring buffer size (default: 2000)',
      '  --max-payload-bytes <n>       Max captured payload bytes per message (default: 262144)',
      '  --name <label>                Label shown in `codewrks-trace status` (used by setup)',
      '  --open                        Open the authenticated dashboard in your browser (single-use link)',
      '  --quiet                       Suppress startup banner on stderr',
      '  -v, --version                 Print version',
      '  -h, --help                    Print help',
      '',
    ].join('\n'),
  );
}

interface ParsedArgs {
  mode: 'stdio' | 'http' | 'demo' | 'help' | 'version';
  port: number;
  listenPort: number;
  targetUrl?: string;
  capturePayloads: boolean;
  redactSecrets: boolean;
  contextWindowTokens: number;
  maxEvents: number;
  maxPayloadBytes: number;
  quiet: boolean;
  desktopIpc: boolean;
  open: boolean;
  name?: string;
  command?: string;
  commandArgs: string[];
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const result: ParsedArgs = {
    mode: 'help',
    port: 4319,
    listenPort: 4320,
    capturePayloads: false,
    redactSecrets: true,
    contextWindowTokens: 131072,
    maxEvents: 2000,
    maxPayloadBytes: 262144,
    quiet: false,
    desktopIpc: false,
    open: false,
    commandArgs: [],
  };

  const dashDashIdx = argv.indexOf('--');
  const flagArgs = dashDashIdx === -1 ? argv : argv.slice(0, dashDashIdx);
  const trailingArgs = dashDashIdx === -1 ? [] : argv.slice(dashDashIdx + 1);

  if (trailingArgs[0] !== undefined) {
    result.command = trailingArgs[0];
    result.commandArgs = trailingArgs.slice(1);
  }

  for (let i = 0; i < flagArgs.length; i++) {
    const arg = flagArgs[i]!;
    if (arg === '-h' || arg === '--help') {
      result.mode = 'help';
      return result;
    }
    if (arg === '-v' || arg === '--version') {
      result.mode = 'version';
      return result;
    }
    if (arg === 'stdio' || arg === 'http' || arg === 'demo') {
      result.mode = arg;
      continue;
    }
    if (arg === '--port' && flagArgs[i + 1]) {
      result.port = Number(flagArgs[++i]);
      continue;
    }
    if (arg === '--listen' && flagArgs[i + 1]) {
      result.listenPort = Number(flagArgs[++i]);
      continue;
    }
    if (arg === '--target' && flagArgs[i + 1] !== undefined) {
      result.targetUrl = flagArgs[++i]!;
      continue;
    }
    if (arg === '--capture-payloads') {
      result.capturePayloads = true;
      continue;
    }
    if (arg === '--no-redact') {
      result.redactSecrets = false;
      continue;
    }
    if (arg === '--context-window' && flagArgs[i + 1]) {
      result.contextWindowTokens = parseContextWindowInput(flagArgs[++i]);
      continue;
    }
    if (arg === '--max-events' && flagArgs[i + 1]) {
      result.maxEvents = Math.max(50, Number(flagArgs[++i]) || 2000);
      continue;
    }
    if (arg === '--max-payload-bytes' && flagArgs[i + 1]) {
      result.maxPayloadBytes = Math.max(1024, Number(flagArgs[++i]) || 262144);
      continue;
    }
    if (arg === '--quiet') {
      result.quiet = true;
      continue;
    }
    if (arg === '--name' && flagArgs[i + 1] !== undefined) {
      result.name = flagArgs[++i]!.slice(0, 80);
      continue;
    }
    if (arg === '--open') {
      result.open = true;
      continue;
    }
    if (arg === '--desktop-ipc') {
      result.desktopIpc = true;
      result.quiet = true;
      continue;
    }
  }

  return result;
}

async function runDemo(engine: ObservabilityEngine): Promise<void> {
  const connId = 'demo_stdio_1';
  engine.registerConnection(connId);

  engine.recordClientMessage(
    connId,
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', clientInfo: { name: 'antigravity', version: '1.0.0' } },
    },
    148,
  );
  await new Promise((r) => setTimeout(r, 28));
  engine.recordServerMessage(
    connId,
    {
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: '2025-06-18', serverInfo: { name: 'filesystem-mcp', version: '2.4.1' } },
    },
    192,
  );

  engine.recordClientMessage(connId, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, 64);
  await new Promise((r) => setTimeout(r, 18));
  engine.recordServerMessage(
    connId,
    {
      jsonrpc: '2.0',
      id: 2,
      result: {
        tools: [
          {
            name: 'read_file',
            description: 'Read a UTF-8 file from the workspace with optional line range.',
            inputSchema: { type: 'object', properties: { path: { type: 'string' }, startLine: { type: 'number' } } },
          },
          {
            name: 'search_repository',
            description:
              'Full-text and regex search across all indexed repository files. '.repeat(28),
            inputSchema: { type: 'object', properties: { query: { type: 'string' }, glob: { type: 'string' } } },
          },
          {
            name: 'query_database',
            description: 'Run a read-only SQL query against the local SQLite database.',
            inputSchema: { type: 'object', properties: { sql: { type: 'string' } } },
          },
        ],
      },
    },
    2840,
  );

  for (let i = 0; i < 3; i++) {
    const id = 10 + i;
    engine.recordClientMessage(
      connId,
      { jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'read_file', arguments: { path: 'src/index.ts' } } },
      138,
    );
    await new Promise((r) => setTimeout(r, 15 + i * 6));
    engine.recordServerMessage(
      connId,
      { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'export const ok = true;\n'.repeat(40) }] } },
      1140,
    );
  }

  engine.recordClientMessage(
    connId,
    { jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'query_database', arguments: { sql: 'SELECT * FROM logs' } } },
    144,
  );
  await new Promise((r) => setTimeout(r, 1180));
  engine.recordServerMessage(
    connId,
    {
      jsonrpc: '2.0',
      id: 20,
      result: { content: [{ type: 'text', text: 'row_data_'.repeat(2800) }] },
    },
    25400,
  );

  engine.recordClientMessage(
    connId,
    { jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'query_database', arguments: { sql: 'DROP TABLE logs' } } },
    136,
  );
  await new Promise((r) => setTimeout(r, 12));
  engine.recordServerMessage(
    connId,
    {
      jsonrpc: '2.0',
      id: 21,
      result: { isError: true, content: [{ type: 'text', text: 'Read-only policy violation: DROP is prohibited' }] },
    },
    182,
  );
}

async function main(): Promise<void> {
  const sub = process.argv[2];
  if (sub === 'setup' || sub === 'undo' || sub === 'status' || sub === 'open') {
    process.exit(await runSubcommand(sub, process.argv.slice(3)));
  }

  const args = parseCliArgs(process.argv.slice(2));

  if (args.mode === 'version') {
    process.stdout.write(`${VERSION}\n`);
    return;
  }

  if (args.mode === 'help') {
    printHelp();
    return;
  }

  const transport = args.mode === 'http' ? 'streamable-http' : 'stdio';
  const engine = new ObservabilityEngine({
    transport,
    capturePayloads: args.capturePayloads,
    redactSecrets: args.redactSecrets,
    contextWindowTokens: args.contextWindowTokens,
    maxEvents: args.maxEvents,
    maxPayloadBytes: args.maxPayloadBytes,
  });

  let shuttingDown = false;
  const dashboard = new DashboardServer({
    engine,
    port: args.port,
    sessionMode: args.mode === 'demo' ? 'demo' : 'live',
    ...(args.mode === 'demo'
      ? {
          onShutdownRequest: () => {
            if (shuttingDown) return;
            shuttingDown = true;
            void dashboard.stop().then(() => process.exit(0));
          },
        }
      : {}),
  });
  let dashInfo;
  try {
    dashInfo = await dashboard.start();
  } catch (err) {
    // Several wrapped servers may be launched by one client: fall back to a free loopback port.
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE' && args.port !== 0 && args.mode !== 'demo') {
      dashboard.setPort(0);
      dashInfo = await dashboard.start();
    } else {
      throw err;
    }
  }

  if (!args.quiet && !args.desktopIpc) {
    // Only a human at a terminal gets the tokenised URL. When stderr is captured (an MCP client's log file),
    // never write the session token: use `codewrks-trace open` for a single-use authenticated link instead.
    if (process.stderr.isTTY) {
      process.stderr.write(`[CODEWRKS Trace] Dashboard (loopback): ${dashInfo.url}\n`);
    } else {
      process.stderr.write(`[CODEWRKS Trace] Dashboard (loopback): http://127.0.0.1:${dashInfo.port}/ — run \`codewrks-trace open\` for an authenticated link\n`);
    }
    process.stderr.write(
      `[CODEWRKS Trace] Mode: ${args.mode} | Payloads: ${args.capturePayloads ? 'opt-in (redacted)' : 'metadata-only'} | Context window: ${args.contextWindowTokens} tokens\n`,
    );
  }

  let registry: { close: () => void } = { close: () => {} };
  if (args.mode !== 'demo') {
    const label = args.name ?? (args.mode === 'http' ? 'http proxy' : path.basename(args.command ?? 'stdio'));
    registry = await registerSession({
      port: dashInfo.port,
      mode: args.mode === 'http' ? 'http' : 'stdio',
      label,
      version: VERSION,
      issueLaunchUrl: () => dashboard.issueLaunchUrl(60000),
      status: () => {
        const sm = engine.getSnapshot().summary;
        return {
          totalRequests: sm.totalRequests,
          totalResponses: sm.totalResponses,
          totalErrors: sm.totalErrors,
          avgLatencyMs: sm.avgLatencyMs,
          p95LatencyMs: sm.p95LatencyMs,
          estimatedTotalTokens: sm.estimatedTotalTokens,
          serverName: sm.serverName ?? null,
          capturePayloads: sm.capturePayloads,
        };
      },
    });
    if (args.open) openInBrowser(dashboard.issueLaunchUrl(300000));
  }

  if (args.mode === 'demo') {
    await runDemo(engine);
    const shutdown = async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      await dashboard.stop();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    if (args.desktopIpc) {
      process.stdout.write(`READY ${dashInfo.port}\n`);
      let ipcBuf = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk: string) => {
        ipcBuf += chunk;
        let nl = ipcBuf.indexOf('\n');
        while (nl !== -1) {
          const cmd = ipcBuf.slice(0, nl).trim();
          ipcBuf = ipcBuf.slice(nl + 1);
          if (cmd === 'OPEN') {
            process.stdout.write(`LAUNCH_URL ${dashboard.issueLaunchUrl()}\n`);
          } else if (cmd === 'STOP') {
            void shutdown();
          }
          nl = ipcBuf.indexOf('\n');
        }
      });
      process.stdin.on('end', () => {
        void shutdown();
      });
      return;
    }

    if (!args.quiet) {
      process.stderr.write('[CODEWRKS Trace] Demo traffic loaded. Press Ctrl+C to exit.\n');
    }
    return;
  }

  if (args.mode === 'http') {
    if (!args.targetUrl) {
      process.stderr.write('Error: --target <url> is required in http mode\n');
      await dashboard.stop();
      process.exit(2);
    }
    const httpProxy = new HttpProxy({
      targetUrl: args.targetUrl,
      listenPort: args.listenPort,
      engine,
    });
    const proxyInfo = await httpProxy.start();
    if (!args.quiet) {
      process.stderr.write(`[CODEWRKS Trace] HTTP proxy listening: ${proxyInfo.url} -> ${args.targetUrl}\n`);
    }
    const shutdown = async () => {
      registry.close();
      await httpProxy.stop();
      await dashboard.stop();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return;
  }

  if (args.mode === 'stdio') {
    if (!args.command) {
      process.stderr.write('Error: stdio mode requires `-- <command> [args...]`\n');
      await dashboard.stop();
      process.exit(2);
    }
    const stdioProxy = new StdioProxy({
      command: args.command,
      args: args.commandArgs,
      engine,
    });

    const onSignal = async () => {
      registry.close();
      await stdioProxy.stop();
      await dashboard.stop();
      process.exit(0);
    };
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);

    const exitCode = await stdioProxy.start();
    registry.close();
    await dashboard.stop();
    process.exit(exitCode);
  }
}

main().catch((err) => {
  process.stderr.write(`[CODEWRKS Trace] Fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
