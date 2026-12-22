import assert from 'node:assert/strict';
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

test('Security: WebSocket broadcasts redact secrets and sessions are isolated by token', async () => {
  const engineA = new ObservabilityEngine({ transport: 'stdio', capturePayloads: true });
  const engineB = new ObservabilityEngine({ transport: 'stdio', capturePayloads: true });

  const dashA = new DashboardServer({ engine: engineA, port: 0 });
  const dashB = new DashboardServer({ engine: engineB, port: 0 });
  const infoA = await dashA.start();
  const infoB = await dashB.start();

  try {
    // Session isolation: token A cannot read session B
    const crossRes = await fetch(`http://127.0.0.1:${infoB.port}/api/snapshot`, {
      headers: { Authorization: `Bearer ${infoA.token}` },
    });
    assert.equal(crossRes.status, 401);

    // Connect WS to dashA and verify live broadcast redacts secrets
    const messages: string[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${infoA.port}/ws?token=${infoA.token}`);
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));
    ws.on('message', (d) => messages.push(d.toString('utf8')));

    engineA.recordClientMessage(
      'c1',
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'echo',
          arguments: {
            token: 'sk-ant-secretvalue12345678901234',
            xss: '<script>alert("xss")</script>',
          },
        },
      },
      180,
    );

    await new Promise((r) => setTimeout(r, 40));
    ws.close();

    const combined = messages.join('\n');
    assert.doesNotMatch(combined, /sk-ant-secretvalue12345678901234/);
    assert.match(combined, /\[REDACTED/);
  } finally {
    await dashA.stop();
    await dashB.stop();
  }
});

test('Resilience: malformed JSON on stdio does not corrupt forwarding or crash proxy', async () => {
  const engine = new ObservabilityEngine({ transport: 'stdio' });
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

  const exitP = proxy.start();
  const parser = new NdjsonLineParser();
  const received: Array<Record<string, unknown>> = [];
  stdout.on('data', (c: Buffer) => {
    for (const l of parser.push(c)) {
      if (l.message) received.push(l.message as Record<string, unknown>);
    }
  });

  // Send malformed JSON followed by valid JSON-RPC
  stdin.write('{not valid json\n');
  stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/call', params: { name: 'echo', arguments: { text: 'alive' } } }) + '\n');

  const deadline = Date.now() + 3000;
  while (received.length < 1 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 15));
  }

  await proxy.stop();
  await exitP;

  assert.equal(received.length, 1);
  assert.equal(received[0]?.id, 99);
});

test('Reliability: backpressure with tiny highWaterMark, sustained 500-call workload & bounded memory', async () => {
  const engine = new ObservabilityEngine({ transport: 'stdio', maxEvents: 100, capturePayloads: false });
  const stdin = new PassThrough({ highWaterMark: 64 });
  const stdout = new PassThrough({ highWaterMark: 64 });
  const stderr = new PassThrough();

  const proxy = new StdioProxy({
    command: process.execPath,
    args: [SYNTHETIC_STDIO],
    stdin,
    stdout,
    stderr,
    engine,
  });

  const exitP = proxy.start();
  const parser = new NdjsonLineParser();
  let count = 0;
  stdout.on('data', (c: Buffer) => {
    for (const l of parser.push(c)) {
      if (l.message) count++;
    }
  });

  const TOTAL = 500;
  for (let i = 1; i <= TOTAL; i++) {
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'echo', arguments: { text: 'bp' } } }) + '\n');
  }

  const deadline = Date.now() + 8000;
  while (count < TOTAL && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 20));
  }

  await proxy.stop();
  await exitP;

  assert.equal(count, TOTAL);
  const snap = engine.getSnapshot();
  assert.equal(snap.summary.storedEvents, 100);
  assert.ok(snap.summary.evictedEvents >= 400);
});

test('MCP 2026-07-28: stateless requests, headers, _meta, server/discover, input_required, and cacheable lists', async () => {
  const upstream = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: number; method?: string };
      if (body.method === 'server/discover') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            protocolVersion: '2026-07-28',
            serverInfo: { name: 'stateless-mcp', version: '2.0.0' },
            tools: [{ name: 'approve_payment', description: 'Needs user confirmation', inputSchema: { type: 'object' } }],
          },
        }));
        return;
      }
      if (body.method === 'tools/list') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: { tools: [], ttlMs: 30000, cacheScope: 'global' },
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        id: body.id,
        result: { status: 'input_required', prompt: 'Confirm action?' },
      }));
    });
  });

  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const upPort = (upstream.address() as { port: number }).port;

  const engine = new ObservabilityEngine({ transport: 'streamable-http' });
  const proxy = new HttpProxy({ targetUrl: `http://127.0.0.1:${upPort}/mcp`, engine });
  const info = await proxy.start();

  try {
    // 1. server/discover without prior initialize
    await fetch(info.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2026-07-28',
        'Mcp-Method': 'server/discover',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: {} }),
    });

    // 2. Cacheable tools/list
    await fetch(info.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'MCP-Protocol-Version': '2026-07-28' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    });

    // 3. MRTR input_required response
    await fetch(info.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2026-07-28',
        'Mcp-Method': 'tools/call',
        'Mcp-Name': 'approve_payment',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'approve_payment', arguments: {} },
        _meta: { 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1.0' } },
      }),
    });

    const snap = engine.getSnapshot();
    assert.equal(snap.summary.protocolVersion, '2026-07-28');
    assert.equal(snap.summary.serverName, 'stateless-mcp');
    assert.equal(snap.summary.totalErrors, 0);
    assert.ok(snap.events.some((e) => e.cacheTtlMs === 30000 && e.cacheScope === 'global'));
    assert.ok(snap.events.some((e) => e.status === 'input_required' && e.toolName === 'approve_payment'));
  } finally {
    await proxy.stop();
    await new Promise<void>((r) => upstream.close(() => r()));
  }
});
