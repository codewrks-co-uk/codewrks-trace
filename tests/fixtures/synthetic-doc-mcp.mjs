import { StringDecoder } from 'node:string_decoder';

const decoder = new StringDecoder('utf8');
let buffer = '';

const SYNTHETIC_DOCS = {
  alpha: {
    title: 'Synthetic Architecture Brief (Alpha)',
    body: 'Disposable synthetic document used for CODEWRKS Trace acceptance testing. Embedded synthetic credential for redaction verification: sk-synthetic1234567890abcdef.',
  },
  beta: {
    title: 'Synthetic Latency Report (Beta)',
    body: 'Disposable synthetic benchmark summary: p95 latency 0.12 ms over loopback stdio.',
  },
};

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function handleMessage(msg) {
  const { id, method, params } = msg;
  if (!method) return;

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        serverInfo: { name: 'codewrks-synthetic-doc-mcp', version: '0.1.0' },
        capabilities: { tools: {} },
      },
    });
    return;
  }

  if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
    return;
  }

  if (method === 'tools/list') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        tools: [
          {
            name: 'read_synthetic_doc',
            description: 'Read a disposable synthetic document by slug ("alpha" or "beta").',
            inputSchema: {
              type: 'object',
              properties: { slug: { type: 'string', description: 'Document slug (alpha or beta)' } },
              required: ['slug'],
            },
          },
        ],
      },
    });
    return;
  }

  if (method === 'tools/call') {
    const name = params?.name;
    const slug = String(params?.arguments?.slug ?? 'alpha').toLowerCase();
    if (name === 'read_synthetic_doc') {
      const doc = SYNTHETIC_DOCS[slug] ?? SYNTHETIC_DOCS.alpha;
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `# ${doc.title}\n\n${doc.body}` }],
        },
      });
      return;
    }
    send({
      jsonrpc: '2.0',
      id,
      result: { isError: true, content: [{ type: 'text', text: `Unknown tool: ${name}` }] },
    });
    return;
  }

  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, result: {} });
  }
}

process.stdin.on('data', (chunk) => {
  buffer += decoder.write(chunk);
  let idx = buffer.indexOf('\n');
  while (idx !== -1) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (line) {
      try {
        handleMessage(JSON.parse(line));
      } catch {
        // ignore malformed frames
      }
    }
    idx = buffer.indexOf('\n');
  }
});
