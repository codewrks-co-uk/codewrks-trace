import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';

/**
 * Browsers scope cookies by host, NOT port, so every loopback service shares the cookie jar.
 * The cookie therefore (a) carries an opaque, revocable, server-side session id (never the master
 * token), and (b) is named per port so concurrent Trace sessions never read each other's cookie.
 */
export function sessionCookieName(port: number): string {
  return `cw_trace_sid_${port}`;
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function verifySessionToken(provided: string | undefined | null, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function parseCookieValue(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function extractBearerOrQueryToken(req: IncomingMessage): string | undefined {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  if (req.url) {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const token = url.searchParams.get('token');
      if (token) return token;
    } catch {
      // ignore malformed URL
    }
  }
  return undefined;
}

export function extractSessionCookie(req: IncomingMessage, port: number): string | undefined {
  return parseCookieValue(req.headers.cookie, sessionCookieName(port));
}

/** DNS-rebinding defence: Host must be a loopback name with the exact bound port. */
export function isAllowedHost(host: string | undefined, port: number): boolean {
  if (!host) return false;
  const m = /^(127\.0\.0\.1|localhost|\[::1\]):(\d+)$/i.exec(host.trim());
  return Boolean(m && Number(m[2]) === port);
}

export function isAllowedLoopbackOrigin(origin: string | undefined, expectedPort?: number): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const isLoopbackHost =
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '[::1]' ||
      parsed.hostname === '::1';
    if (!isLoopbackHost) return false;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (expectedPort !== undefined) {
      const effective = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
      if (effective !== expectedPort) return false;
    }
    return true;
  } catch {
    return false;
  }
}
