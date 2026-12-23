import crypto from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ObservabilityEngine } from '../observability/store.js';
import {
  extractBearerOrQueryToken,
  extractSessionCookie,
  isAllowedHost,
  sessionCookieName,
  generateSessionToken,
  isAllowedLoopbackOrigin,
  verifySessionToken,
} from '../security/auth.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export interface DashboardServerOptions {
  engine: ObservabilityEngine;
  port?: number;
  uiDir?: string;
  token?: string;
  onShutdownRequest?: () => void;
  /** 'demo' = synthetic data; 'live' = real wrapped MCP traffic */
  sessionMode?: 'live' | 'demo';
}

export class DashboardServer {
  private readonly engine: ObservabilityEngine;
  private requestedPort: number;
  private readonly uiDir: string;
  private readonly onShutdownRequest: (() => void) | undefined;
  private readonly sessionMode: 'live' | 'demo';
  readonly token: string;
  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private boundPort = 0;
  private clients = new Set<WebSocket>();
  /** Ephemeral single-use launch codes -> expiry epoch ms (prevents tokens in logs, terminal, or URL bar) */
  private launchCodes = new Map<string, number>();
  /** Opaque browser session ids -> expiry epoch ms (revocable; never equal to the master token) */
  private browserSessions = new Map<string, number>();
  private static readonly SESSION_TTL_MS = 12 * 60 * 60 * 1000;

  private hasValidBrowserSession(req: IncomingMessage): boolean {
    const sid = extractSessionCookie(req, this.boundPort);
    if (!sid) return false;
    const exp = this.browserSessions.get(sid);
    if (!exp) return false;
    if (exp < Date.now()) {
      this.browserSessions.delete(sid);
      return false;
    }
    return true;
  }

  /** Revokes every cookie session and outstanding launch code. */
  revokeAllSessions(): void {
    this.browserSessions.clear();
    this.launchCodes.clear();
  }

  constructor(options: DashboardServerOptions) {
    this.engine = options.engine;
    this.requestedPort = options.port ?? 4319;
    this.token = options.token ?? generateSessionToken();
    this.uiDir = options.uiDir ?? path.resolve(import.meta.dirname, '..', 'ui');
    this.onShutdownRequest = options.onShutdownRequest;
    this.sessionMode = options.sessionMode ?? 'live';
  }

  setPort(port: number): void {
    this.requestedPort = port;
  }

  getPort(): number {
    return this.boundPort;
  }

  /**
   * Issues a short-lived (30s), single-use launch URL that exchanges for an
   * HttpOnly; SameSite=Strict loopback cookie and redirects to `/`.
   */
  issueLaunchUrl(ttlMs = 30000): string {
    const now = Date.now();
    for (const [k, exp] of this.launchCodes.entries()) {
      if (exp <= now) this.launchCodes.delete(k);
    }
    const code = crypto.randomBytes(24).toString('hex');
    this.launchCodes.set(code, now + ttlMs);
    return `http://127.0.0.1:${this.boundPort}/auth/launch/${code}`;
  }

  async start(): Promise<{ host: string; port: number; url: string; token: string }> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this.handleHttp(req, res);
      });
      this.server = server;

      const wss = new WebSocketServer({
        noServer: true,
        maxPayload: 1024 * 1024,
      });
      this.wss = wss;

      server.on('upgrade', (req, socket, head) => {
        const origin = req.headers.origin;
        if (!isAllowedHost(req.headers.host, this.boundPort) || !isAllowedLoopbackOrigin(origin, this.boundPort)) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }
        const provided = extractBearerOrQueryToken(req);
        const tokenOk = verifySessionToken(provided, this.token);
        // Cookie sessions require an explicit matching Origin (cross-site WebSocket hijacking defence)
        const cookieOk = !tokenOk && Boolean(origin) && this.hasValidBrowserSession(req);
        if (!tokenOk && !cookieOk) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }
        const reqPath = (req.url ?? '/').split('?')[0];
        if (reqPath !== '/ws') {
          socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
          this.clients.add(ws);
          ws.on('close', () => this.clients.delete(ws));
          ws.on('error', () => this.clients.delete(ws));
          try {
            ws.send(JSON.stringify({ type: 'snapshot', data: this.getSnapshotWithCapabilities() }));
          } catch {
            // ignore
          }
        });
      });

      this.engine.on('event', (event) => {
        this.broadcast({ type: 'event', data: event });
      });
      this.engine.on('update', () => {
        const snap = this.engine.getSnapshot();
        this.broadcast({
          type: 'summary',
          data: {
            summary: snap.summary,
            tools: snap.tools,
            repeatedGroups: snap.repeatedGroups,
            opportunities: snap.opportunities,
          },
        });
      });
      this.engine.on('clear', () => {
        this.broadcast({ type: 'snapshot', data: this.getSnapshotWithCapabilities() });
      });

      server.on('error', (err) => reject(err));
      server.listen(this.requestedPort, '127.0.0.1', () => {
        const addr = server.address();
        this.boundPort = typeof addr === 'object' && addr ? addr.port : this.requestedPort;
        resolve({
          host: '127.0.0.1',
          port: this.boundPort,
          url: `http://127.0.0.1:${this.boundPort}/?token=${this.token}`,
          token: this.token,
        });
      });
    });
  }

  private getSnapshotWithCapabilities() {
    return {
      ...this.engine.getSnapshot(),
      canShutdown: Boolean(this.onShutdownRequest),
      sessionMode: this.sessionMode,
    };
  }

  async stop(): Promise<void> {
    this.revokeAllSessions();
    for (const ws of this.clients) {
      try {
        ws.close(1000, 'Server shutting down');
      } catch {
        // ignore
      }
    }
    this.clients.clear();
    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }
    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }

  private broadcast(payload: unknown): void {
    if (this.clients.size === 0) return;
    const text = JSON.stringify(payload);
    for (const ws of this.clients) {
      if (ws.readyState === ws.OPEN) {
        try {
          ws.send(text);
        } catch {
          // ignore
        }
      }
    }
  }

  private setSecurityHeaders(res: ServerResponse): void {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; img-src 'self' data:;",
    );
  }

  private handleHttp(req: IncomingMessage, res: ServerResponse): void {
    this.setSecurityHeaders(res);

    const origin = req.headers.origin;
    if (!isAllowedHost(req.headers.host, this.boundPort)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden host' }));
      return;
    }
    if (!isAllowedLoopbackOrigin(origin, this.boundPort)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden origin' }));
      return;
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    // Unauthenticated minimal liveness probe (exposes zero session data or tokens)
    if (req.method === 'GET' && pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ product: 'codewrks-trace', status: 'ok' }));
      return;
    }

    // Single-use launch handoff -> sets HttpOnly SameSite=Strict cookie & redirects to /
    if (req.method === 'GET' && pathname.startsWith('/auth/launch/')) {
      const code = pathname.slice('/auth/launch/'.length).trim();
      const expiry = this.launchCodes.get(code);
      this.launchCodes.delete(code);
      if (!code || !expiry || expiry < Date.now()) {
        res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Launch link expired or already used. Re-open from CODEWRKS Trace.app.');
        return;
      }
      const sid = crypto.randomBytes(32).toString('hex');
      this.browserSessions.set(sid, Date.now() + DashboardServer.SESSION_TTL_MS);
      res.writeHead(302, {
        'Set-Cookie': `${sessionCookieName(this.boundPort)}=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${DashboardServer.SESSION_TTL_MS / 1000}`,
        Location: '/',
      });
      res.end();
      return;
    }

    if (pathname.startsWith('/api/')) {
      const provided = extractBearerOrQueryToken(req);
      if (!verifySessionToken(provided, this.token) && !this.hasValidBrowserSession(req)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized: invalid or missing session token' }));
        return;
      }
      // Enforce custom header on cookie-authenticated POST mutations (defense-in-depth against local form CSRF)
      if (req.method === 'POST' && !req.headers.authorization) {
        const xrw = req.headers['x-requested-with'];
        if (xrw !== 'codewrks-trace') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing X-Requested-With header' }));
          return;
        }
      }
      this.handleApi(req, res, pathname);
      return;
    }

    this.serveStatic(res, pathname);
  }

  private handleApi(req: IncomingMessage, res: ServerResponse, pathname: string): void {
    if (req.method === 'GET' && pathname === '/api/snapshot') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(this.getSnapshotWithCapabilities()));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/export.jsonl') {
      const jsonl = this.engine.exportJsonl();
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Content-Disposition': `attachment; filename="codewrks-trace-${this.engine.sessionId}.jsonl"`,
      });
      res.end(jsonl);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/clear') {
      this.engine.clear();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method === 'POST' && pathname === '/api/logout') {
      this.revokeAllSessions();
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': `${sessionCookieName(this.boundPort)}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`,
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method === 'POST' && pathname === '/api/shutdown') {
      if (!this.onShutdownRequest) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Shutdown endpoint not enabled for this mode' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, shuttingDown: true }));
      setImmediate(() => this.onShutdownRequest?.());
      return;
    }

    if (req.method === 'POST' && pathname === '/api/settings') {
      const chunks: Buffer[] = [];
      let total = 0;
      req.on('data', (c: Buffer) => {
        total += c.length;
        if (total <= 16384) chunks.push(c);
      });
      req.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
          const patch: Parameters<ObservabilityEngine['updateConfig']>[0] = {};
          if (typeof body.capturePayloads === 'boolean') patch.capturePayloads = body.capturePayloads;
          if (typeof body.redactSecrets === 'boolean') patch.redactSecrets = body.redactSecrets;
          if (typeof body.contextWindowTokens === 'number' && Number.isFinite(body.contextWindowTokens)) {
            patch.contextWindowTokens = body.contextWindowTokens;
          }
          if (typeof body.oversizedResponseBytes === 'number' && Number.isFinite(body.oversizedResponseBytes)) {
            patch.oversizedResponseBytes = body.oversizedResponseBytes;
          }
          if (typeof body.slowToolMs === 'number' && Number.isFinite(body.slowToolMs)) {
            patch.slowToolMs = body.slowToolMs;
          }
          const updated = this.engine.updateConfig(patch);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ config: updated, snapshot: this.getSnapshotWithCapabilities() }));
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid settings payload' }));
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }

  private serveStatic(res: ServerResponse, pathname: string): void {
    const safePath = pathname === '/' ? '/index.html' : pathname;
    const resolved = path.resolve(this.uiDir, `.${safePath}`);
    if (!resolved.startsWith(this.uiDir)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    let targetFile = resolved;
    if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
      targetFile = path.join(this.uiDir, 'index.html');
    }

    if (!fs.existsSync(targetFile)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><html><body style="background:#0c0d0f;color:#e4e4e7;font-family:sans-serif;padding:24px;"><h2>CODEWRKS Trace</h2><p>UI bundle not found. Run <code>npm run build:ui</code>.</p></body></html>',
      );
      return;
    }

    const ext = path.extname(targetFile).toLowerCase();
    const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime });
    fs.createReadStream(targetFile).pipe(res);
  }
}
