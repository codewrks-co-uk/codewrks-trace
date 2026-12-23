import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/**
 * Local session registry. Each live Trace process publishes a small JSON record (no secrets, no token)
 * and a same-user control endpoint (Unix socket, mode 0600; named pipe on Windows).
 * The control endpoint can mint a single-use dashboard launch URL, so tools such as `codewrks-trace open`
 * and the macOS app never need the dashboard token. Registry failures never affect MCP traffic.
 */

export function traceHome(): string {
  return process.env.CODEWRKS_TRACE_HOME ?? path.join(os.homedir(), '.codewrks-trace');
}

export function runDir(): string {
  return path.join(traceHome(), 'run');
}

export interface SessionRecord {
  pid: number;
  port: number;
  mode: 'stdio' | 'http' | 'demo';
  label: string;
  startedAt: string;
  version: string;
  socket: string;
}

export interface SessionStatus {
  totalRequests: number;
  totalResponses: number;
  totalErrors: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  estimatedTotalTokens: number;
  serverName: string | null;
  capturePayloads: boolean;
}

function socketPathFor(pid: number): string {
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\codewrks-trace-${pid}`
    : path.join(runDir(), `${pid}.sock`);
}

function ensurePrivateDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // best effort (Windows)
  }
}

export interface RegisterOptions {
  port: number;
  mode: SessionRecord['mode'];
  label: string;
  version: string;
  issueLaunchUrl: () => string;
  status: () => SessionStatus;
}

/** Publishes this process in the registry. Never throws. Returns a disposer. */
export async function registerSession(opts: RegisterOptions): Promise<{ close: () => void }> {
  const pid = process.pid;
  const jsonPath = path.join(runDir(), `${pid}.json`);
  const sock = socketPathFor(pid);
  let server: net.Server | null = null;
  const cleanup = () => {
    try {
      server?.close();
    } catch {
      // ignore
    }
    for (const f of [jsonPath, process.platform === 'win32' ? '' : sock]) {
      if (!f) continue;
      try {
        fs.unlinkSync(f);
      } catch {
        // ignore
      }
    }
  };
  try {
    ensurePrivateDir(traceHome());
    ensurePrivateDir(runDir());
    try {
      fs.unlinkSync(sock);
    } catch {
      // not present
    }
    server = net.createServer((conn) => {
      conn.setTimeout(2000, () => conn.destroy());
      let buf = '';
      conn.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        if (buf.length > 256) {
          conn.destroy();
          return;
        }
        const nl = buf.indexOf('\n');
        if (nl === -1) return;
        const cmd = buf.slice(0, nl).trim();
        try {
          if (cmd === 'OPEN') conn.end(`LAUNCH_URL ${opts.issueLaunchUrl()}\n`);
          else if (cmd === 'STATUS') conn.end(`STATUS ${JSON.stringify(opts.status())}\n`);
          else conn.end('ERR unknown command\n');
        } catch {
          conn.destroy();
        }
      });
      conn.on('error', () => conn.destroy());
    });
    server.on('error', () => {
      /* registry is best-effort */
    });
    await new Promise<void>((resolve, reject) => {
      server!.once('error', reject);
      server!.listen(sock, () => resolve());
    });
    if (process.platform !== 'win32') fs.chmodSync(sock, 0o600);
    const record: SessionRecord = {
      pid,
      port: opts.port,
      mode: opts.mode,
      label: opts.label,
      startedAt: new Date().toISOString(),
      version: opts.version,
      socket: sock,
    };
    fs.writeFileSync(jsonPath, JSON.stringify(record), { mode: 0o600 });
    process.once('exit', cleanup);
  } catch {
    cleanup();
  }
  return { close: cleanup };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Lists live sessions, removing records of dead processes. */
export function listSessions(): SessionRecord[] {
  const dir = runDir();
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const out: SessionRecord[] = [];
  for (const n of names) {
    const file = path.join(dir, n);
    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8')) as SessionRecord;
      if (typeof rec.pid !== 'number' || !isAlive(rec.pid)) {
        fs.unlinkSync(file);
        try {
          fs.unlinkSync(path.join(dir, `${rec.pid}.sock`));
        } catch {
          // ignore
        }
        continue;
      }
      out.push(rec);
    } catch {
      // unreadable record: ignore
    }
  }
  return out.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

function ask(rec: SessionRecord, command: 'OPEN' | 'STATUS'): Promise<string> {
  return new Promise((resolve, reject) => {
    const conn = net.createConnection(rec.socket);
    let data = '';
    const timer = setTimeout(() => {
      conn.destroy();
      reject(new Error('control socket timeout'));
    }, 2500);
    conn.on('connect', () => conn.write(`${command}\n`));
    conn.on('data', (c) => (data += c.toString('utf8')));
    conn.on('end', () => {
      clearTimeout(timer);
      resolve(data.trim());
    });
    conn.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

export async function querySessionStatus(rec: SessionRecord): Promise<SessionStatus | null> {
  try {
    const line = await ask(rec, 'STATUS');
    if (!line.startsWith('STATUS ')) return null;
    return JSON.parse(line.slice(7)) as SessionStatus;
  } catch {
    return null;
  }
}

export async function requestLaunchUrl(rec: SessionRecord): Promise<string | null> {
  try {
    const line = await ask(rec, 'OPEN');
    return line.startsWith('LAUNCH_URL ') ? line.slice('LAUNCH_URL '.length) : null;
  } catch {
    return null;
  }
}

/** Opens a URL in the default browser without ever touching stdout/stderr of the caller. */
export function openInBrowser(url: string): void {
  const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    spawn(opener, args, { stdio: 'ignore', detached: true })
      .on('error', () => {})
      .unref();
  } catch {
    // ignore: nothing else to do
  }
}
