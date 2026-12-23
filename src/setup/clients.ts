import os from 'node:os';
import path from 'node:path';
import { redactString } from '../security/redactor.js';

export type ConfigFormat = 'mcpServers' | 'opencode';

export interface ClientDef {
  id: string;
  name: string;
  format: ConfigFormat;
  candidatePaths: () => string[];
}

const home = () => os.homedir();
const appData = () => process.env.APPDATA ?? path.join(home(), 'AppData', 'Roaming');

function vsCodeGlobalStorage(): string[] {
  const rel = path.join('globalStorage', 'saoudrizwan.claude-dev', 'settings', 'cline_mcp_settings.json');
  if (process.platform === 'darwin') return [path.join(home(), 'Library', 'Application Support', 'Code', 'User', rel)];
  if (process.platform === 'win32') return [path.join(appData(), 'Code', 'User', rel)];
  return [path.join(home(), '.config', 'Code', 'User', rel)];
}

/** Locations come from each client's documentation / observed layout; see docs/CLIENT_CONFIGS.md for evidence level. */
export const CLIENTS: ClientDef[] = [
  {
    id: 'antigravity',
    name: 'Antigravity',
    format: 'mcpServers',
    // Both locations exist on current installs; `config/` is the one holding the user's active servers.
    candidatePaths: () => [
      path.join(home(), '.gemini', 'config', 'mcp_config.json'),
      path.join(home(), '.gemini', 'antigravity', 'mcp_config.json'),
    ],
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    format: 'opencode',
    candidatePaths: () => [path.join(home(), '.config', 'opencode', 'opencode.json')],
  },
  {
    id: 'lmstudio',
    name: 'LM Studio',
    format: 'mcpServers',
    candidatePaths: () => [path.join(home(), '.lmstudio', 'mcp.json')],
  },
  {
    id: 'claude-desktop',
    name: 'Claude Desktop',
    format: 'mcpServers',
    candidatePaths: () =>
      process.platform === 'darwin'
        ? [path.join(home(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')]
        : process.platform === 'win32'
          ? [path.join(appData(), 'Claude', 'claude_desktop_config.json')]
          : [],
  },
  {
    id: 'cursor',
    name: 'Cursor',
    format: 'mcpServers',
    candidatePaths: () => [path.join(home(), '.cursor', 'mcp.json')],
  },
  {
    id: 'cline',
    name: 'Cline',
    format: 'mcpServers',
    candidatePaths: () => [
      path.join(home(), '.cline', 'data', 'settings', 'cline_mcp_settings.json'),
      ...vsCodeGlobalStorage(),
    ],
  },
];

export type ServerKind = 'stdio' | 'remote' | 'unknown';

export interface ServerInfo {
  name: string;
  kind: ServerKind;
  wrapped: boolean;
  /** Display-safe command line (secrets masked, env values never shown) */
  display: string;
  envKeys: string[];
}

type Json = Record<string, unknown>;

const SECRET_FLAG = /(token|key|secret|password|passwd|authorization|credential)/i;

/** Masks secrets inside a command-line argument list for display only. */
export function maskArgs(argv: string[]): string[] {
  const out: string[] = [];
  let maskNext = false;
  for (const a of argv) {
    if (maskNext) {
      out.push('[REDACTED]');
      maskNext = false;
      continue;
    }
    if (a.startsWith('-') && SECRET_FLAG.test(a)) {
      if (a.includes('=')) {
        out.push(`${a.slice(0, a.indexOf('=') + 1)}[REDACTED]`);
      } else {
        out.push(a);
        maskNext = true;
      }
      continue;
    }
    out.push(redactString(a).value.replace(/([A-Za-z0-9_-]*(?:token|key|secret|password)[A-Za-z0-9_-]*=)[^\s]+/gi, '$1[REDACTED]'));
  }
  return out;
}

const TRACE_TOKEN = /(^|[\\/])(cli\.js|codewrks-trace|cw-trace)$|^@codewrks\/trace(@.*)?$/;

export function isTraceWrapped(argv: string[]): boolean {
  const dd = argv.indexOf('--');
  if (dd === -1) return false;
  const head = argv.slice(0, dd);
  return head.includes('stdio') && head.some((t) => TRACE_TOKEN.test(t));
}

function serversContainer(config: Json, format: ConfigFormat): Json | null {
  const key = format === 'opencode' ? 'mcp' : 'mcpServers';
  const c = config[key];
  return c && typeof c === 'object' && !Array.isArray(c) ? (c as Json) : null;
}

function argvOf(entry: Json, format: ConfigFormat): string[] | null {
  if (format === 'opencode') {
    if (entry.type === 'local' && Array.isArray(entry.command) && entry.command.every((x) => typeof x === 'string')) {
      return entry.command as string[];
    }
    return null;
  }
  if (typeof entry.command === 'string') {
    const args = Array.isArray(entry.args) ? (entry.args.filter((x) => typeof x === 'string') as string[]) : [];
    return [entry.command, ...args];
  }
  return null;
}

export function listServers(config: Json, format: ConfigFormat): ServerInfo[] {
  const c = serversContainer(config, format);
  if (!c) return [];
  const out: ServerInfo[] = [];
  for (const [name, raw] of Object.entries(c)) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Json;
    const argv = argvOf(entry, format);
    const envObj = (format === 'opencode' ? entry.environment : entry.env) as Json | undefined;
    const envKeys = envObj && typeof envObj === 'object' ? Object.keys(envObj) : [];
    if (argv) {
      out.push({ name, kind: 'stdio', wrapped: isTraceWrapped(argv), display: maskArgs(argv).join(' '), envKeys });
    } else {
      const remote = format === 'opencode' ? entry.type === 'remote' : 'url' in entry || 'serverUrl' in entry;
      out.push({ name, kind: remote ? 'remote' : 'unknown', wrapped: false, display: remote ? '(remote server)' : '(unrecognised entry)', envKeys });
    }
  }
  return out;
}

export interface Launcher {
  command: string;
  args: string[];
}

export function wrapEntry(entry: Json, format: ConfigFormat, launcher: Launcher, openDashboard: boolean, name: string): Json {
  const argv = argvOf(entry, format);
  if (!argv) throw new Error('Only local stdio servers can be wrapped');
  const traceArgs = ['stdio', '--name', name, ...(openDashboard ? ['--open'] : []), '--', ...argv];
  if (format === 'opencode') {
    return { ...entry, command: [launcher.command, ...launcher.args, ...traceArgs] };
  }
  return { ...entry, command: launcher.command, args: [...launcher.args, ...traceArgs] };
}

export function getEntry(config: Json, format: ConfigFormat, name: string): Json | undefined {
  const c = serversContainer(config, format);
  const e = c?.[name];
  return e && typeof e === 'object' ? (e as Json) : undefined;
}

export function setEntry(config: Json, format: ConfigFormat, name: string, entry: Json): void {
  const c = serversContainer(config, format);
  if (!c) throw new Error('Server container missing');
  c[name] = entry;
}
