import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import type { Readable, Writable } from 'node:stream';
import { NdjsonLineParser } from '../core/framing.js';
import type { ObservabilityEngine } from '../observability/store.js';

export interface StdioProxyOptions {
  command: string;
  args: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  stdin?: Readable;
  stdout?: Writable;
  stderr?: Writable;
  engine: ObservabilityEngine;
  shutdownTimeoutMs?: number;
}

export class StdioProxy {
  private readonly options: StdioProxyOptions;
  private readonly connectionId: string;
  private child: ChildProcess | null = null;
  private closed = false;

  constructor(options: StdioProxyOptions) {
    this.options = options;
    this.connectionId = `stdio_${crypto.randomBytes(4).toString('hex')}`;
  }

  start(): Promise<number> {
    const stdin = this.options.stdin ?? process.stdin;
    const stdout = this.options.stdout ?? process.stdout;
    const stderr = this.options.stderr ?? process.stderr;
    const engine = this.options.engine;

    return new Promise((resolve) => {
      const child = spawn(this.options.command, this.options.args, {
        cwd: this.options.cwd ?? process.cwd(),
        env: this.options.env ?? process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.child = child;
      engine.registerConnection(this.connectionId);

      const clientParser = new NdjsonLineParser();
      const serverParser = new NdjsonLineParser();

      // Forward client stdin -> child.stdin with backpressure & zero mutation
      const onClientData = (chunk: Buffer | string) => {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
        try {
          const lines = clientParser.push(buf);
          for (const line of lines) {
            if (line.message) {
              engine.recordClientMessage(this.connectionId, line.message, line.byteLength);
            } else if (line.parseError) {
              engine.recordTransportDiagnostic(
                this.connectionId,
                `Client NDJSON parse warning: ${line.parseError}`,
                false,
              );
            }
          }
        } catch {
          // Never let inspection break forwarding
        }

        if (child.stdin && !child.stdin.destroyed && child.stdin.writable) {
          const ok = child.stdin.write(buf);
          if (!ok) {
            stdin.pause();
            child.stdin.once('drain', () => {
              if (!this.closed) stdin.resume();
            });
          }
        }
      };

      const onClientEnd = () => {
        try {
          for (const line of clientParser.flush()) {
            if (line.message) {
              engine.recordClientMessage(this.connectionId, line.message, line.byteLength);
            }
          }
        } catch {
          // ignore
        }
        if (child.stdin && !child.stdin.destroyed) {
          child.stdin.end();
        }
      };

      // Forward child.stdout -> client stdout with backpressure & zero mutation
      if (child.stdout) {
        child.stdout.on('data', (chunk: Buffer) => {
          try {
            const lines = serverParser.push(chunk);
            for (const line of lines) {
              if (line.message) {
                engine.recordServerMessage(this.connectionId, line.message, line.byteLength);
              } else if (line.parseError) {
                engine.recordTransportDiagnostic(
                  this.connectionId,
                  `Server NDJSON parse warning: ${line.parseError}`,
                  false,
                );
              }
            }
          } catch {
            // Never let inspection break forwarding
          }

          if (!stdout.destroyed && stdout.writable) {
            const ok = stdout.write(chunk);
            if (!ok && child.stdout) {
              child.stdout.pause();
              stdout.once('drain', () => {
                if (!this.closed && child.stdout) child.stdout.resume();
              });
            }
          }
        });

        child.stdout.on('end', () => {
          try {
            for (const line of serverParser.flush()) {
              if (line.message) {
                engine.recordServerMessage(this.connectionId, line.message, line.byteLength);
              }
            }
          } catch {
            // ignore
          }
        });
      }

      // Forward child.stderr -> stderr (never stdout)
      if (child.stderr) {
        child.stderr.on('data', (chunk: Buffer) => {
          if (!stderr.destroyed && stderr.writable) {
            stderr.write(chunk);
          }
        });
      }

      stdin.on('data', onClientData);
      stdin.on('end', onClientEnd);

      const cleanup = (code: number) => {
        if (this.closed) return;
        this.closed = true;
        stdin.off('data', onClientData);
        stdin.off('end', onClientEnd);
        engine.unregisterConnection(this.connectionId);
        resolve(code);
      };

      child.on('error', (err) => {
        engine.recordTransportDiagnostic(
          this.connectionId,
          `Child process error: ${err.message}`,
          true,
        );
        cleanup(1);
      });

      child.on('exit', (code, signal) => {
        if (signal) {
          engine.recordTransportDiagnostic(
            this.connectionId,
            `Child process exited via signal ${signal}`,
            false,
          );
        }
        cleanup(code ?? (signal ? 1 : 0));
      });
    });
  }

  async stop(): Promise<void> {
    if (!this.child || this.closed) return;
    const child = this.child;
    const timeoutMs = this.options.shutdownTimeoutMs ?? 3000;

    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };

      child.once('exit', done);
      try {
        child.kill('SIGTERM');
      } catch {
        done();
        return;
      }

      const timer = setTimeout(() => {
        if (!settled) {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
          done();
        }
      }, timeoutMs);
      timer.unref();
    });
  }
}
