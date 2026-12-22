import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import WebSocket from 'ws';
import { NdjsonLineParser } from '../dist/core/framing.js';
import { ObservabilityEngine } from '../dist/observability/store.js';
import { HttpProxy } from '../dist/proxy/http-proxy.js';
import { StdioProxy } from '../dist/proxy/stdio-proxy.js';
import { DashboardServer } from '../dist/server/dashboard-server.js';

const SYNTHETIC_STDIO = path.resolve(import.meta.dirname, 'fixtures', 'synthetic-mcp-stdio.mjs');

test('StdioProxy preserves protocol transparency, concurrency, out-of-order, cancellation, Unicode & cleanup', async () => {
  const engine = new ObservabilityEngine({ transport: 'stdio', capturePayloads: true });
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();

  const proxy = new StdioProxy({
    command: process.execPath,
    args: [SYNTHETIC_STDIO],
    stdin,
    stdout,
    stderr,
    engine,
  });

  const exitPromise = proxy.start();
  const parser = new NdjsonLineParser();
  const received: Array<Record<string, unknown>> = [];

  stdout.on('data', (chunk: Buffer) => {
    for (const line of parser.push(chunk)) {
      if (line.message) received.push(line.message as Record<string, unknown>);
    }
  });

  const waitForCount = async (n: number) => {
    const deadline = Date.now() + 4000;
    while (received.length < n && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.ok(received.length >= n, `Expected >= ${n} responses, got ${received.length}`);
  };

  // 1. Initialize + tools/list + Unicode echo
  stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) + '\n');
  stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
  stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'echo', arguments: { text: 'こんにちは 🚀' } } }) + '\n');
  await waitForCount(3);

  // 2. Concurrent out-of-order responses (id 10 slower than id 11)
  stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'delayed', arguments: { delayMs: 60, tag: 'slow' } } }) + '\n');
  stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'delayed', arguments: { delayMs: 5, tag: 'fast' } } }) + '\n');
  await waitForCount(5);

  // 3. Cancellation + large payload + unknown method
  stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'delayed', arguments: { delayMs: 200, tag: 'cancel_me' } } }) + '\n');
  stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 12 } }) + '\n');
  stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: 'large_payload', arguments: { sizeBytes: 24576 } } }) + '\n');
  stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 14, method: 'custom/unknown_method', params: {} }) + '\n');
  await waitForCount(7);

  await proxy.stop();
  await exitPromise;

  const snap = engine.getSnapshot();
  assert.equal(snap.summary.protocolVersion, '2025-06-18');
  assert.equal(snap.summary.serverName, 'synthetic-mcp-server');
  assert.ok(snap.summary.maxConcurrentRequests >= 2);
  assert.ok(snap.events.some((e) => e.status === 'cancelled'));
  assert.ok(snap.events.some((e) => e.isOversizedResponse === true));
  assert.ok(snap.events.some((e) => e.method === 'custom/unknown_method' && e.status === 'ok'));
});

test('HttpProxy forwards Streamable HTTP JSON & SSE streams and recovers from upstream failure', async () => {
  // Synthetic upstream MCP HTTP server
  const upstream = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: number; method?: string };
      if (body.method === 'tools/call') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progress: 50 } })}\n\n`);
        res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { ok: true } })}\n\n`);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: [] } }));
    });
  });

  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const upPort = (upstream.address() as { port: number }).port;

  const engine = new ObservabilityEngine({ transport: 'streamable-http' });
  const proxy = new HttpProxy({
    targetUrl: `http://127.0.0.1:${upPort}/mcp`,
    engine,
  });
  const info = await proxy.start();

  // 1. JSON request
  const res1 = await fetch(info.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(res1.status, 200);
  const json1 = (await res1.json()) as { id: number };
  assert.equal(json1.id, 1);

  // 2. SSE streaming response
  const res2 = await fetch(info.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'stream_test' } }),
  });
  assert.equal(res2.status, 200);
  const sseText = await res2.text();
  assert.match(sseText, /notifications\/progress/);

  // 3. Upstream down recovery
  await new Promise<void>((r) => upstream.close(() => r()));
  const res3 = await fetch(info.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
  });
  assert.equal(res3.status, 502);

  await proxy.stop();
  const snap = engine.getSnapshot();
  assert.ok(snap.summary.totalRequests >= 3);
  assert.ok(snap.summary.totalErrors >= 1);
});

test('DashboardServer enforces token auth, origin validation, WebSocket auth & JSONL export', async () => {
  const engine = new ObservabilityEngine({ transport: 'stdio', capturePayloads: true });
  engine.recordClientMessage('c1', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo', apiKey: 'sk-12345678901234567890' } }, 120);

  const dash = new DashboardServer({ engine, port: 0 });
  const info = await dash.start();

  try {
    // Unauthenticated API -> 401
    const unauth = await fetch(`http://127.0.0.1:${info.port}/api/snapshot`);
    assert.equal(unauth.status, 401);

    // Cross-origin -> 403
    const badOrigin = await fetch(`http://127.0.0.1:${info.port}/api/snapshot`, {
      headers: { Authorization: `Bearer ${info.token}`, Origin: 'https://evil.example' },
    });
    assert.equal(badOrigin.status, 403);

    // Authenticated API -> 200
    const okRes = await fetch(`http://127.0.0.1:${info.port}/api/snapshot`, {
      headers: { Authorization: `Bearer ${info.token}` },
    });
    assert.equal(okRes.status, 200);

    // Export JSONL is redacted
    const exportRes = await fetch(`http://127.0.0.1:${info.port}/api/export.jsonl?token=${info.token}`);
    assert.equal(exportRes.status, 200);
    const jsonl = await exportRes.text();
    assert.doesNotMatch(jsonl, /sk-12345678901234567890/);
    assert.match(jsonl, /\[REDACTED\]/);

    // Unauthenticated WebSocket rejected
    await assert.rejects(
      () =>
        new Promise((resolve, reject) => {
          const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws`);
          ws.on('open', () => resolve(ws));
          ws.on('error', reject);
        }),
    );

    // Authenticated WebSocket succeeds and receives snapshot
    const wsMsg = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws?token=${info.token}`);
      ws.on('message', (data) => {
        ws.close();
        resolve(data.toString('utf8'));
      });
      ws.on('error', reject);
    });
    assert.match(wsMsg, /"type":"snapshot"/);
  } finally {
    await dash.stop();
  }
});

test('CLI binary responds to --version', () => {
  const cliPath = path.resolve(import.meta.dirname, '..', 'dist', 'cli.js');
  const out = execFileSync(process.execPath, [cliPath, '--version'], { encoding: 'utf8' });
  assert.equal(out.trim(), '0.1.0');
});

test('DashboardServer supports single-use launch cookie handoff, CSRF header enforcement & controlled shutdown', async () => {
  const engine = new ObservabilityEngine({ transport: 'stdio', capturePayloads: false });
  let shutdownCalled = false;
  const dash = new DashboardServer({
    engine,
    port: 0,
    onShutdownRequest: () => {
      shutdownCalled = true;
    },
  });
  const info = await dash.start();

  try {
    // 1. Health probe returns status without leaking token
    const healthRes = await fetch(`http://127.0.0.1:${info.port}/healthz`);
    assert.equal(healthRes.status, 200);
    const healthBody = await healthRes.text();
    assert.doesNotMatch(healthBody, new RegExp(info.token));

    // 2. Single-use launch URL exchanges for HttpOnly SameSite=Strict cookie and 302 redirect
    const launchUrl = dash.issueLaunchUrl();
    assert.doesNotMatch(launchUrl, new RegExp(info.token));

    const exchangeRes = await fetch(launchUrl, { redirect: 'manual' });
    assert.equal(exchangeRes.status, 302);
    assert.equal(exchangeRes.headers.get('location'), '/');
    const setCookie = exchangeRes.headers.get('set-cookie') ?? '';
    assert.match(setCookie, /cw_trace_auth=/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    const cookieHeader = setCookie.split(';')[0] ?? '';

    // 3. Replaying the same single-use launch URL is rejected (401)
    const replayRes = await fetch(launchUrl, { redirect: 'manual' });
    assert.equal(replayRes.status, 401);

    // 4. Cookie authenticates GET /api/snapshot and WebSocket /ws
    const snapRes = await fetch(`http://127.0.0.1:${info.port}/api/snapshot`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(snapRes.status, 200);
    const snapJson = (await snapRes.json()) as { canShutdown?: boolean };
    assert.equal(snapJson.canShutdown, true);

    const wsMsg = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws`, {
        headers: { Cookie: cookieHeader, Origin: `http://127.0.0.1:${info.port}` },
      });
      ws.on('message', (data) => {
        ws.close();
        resolve(data.toString('utf8'));
      });
      ws.on('error', reject);
    });
    assert.match(wsMsg, /"type":"snapshot"/);

    // 5. Cookie-authenticated POST without X-Requested-With is blocked (403 CSRF defense)
    const csrfBlocked = await fetch(`http://127.0.0.1:${info.port}/api/clear`, {
      method: 'POST',
      headers: { Cookie: cookieHeader },
    });
    assert.equal(csrfBlocked.status, 403);

    // 6. Cookie-authenticated POST /api/shutdown with X-Requested-With succeeds
    const stopRes = await fetch(`http://127.0.0.1:${info.port}/api/shutdown`, {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'X-Requested-With': 'codewrks-trace' },
    });
    assert.equal(stopRes.status, 200);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(shutdownCalled, true);
  } finally {
    await dash.stop();
  }
});

test('CLI demo --desktop-ipc emits READY/LAUNCH_URL without printing tokens and exits cleanly on STOP', async () => {
  const cliPath = path.resolve(import.meta.dirname, '..', 'dist', 'cli.js');
  const child = spawn(process.execPath, [cliPath, 'demo', '--desktop-ipc', '--port', '0'], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stdoutText = '';
  let stderrText = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdoutText += chunk;
  });
  child.stderr.on('data', (chunk: string) => {
    stderrText += chunk;
  });

  const waitForMatch = async (re: RegExp) => {
    const deadline = Date.now() + 5000;
    while (!re.test(stdoutText) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const m = stdoutText.match(re);
    assert.ok(m, `Timed out waiting for ${String(re)} in stdout: ${stdoutText}`);
    return m;
  };

  const readyMatch = await waitForMatch(/^READY (\d+)$/m);
  const port = Number(readyMatch[1]);
  assert.ok(port > 0);

  child.stdin.write('OPEN\n');
  const launchMatch = await waitForMatch(/^LAUNCH_URL (http:\/\/127\.0\.0\.1:\d+\/auth\/launch\/[0-9a-f]{48})$/m);
  assert.ok(launchMatch[1]);
  assert.doesNotMatch(stdoutText, /\?token=/);
  assert.equal(stderrText, '');

  child.stdin.write('STOP\n');
  const exitCode = await new Promise<number | null>((resolve) => {
    child.on('exit', (code) => resolve(code));
  });
  assert.equal(exitCode, 0);
});
