import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';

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
      return undefined;
    }
  }
  return undefined;
}

export function isAllowedLoopbackOrigin(origin: string | undefined, expectedPort?: number): boolean {
  if (!origin) return true; // Non-browser / curl / same-origin requests without Origin header
  try {
    const parsed = new URL(origin);
    const isLoopbackHost =
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '[::1]' ||
      parsed.hostname === '::1';
    if (!isLoopbackHost) return false;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (expectedPort !== undefined && parsed.port && Number(parsed.port) !== expectedPort) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
