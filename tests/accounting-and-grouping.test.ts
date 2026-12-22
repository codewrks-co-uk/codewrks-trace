import assert from 'node:assert/strict';
import test from 'node:test';
import { ObservabilityEngine } from '../dist/observability/store.js';

test('Accounting regression: tools/list schemas are never double-counted in session total', () => {
  const engine = new ObservabilityEngine({ transport: 'stdio', contextWindowTokens: 131072 });
  engine.registerConnection('c1');

  // 1. tools/list exchange
  engine.recordClientMessage('c1', { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, 60);
  engine.recordServerMessage(
    'c1',
    {
      jsonrpc: '2.0',
      id: 1,
      result: {
        tools: [
          {
            name: 'search_docs',
            description: 'Search indexed technical documentation with query filters. '.repeat(10),
            inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
          },
        ],
      },
    },
    900,
  );

  const afterList = engine.getSummary();
  assert.ok(afterList.estimatedSchemaTokens > 100);
  assert.equal(afterList.observedTrafficTokens, afterList.estimatedInputTokens + afterList.estimatedOutputTokens);
  // Before any non-discovery calls, nonSchemaTrafficTokens must be 0 and estimatedTotalTokens === estimatedSchemaTokens
  assert.equal(afterList.nonSchemaTrafficTokens, 0);
  assert.equal(
    afterList.estimatedTotalTokens,
    afterList.estimatedSchemaTokens,
    'tools/list wire output must not be added on top of advertised schema footprint',
  );

  // 2. Now execute a tools/call exchange
  engine.recordClientMessage(
    'c1',
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search_docs', arguments: { q: 'mcp' } } },
    120,
  );
  engine.recordServerMessage(
    'c1',
    { jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: 'Matching result paragraph.' }] } },
    180,
  );

  const afterCall = engine.getSummary();
  assert.ok(afterCall.nonSchemaTrafficTokens > 0);
  assert.equal(
    afterCall.estimatedTotalTokens,
    afterCall.estimatedSchemaTokens + afterCall.nonSchemaTrafficTokens,
  );
  // Must strictly be LESS than observedTrafficTokens + estimatedSchemaTokens (proving no double-count)
  assert.ok(
    afterCall.estimatedTotalTokens < afterCall.observedTrafficTokens + afterCall.estimatedSchemaTokens,
  );
});

test('Repeated request grouping consolidates identical calls, distinguishes different args, and retains zero secrets', () => {
  const engine = new ObservabilityEngine({ transport: 'stdio', capturePayloads: false });
  engine.registerConnection('c1');

  const secretToken = 'sk-ultra-secret-live-credential-99887766';

  // 3 identical calls (including reordered object keys on call #2)
  const argsList = [
    { path: 'src/app.ts', line: 10, apiKey: secretToken },
    { line: 10, apiKey: secretToken, path: 'src/app.ts' },
    { path: 'src/app.ts', line: 10, apiKey: secretToken },
  ];

  for (let i = 0; i < argsList.length; i++) {
    const id = 100 + i;
    engine.recordClientMessage(
      'c1',
      {
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name: 'read_file', arguments: argsList[i], _meta: { progressToken: id } },
      },
      140,
    );
    engine.recordServerMessage(
      'c1',
      { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'const x = 1;\n'.repeat(20) }] } },
      400,
    );
  }

  // 1 call with DIFFERENT arguments — must NOT merge into the group above
  engine.recordClientMessage(
    'c1',
    { jsonrpc: '2.0', id: 200, method: 'tools/call', params: { name: 'read_file', arguments: { path: 'src/other.ts', line: 1 } } },
    120,
  );
  engine.recordServerMessage(
    'c1',
    { jsonrpc: '2.0', id: 200, result: { content: [{ type: 'text', text: 'other' }] } },
    100,
  );

  const snap = engine.getSnapshot();
  assert.equal(snap.repeatedGroups.length, 1);

  const group = snap.repeatedGroups[0]!;
  assert.equal(group.toolName, 'read_file');
  assert.equal(group.totalOccurrences, 3);
  assert.equal(group.redundantCalls, 2);
  assert.equal(group.occurrences.length, 3);

  const perCallTokens = group.occurrences[0]!.estimatedTokens;
  assert.ok(perCallTokens > 0);
  assert.equal(group.estimatedTotalTokens, perCallTokens * 3);
  assert.equal(group.potentialAvoidableTokens, perCallTokens * 2);
  assert.equal(snap.summary.potentialAvoidableTokens, group.potentialAvoidableTokens);

  // Verify zero secret retention anywhere in snapshot or group fingerprints
  const serialized = JSON.stringify(snap);
  assert.doesNotMatch(serialized, /sk-ultra-secret-live-credential-99887766/);
});
