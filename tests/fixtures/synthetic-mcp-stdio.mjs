import { StringDecoder } from 'node:string_decoder';

const decoder = new StringDecoder('utf8');
let buffer = '';

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function handleMessage(msg) {
  const { id, method, params } = msg;
  if (method === 'notifications/cancelled' || method === '$/cancelRequest') {
    return;
  }

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        serverInfo: { name: 'synthetic-mcp-server', version: '0.1.0' },
        capabilities: { tools: {}, resources: {}, prompts: {} },
      },
    });
    return;
  }

  if (method === 'tools/list') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        tools: [
          {
            name: 'echo',
            description: 'Echo back UTF-8 text and Unicode characters.',
            inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
          },
          {
            name: 'delayed',
            description: 'Respond after delayMs to test concurrent out-of-order responses.',
            inputSchema: { type: 'object', properties: { delayMs: { type: 'number' }, tag: { type: 'string' } } },
          },
          {
            name: 'large_payload',
            description: 'Return a large payload of sizeBytes.',
            inputSchema: { type: 'object', properties: { sizeBytes: { type: 'number' } } },
          },
          {
            name: 'fail_tool',
            description: 'Return a tool-level error (isError: true).',
            inputSchema: { type: 'object', properties: {} },
          },
        ],
      },
    });
    return;
  }

  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments ?? {};
    if (name === 'echo') {
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: String(args.text ?? '') }] } });
      return;
    }
    if (name === 'delayed') {
      const delayMs = Number(args.delayMs ?? 10);
      setTimeout(() => {
        send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: String(args.tag ?? 'done') }] } });
      }, delayMs);
      return;
    }
    if (name === 'large_payload') {
      const sizeBytes = Number(args.sizeBytes ?? 32768);
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'x'.repeat(sizeBytes) }] } });
      return;
    }
    if (name === 'fail_tool') {
      send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: 'synthetic tool failure' }] } });
      return;
    }
  }

  if (method === 'resources/list') {
    send({ jsonrpc: '2.0', id, result: { resources: [{ uri: 'mem://readme', name: 'Readme' }] } });
    return;
  }

  if (method === 'resources/read') {
    send({ jsonrpc: '2.0', id, result: { contents: [{ uri: params?.uri ?? 'mem://readme', text: 'hello' }] } });
    return;
  }

  if (method === 'prompts/list') {
    send({ jsonrpc: '2.0', id, result: { prompts: [{ name: 'summarize' }] } });
    return;
  }

  if (method === 'prompts/get') {
    send({ jsonrpc: '2.0', id, result: { messages: [{ role: 'user', content: { type: 'text', text: 'Summarize' } }] } });
    return;
  }

  // Support unknown methods cleanly
  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, result: { unknownMethodEcho: method ?? null } });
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
        // ignore
      }
    }
    idx = buffer.indexOf('\n');
  }
});
