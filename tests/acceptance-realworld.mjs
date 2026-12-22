import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { ObservabilityEngine } from '../dist/observability/store.js';
import { HttpProxy } from '../dist/proxy/http-proxy.js';
import { DashboardServer } from '../dist/server/dashboard-server.js';

const LMS = process.env.LMS_BIN ?? `${process.env.HOME}/.lmstudio/bin/lms`;
const OPENCODE = '/opt/homebrew/bin/opencode';
const LMS_PORT = 14321;

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

const TOOLS_LIST = [
  {
    name: 'read_synthetic_doc',
    description: 'Read a disposable synthetic document by slug ("alpha" or "beta").',
    inputSchema: {
      type: 'object',
      properties: { slug: { type: 'string', description: 'Document slug (alpha or beta)' } },
      required: ['slug'],
    },
  },
];

const upstream = http.createServer((req, res) => {
  req.on('error', () => {});
  res.on('error', () => {});
  if (req.method === 'GET') {
    res.writeHead(405, { Allow: 'POST' });
    res.end();
    return;
  }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8');
    if (!raw) {
      res.writeHead(400);
      res.end();
      return;
    }
    const msg = JSON.parse(raw);
    if (msg.method === 'server/discover') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            protocolVersion: '2026-07-28',
            serverInfo: { name: 'codewrks-synthetic-doc-mcp', version: '0.1.0' },
            capabilities: { tools: {} },
            tools: TOOLS_LIST,
          },
        }),
      );
      return;
    }
    if (msg.method === 'initialize') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            protocolVersion: msg.params?.protocolVersion ?? '2025-11-25',
            serverInfo: { name: 'codewrks-synthetic-doc-mcp', version: '0.1.0' },
            capabilities: { tools: {} },
          },
        }),
      );
      return;
    }
    if (msg.method && msg.method.startsWith('notifications/')) {
      res.writeHead(202);
      res.end();
      return;
    }
    if (msg.method === 'tools/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS_LIST } }));
      return;
    }
    if (msg.method === 'tools/call') {
      const slug = msg.params?.arguments?.slug || 'alpha';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            content: [
              {
                type: 'text',
                text: `Synthetic Document (${slug}): Title = "CODEWRKS Synthetic Acceptance Spec". Embedded synthetic token sk-synthetic1234567890abcdef for redaction check.`,
              },
            ],
          },
        }),
      );
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32601, message: 'Method not found' } }));
  });
});

await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
const upPort = upstream.address().port;

const engine = new ObservabilityEngine({ transport: 'streamable-http', capturePayloads: true });
const proxy = new HttpProxy({ targetUrl: `http://127.0.0.1:${upPort}/mcp`, engine });
const proxyInfo = await proxy.start();
const dash = new DashboardServer({ engine, port: 0 });
const dashInfo = await dash.start();

let tmpBase = '';
try {
  console.log('[1/3] Starting ephemeral LM Studio server & loading local qwen3.6-35b-a3b-mlx (-c 16384)...');
  try {
    execFileSync(LMS, ['server', 'start', '--port', String(LMS_PORT)], { stdio: 'pipe' });
  } catch {}
  execFileSync(
    LMS,
    ['load', 'qwen3.6-35b-a3b-mlx', '--identifier', 'cw-trace-test', '-c', '16384', '--ttl', '90', '-y'],
    { stdio: 'pipe', timeout: 60000 },
  );

  // Verify LM Studio SSRF loopback guard on dynamic ephemeral_mcp (documented behaviour)
  const lmsProbe = await fetch(`http://127.0.0.1:${LMS_PORT}/api/v1/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'cw-trace-test',
      input: 'Hi',
      integrations: [{ type: 'ephemeral_mcp', server_label: 'local_test', server_url: proxyInfo.url }],
    }),
  });
  const lmsProbeJson = await lmsProbe.json();
  console.log('=== LM STUDIO VERIFICATION ===');
  console.log('Local MLX Inference Server Status: ONLINE (qwen3.6-35b-a3b-mlx)');
  console.log('Dynamic ephemeral_mcp loopback policy:', lmsProbeJson?.error?.message ?? 'allowed');

  // Execute full OpenCode v2.4.4 --standalone live tool-call flow routed through CODEWRKS Trace
  console.log('[2/3] Running OpenCode v2.4.4 --standalone + local LM Studio LLM -> CODEWRKS Trace -> synthetic-doc-mcp...');
  tmpBase = '/private/tmp/cw-oc-accept-' + Date.now();
  const tmpHome = path.join(tmpBase, 'home');
  const tmpCfg = path.join(tmpHome, '.config', 'opencode');
  const tmpProj = path.join(tmpBase, 'proj');
  fs.mkdirSync(tmpCfg, { recursive: true });
  fs.mkdirSync(tmpProj, { recursive: true });

  const cliPath = path.resolve(import.meta.dirname, '..', 'dist', 'cli.js');
  const stdioDoc = path.resolve(import.meta.dirname, 'fixtures', 'synthetic-doc-mcp.mjs');
  const stdioExportLog = path.join(tmpBase, 'stdio-trace.stderr.log');

  const ocConfig = {
    provider: {
      lmstudio: {
        npm: '@ai-sdk/openai-compatible',
        name: 'LM Studio Local',
        options: { baseURL: `http://127.0.0.1:${LMS_PORT}/v1`, apiKey: 'lm-studio' },
        models: { 'cw-trace-test': { name: 'Qwen 3.6 35B MLX', tool_call: true } },
      },
    },
    mcp: {
      'synthetic-http': { type: 'remote', url: proxyInfo.url, enabled: true },
      'synthetic-stdio': {
        type: 'local',
        command: [process.execPath, cliPath, 'stdio', '--port', '0', '--capture-payloads', '--', process.execPath, stdioDoc],
        enabled: true,
      },
    },
  };
  fs.writeFileSync(path.join(tmpCfg, 'opencode.json'), JSON.stringify(ocConfig, null, 2));
  fs.writeFileSync(path.join(tmpProj, 'opencode.json'), JSON.stringify(ocConfig, null, 2));

  const ocOut = await new Promise((resolve, reject) => {
    const child = spawn(
      OPENCODE,
      [
        'run',
        '--standalone',
        '--archived',
        '--auto',
        '-m',
        'lmstudio/cw-trace-test',
        'Call read_synthetic_doc from synthetic-http with slug "alpha" twice (two separate calls with slug "alpha"), then reply with the document Title in one short sentence.',
      ],
      {
        cwd: tmpProj,
        env: {
          ...process.env,
          HOME: tmpHome,
          XDG_CONFIG_HOME: path.join(tmpHome, '.config'),
          XDG_DATA_HOME: path.join(tmpHome, '.local', 'share'),
          XDG_STATE_HOME: path.join(tmpHome, '.local', 'state'),
          XDG_CACHE_HOME: path.join(tmpHome, '.cache'),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let out = '';
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr.on('data', (d) => { out += d.toString('utf8'); });
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('OpenCode timeout'));
    }, 75000);
    child.on('close', () => {
      clearTimeout(timer);
      resolve(out);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  const snap = await (
    await fetch(`http://127.0.0.1:${dashInfo.port}/api/snapshot`, {
      headers: { Authorization: `Bearer ${dashInfo.token}` },
    })
  ).json();
  const jsonl = await (
    await fetch(`http://127.0.0.1:${dashInfo.port}/api/export.jsonl?token=${dashInfo.token}`)
  ).text();

  console.log('=== OPENCODE v2.4.4 LIVE TRACE ACCEPTANCE ===');
  console.log('OpenCode Final Output:\n' + ocOut.trim());
  console.log('Trace Summary:', JSON.stringify(snap.summary, null, 2));
  console.log('Trace Repeated Groups:', JSON.stringify(snap.repeatedGroups, null, 2));
  console.log(
    'Trace Events:',
    JSON.stringify(
      snap.events.map((e) => ({
        seq: e.seq,
        method: e.method,
        toolName: e.toolName,
        status: e.status,
        durationMs: Number((e.durationMs || 0).toFixed(2)),
        inTok: e.estimatedInputTokens,
        outTok: e.estimatedOutputTokens,
        redacted: e.redactedFieldsCount,
      })),
      null,
      2,
    ),
  );
  console.log(
    'Redaction Verified (zero raw sk-synthetic & [REDACTED_OPENAI_KEY] present):',
    !jsonl.includes('sk-synthetic1234567890abcdef') && jsonl.includes('[REDACTED_OPENAI_KEY]'),
  );
} finally {
  console.log('[3/3] Unloading ephemeral model, stopping LM Studio server, and cleaning /tmp...');
  try {
    execFileSync(LMS, ['unload', 'cw-trace-test'], { stdio: 'pipe' });
  } catch {}
  try {
    execFileSync(LMS, ['server', 'stop'], { stdio: 'pipe' });
  } catch {}
  await dash.stop();
  await proxy.stop();
  upstream.closeAllConnections?.();
  upstream.close();
  if (tmpBase) fs.rmSync(tmpBase, { recursive: true, force: true });
  console.log('Acceptance cleanup complete.');
}
