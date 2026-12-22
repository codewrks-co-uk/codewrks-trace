import assert from 'node:assert/strict';
import test from 'node:test';
import { NdjsonLineParser, SseEventParser } from '../dist/core/framing.js';
import { estimateTokens } from '../dist/intelligence/tokens.js';
import { ObservabilityEngine } from '../dist/observability/store.js';
import { isAllowedLoopbackOrigin, verifySessionToken, generateSessionToken } from '../dist/security/auth.js';
import { redactValue } from '../dist/security/redactor.js';

test('NdjsonLineParser handles fragmented UTF-8 Unicode and multiple messages per chunk', () => {
  const parser = new NdjsonLineParser();
  const msg1 = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'echo', params: { text: '🚀 日本語 café' } });
  const msg2 = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const combined = Buffer.from(`${msg1}\n${msg2}\r\n`, 'utf8');

  // Feed 2 bytes at a time to force multi-byte Unicode splits
  const parsed = [];
  for (let i = 0; i < combined.length; i += 2) {
    parsed.push(...parser.push(combined.subarray(i, i + 2)));
  }
  parsed.push(...parser.flush());

  assert.equal(parsed.length, 2);
  assert.equal(parsed[0]?.message?.id, 1);
  assert.equal((parsed[0]?.message?.params as { text: string }).text, '🚀 日本語 café');
  assert.equal(parsed[1]?.message?.id, 2);
});

test('SseEventParser parses fragmented SSE events with JSON-RPC payloads', () => {
  const parser = new SseEventParser();
  const raw =
    'event: message\nid: evt-1\ndata: {"jsonrpc":"2.0","id":7,"result":{"ok":true}}\n\n' +
    'data: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n';
  const buf = Buffer.from(raw, 'utf8');
  const events = [];
  for (let i = 0; i < buf.length; i += 7) {
    events.push(...parser.push(buf.subarray(i, i + 7)));
  }
  assert.equal(events.length, 2);
  assert.equal(events[0]?.id, 'evt-1');
  assert.equal(events[0]?.message?.id, 7);
  assert.equal(events[1]?.message?.method, 'notifications/progress');
});

test('redactValue redacts sensitive keys and secret patterns without mutating input', () => {
  const original = {
    authorization: 'Bearer super_secret_token_123456',
    apiKey: 'sk-abcdefghijklmnopqrstuvwxyz123456',
    nested: {
      note: 'Using token ghp_1234567890123456789012345 and eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.signature_123456',
      safe: 'hello world',
    },
  };
  const res = redactValue(original, { enabled: true });
  const out = res.value as typeof original;
  assert.equal(out.authorization, '[REDACTED]');
  assert.equal(out.apiKey, '[REDACTED]');
  assert.match(out.nested.note, /\[REDACTED_GITHUB_TOKEN\]/);
  assert.match(out.nested.note, /\[REDACTED_JWT\]/);
  assert.equal(out.nested.safe, 'hello world');
  assert.ok(res.redactedCount >= 4);
  // Original untouched
  assert.equal(original.apiKey, 'sk-abcdefghijklmnopqrstuvwxyz123456');
});

test('Auth helpers enforce constant-time token verification and loopback-only origins', () => {
  const tok = generateSessionToken();
  assert.equal(tok.length, 64);
  assert.equal(verifySessionToken(tok, tok), true);
  assert.equal(verifySessionToken('wrong', tok), false);
  assert.equal(isAllowedLoopbackOrigin('http://127.0.0.1:4319', 4319), true);
  assert.equal(isAllowedLoopbackOrigin('http://localhost:4319', 4319), true);
  assert.equal(isAllowedLoopbackOrigin('https://evil.example', 4319), false);
  assert.equal(isAllowedLoopbackOrigin('http://127.0.0.1:9999', 4319), false);
});

test('ObservabilityEngine enforces bounded ring buffer and metadata-only default', () => {
  const engine = new ObservabilityEngine({ transport: 'stdio', maxEvents: 5, capturePayloads: false });
  for (let i = 1; i <= 8; i++) {
    engine.recordClientMessage('c1', { jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'echo', arguments: { secret: 'abc' } } }, 100);
  }
  const snap = engine.getSnapshot();
  assert.equal(snap.summary.storedEvents, 5);
  assert.equal(snap.summary.evictedEvents, 3);
  assert.equal(snap.events[0]?.payloadCaptured, false);
  assert.equal(snap.events[0]?.requestPayload, undefined);

  const est = estimateTokens({ hello: 'world' });
  assert.equal(est.isEstimate, true);
  assert.ok(est.estimatedTokens >= 1);
});
