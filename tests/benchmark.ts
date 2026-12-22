import { spawn } from 'node:child_process';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { PassThrough } from 'node:stream';
import { NdjsonLineParser } from '../src/core/framing.js';
import { ObservabilityEngine } from '../src/observability/store.js';
import { StdioProxy } from '../src/proxy/stdio-proxy.js';

const SYNTHETIC_STDIO = path.resolve(import.meta.dirname, 'fixtures', 'synthetic-mcp-stdio.mjs');
const ITERATIONS = 500;

function stats(arr: number[]) {
  const sorted = [...arr].sort((a, b) => a - b);
  const sum = arr.reduce((a, b) => a + b, 0);
  return {
    avgMs: Number((sum / arr.length).toFixed(4)),
    p50Ms: Number((sorted[Math.floor(sorted.length * 0.5)] ?? 0).toFixed(4)),
    p95Ms: Number((sorted[Math.floor(sorted.length * 0.95)] ?? 0).toFixed(4)),
    p99Ms: Number((sorted[Math.floor(sorted.length * 0.99)] ?? 0).toFixed(4)),
  };
}

async function benchDirect() {
  const child = spawn(process.execPath, [SYNTHETIC_STDIO], { stdio: ['pipe', 'pipe', 'pipe'] });
  const parser = new NdjsonLineParser();
  const latencies: number[] = [];

  for (let i = 1; i <= ITERATIONS; i++) {
    const t0 = performance.now();
    await new Promise<void>((resolve) => {
      const onData = (chunk: Buffer) => {
        for (const line of parser.push(chunk)) {
          if (line.message?.id === i) {
            child.stdout.off('data', onData);
            resolve();
          }
        }
      };
      child.stdout.on('data', onData);
      child.stdin.write(
        JSON.stringify({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'echo', arguments: { text: 'bench' } } }) + '\n',
      );
    });
    latencies.push(performance.now() - t0);
  }
  child.kill('SIGTERM');
  return stats(latencies);
}

async function benchProxied(capturePayloads: boolean) {
  const memBefore = process.memoryUsage();
  const engine = new ObservabilityEngine({ transport: 'stdio', capturePayloads, maxEvents: 2000 });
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
  const latencies: number[] = [];

  for (let i = 1; i <= ITERATIONS; i++) {
    const t0 = performance.now();
    await new Promise<void>((resolve) => {
      const onData = (chunk: Buffer) => {
        for (const line of parser.push(chunk)) {
          if (line.message?.id === i) {
            stdout.off('data', onData);
            resolve();
          }
        }
      };
      stdout.on('data', onData);
      stdin.write(
        JSON.stringify({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'echo', arguments: { text: 'bench' } } }) + '\n',
      );
    });
    latencies.push(performance.now() - t0);
  }
  await proxy.stop();
  await exitP;
  const memAfter = process.memoryUsage();
  return {
    latency: stats(latencies),
    heapDeltaMb: Number(((memAfter.heapUsed - memBefore.heapUsed) / (1024 * 1024)).toFixed(2)),
    rssMb: Number((memAfter.rss / (1024 * 1024)).toFixed(2)),
  };
}

const direct = await benchDirect();
const metaOnly = await benchProxied(false);
const fullPayload = await benchProxied(true);

console.log(
  JSON.stringify(
    {
      iterations: ITERATIONS,
      direct,
      metaOnly,
      fullPayload,
      overheadAvgMs: {
        metaOnly: Number((metaOnly.latency.avgMs - direct.avgMs).toFixed(4)),
        fullPayload: Number((fullPayload.latency.avgMs - direct.avgMs).toFixed(4)),
      },
    },
    null,
    2,
  ),
);
