import { spawn } from 'node:child_process';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { PassThrough } from 'node:stream';
import { NdjsonLineParser } from '../src/core/framing.js';
import { ObservabilityEngine } from '../src/observability/store.js';
import { StdioProxy } from '../src/proxy/stdio-proxy.js';

const SYNTHETIC_STDIO = path.resolve(import.meta.dirname, 'fixtures', 'synthetic-mcp-stdio.mjs');
const ITERATIONS = 300;

function stats(arr: number[]) {
  const sorted = [...arr].sort((a, b) => a - b);
  const sum = arr.reduce((a, b) => a + b, 0);
  return {
    avgMs: sum / arr.length,
    p50Ms: sorted[Math.floor(sorted.length * 0.5)] ?? 0,
    p95Ms: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
  };
}

async function benchDirect(): Promise<number[]> {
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
  return latencies;
}

async function benchProxied(capturePayloads: boolean): Promise<number[]> {
  const engine = new ObservabilityEngine({ transport: 'stdio', capturePayloads });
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
  return latencies;
}

const direct = stats(await benchDirect());
const metaOnly = stats(await benchProxied(false));
const fullPayload = stats(await benchProxied(true));

console.log(JSON.stringify({ iterations: ITERATIONS, direct, metaOnly, fullPayload }, null, 2));
