import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import { SseEventParser } from '../core/framing.js';
import type { ObservabilityEngine } from '../observability/store.js';
import type { JsonRpcMessage } from '../types.js';

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  'proxy-authenticate',
  'proxy-authorization',
  'expect',
]);

export interface HttpProxyOptions {
  targetUrl: string;
  listenHost?: string;
  listenPort?: number;
  engine: ObservabilityEngine;
}

export class HttpProxy {
  private readonly target: URL;
  private readonly listenHost: string;
  private readonly listenPort: number;
  private readonly engine: ObservabilityEngine;
  private server: http.Server | null = null;

  constructor(options: HttpProxyOptions) {
    this.target = new URL(options.targetUrl);
    this.listenHost = options.listenHost ?? '127.0.0.1';
    this.listenPort = options.listenPort ?? 0;
    this.engine = options.engine;
  }

  async start(): Promise<{ host: string; port: number; url: string }> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this.handleRequest(req, res);
      });
      this.server = server;

      server.on('error', (err) => reject(err));
      server.listen(this.listenPort, this.listenHost, () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : this.listenPort;
        resolve({
          host: this.listenHost,
          port,
          url: `http://${this.listenHost}:${port}${this.target.pathname === '/' ? '' : this.target.pathname}`,
        });
      });
    });
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    return new Promise((resolve) => {
      srv.close(() => resolve());
    });
  }

  private handleRequest(clientReq: IncomingMessage, clientRes: ServerResponse): void {
    const connId = `http_${crypto.randomBytes(4).toString('hex')}`;
    this.engine.registerConnection(connId);

    clientReq.on('error', () => {
      this.engine.unregisterConnection(connId);
    });
    clientRes.on('error', () => {
      this.engine.unregisterConnection(connId);
    });

    const reqChunks: Buffer[] = [];
    clientReq.on('data', (chunk: Buffer) => reqChunks.push(chunk));
    clientReq.on('end', () => {
      const bodyBuf = Buffer.concat(reqChunks);
      const transportMeta = {
        ...(typeof clientReq.headers['mcp-protocol-version'] === 'string'
          ? { protocolVersion: clientReq.headers['mcp-protocol-version'] }
          : {}),
        ...(typeof clientReq.headers['mcp-method'] === 'string'
          ? { mcpMethod: clientReq.headers['mcp-method'] }
          : {}),
        ...(typeof clientReq.headers['mcp-name'] === 'string'
          ? { mcpName: clientReq.headers['mcp-name'] }
          : {}),
      };

      if (bodyBuf.length > 0) {
        try {
          const text = bodyBuf.toString('utf8');
          const parsed = JSON.parse(text) as unknown;
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (item && typeof item === 'object') {
                this.engine.recordClientMessage(
                  connId,
                  item as JsonRpcMessage,
                  Buffer.byteLength(JSON.stringify(item), 'utf8'),
                  transportMeta,
                );
              }
            }
          } else if (parsed && typeof parsed === 'object') {
            this.engine.recordClientMessage(connId, parsed as JsonRpcMessage, bodyBuf.length, transportMeta);
          }
        } catch {
          // Non-JSON body; forward verbatim
        }
      }

      const upstreamPath = clientReq.url || this.target.pathname + this.target.search;
      const forwardUrl = new URL(upstreamPath, this.target.origin);

      const headers: http.OutgoingHttpHeaders = {};
      for (const [k, v] of Object.entries(clientReq.headers)) {
        if (!HOP_BY_HOP_HEADERS.has(k.toLowerCase()) && k.toLowerCase() !== 'content-length') {
          headers[k] = v;
        }
      }
      headers.host = this.target.host;
      if (bodyBuf.length > 0) {
        headers['content-length'] = String(bodyBuf.length);
      }

      const transport = forwardUrl.protocol === 'https:' ? https : http;
      const upstreamReq = transport.request(
        forwardUrl,
        {
          method: clientReq.method ?? 'POST',
          headers,
        },
        (upstreamRes) => {
          const contentType = String(upstreamRes.headers['content-type'] ?? '').toLowerCase();
          const isSse = contentType.includes('text/event-stream');

          const resHeaders: http.OutgoingHttpHeaders = {};
          for (const [k, v] of Object.entries(upstreamRes.headers)) {
            if (!HOP_BY_HOP_HEADERS.has(k.toLowerCase())) {
              resHeaders[k] = v;
            }
          }
          clientRes.writeHead(upstreamRes.statusCode ?? 200, resHeaders);

          if (isSse) {
            const sseParser = new SseEventParser();
            upstreamRes.on('data', (chunk: Buffer) => {
              try {
                const events = sseParser.push(chunk);
                for (const evt of events) {
                  if (evt.message) {
                    this.engine.recordServerMessage(connId, evt.message, evt.byteLength);
                  }
                }
              } catch {
                // Never break SSE forwarding
              }
              if (!clientRes.destroyed) {
                const ok = clientRes.write(chunk);
                if (!ok) {
                  upstreamRes.pause();
                  clientRes.once('drain', () => upstreamRes.resume());
                }
              }
            });

            upstreamRes.on('end', () => {
              try {
                for (const evt of sseParser.flush()) {
                  if (evt.message) {
                    this.engine.recordServerMessage(connId, evt.message, evt.byteLength);
                  }
                }
              } catch {
                // ignore
              }
              this.engine.unregisterConnection(connId);
              if (!clientRes.destroyed) clientRes.end();
            });
          } else {
            const resChunks: Buffer[] = [];
            upstreamRes.on('data', (chunk: Buffer) => {
              resChunks.push(chunk);
              if (!clientRes.destroyed) {
                const ok = clientRes.write(chunk);
                if (!ok) {
                  upstreamRes.pause();
                  clientRes.once('drain', () => upstreamRes.resume());
                }
              }
            });
            upstreamRes.on('end', () => {
              const fullRes = Buffer.concat(resChunks);
              if (fullRes.length > 0) {
                try {
                  const parsed = JSON.parse(fullRes.toString('utf8')) as unknown;
                  if (Array.isArray(parsed)) {
                    for (const item of parsed) {
                      if (item && typeof item === 'object') {
                        this.engine.recordServerMessage(
                          connId,
                          item as JsonRpcMessage,
                          Buffer.byteLength(JSON.stringify(item), 'utf8'),
                        );
                      }
                    }
                  } else if (parsed && typeof parsed === 'object') {
                    this.engine.recordServerMessage(connId, parsed as JsonRpcMessage, fullRes.length);
                  }
                } catch {
                  // Non-JSON response
                }
              }
              this.engine.unregisterConnection(connId);
              if (!clientRes.destroyed) clientRes.end();
            });
          }

          upstreamRes.on('error', (err) => {
            this.engine.recordTransportDiagnostic(connId, `Upstream response error: ${err.message}`, true);
            this.engine.unregisterConnection(connId);
            if (!clientRes.destroyed) clientRes.end();
          });
        },
      );

      upstreamReq.on('error', (err) => {
        this.engine.recordTransportDiagnostic(connId, `Upstream request error: ${err.message}`, true);
        this.engine.unregisterConnection(connId);
        if (!clientRes.headersSent) {
          clientRes.writeHead(502, { 'Content-Type': 'application/json' });
        }
        if (!clientRes.destroyed) {
          clientRes.end(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32000, message: `CODEWRKS Trace upstream error: ${err.message}` },
              id: null,
            }),
          );
        }
      });

      clientReq.on('close', () => {
        if (!clientReq.complete) {
          upstreamReq.destroy();
        }
      });

      if (bodyBuf.length > 0) {
        upstreamReq.write(bodyBuf);
      }
      upstreamReq.end();
    });
  }
}
