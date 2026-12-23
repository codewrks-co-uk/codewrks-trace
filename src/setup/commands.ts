import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { listSessions, openInBrowser, querySessionStatus, requestLaunchUrl, traceHome } from '../registry.js';
import {
  CLIENTS,
  type ClientDef,
  type ConfigFormat,
  type Launcher,
  type ServerInfo,
  getEntry,
  listServers,
  maskArgs,
  setEntry,
  wrapEntry,
} from './clients.js';

type Json = Record<string, unknown>;

export interface DetectedClient {
  id: string;
  name: string;
  format: ConfigFormat;
  file: string;
  servers: ServerInfo[];
  error?: string;
}

export interface ChangeRecord {
  id: string;
  createdAt: string;
  client: string;
  clientName: string;
  file: string;
  server: string;
  format: ConfigFormat;
  openDashboard: boolean;
  originalEntry: Json;
  /** Exact entry Trace wrote; undo refuses to overwrite it if the user changed it afterwards */
  wrappedEntry?: Json;
  sha256Before: string;
  sha256After: string;
  restoredAt?: string;
  restoreMode?: 'exact' | 'entry';
}

const sha256 = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
const backupsRoot = () => path.join(traceHome(), 'backups');

/** Prefer a version-independent node path (e.g. /opt/homebrew/bin/node) over a versioned Cellar path that breaks on upgrade. */
export function stableNodePath(): string {
  try {
    const real = fs.realpathSync(process.execPath);
    for (const candidate of ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']) {
      if (fs.existsSync(candidate) && fs.realpathSync(candidate) === real) return candidate;
    }
  } catch {
    // fall through
  }
  return process.execPath;
}

export function defaultLauncher(useNpx: boolean): Launcher {
  if (useNpx) return { command: 'npx', args: ['-y', '@codewrks/trace'] };
  const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli.js');
  return { command: stableNodePath(), args: [cli] };
}

export function detectClients(): DetectedClient[] {
  const found: DetectedClient[] = [];
  for (const def of CLIENTS) {
    for (const file of def.candidatePaths()) {
      if (!fs.existsSync(file)) continue;
      try {
        const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) as Json;
        found.push({ id: def.id, name: def.name, format: def.format, file, servers: listServers(cfg, def.format) });
      } catch (e) {
        found.push({
          id: def.id,
          name: def.name,
          format: def.format,
          file,
          servers: [],
          error: `Not valid JSON (comments are not supported): ${(e as Error).message}`,
        });
      }
    }
  }
  return found;
}

function detectIndent(raw: string): string | number {
  const m = /^([ \t]+)"/m.exec(raw);
  return m?.[1] ?? 2;
}

function writeAtomic(file: string, data: string | Buffer): void {
  const tmp = `${file}.cwtrace-${process.pid}.tmp`;
  let mode = 0o600;
  try {
    mode = fs.statSync(file).mode & 0o777;
  } catch {
    // new file
  }
  fs.writeFileSync(tmp, data, { mode });
  fs.renameSync(tmp, file);
}

export interface Plan {
  file: string;
  server: string;
  format: ConfigFormat;
  before: string;
  after: string;
  envKeys: string[];
  newConfigText: string;
  originalEntry: Json;
  wrappedEntry: Json;
  rawBefore: Buffer;
}

export function planWrap(file: string, format: ConfigFormat, server: string, launcher: Launcher, open: boolean): Plan {
  const rawBefore = fs.readFileSync(file);
  const text = rawBefore.toString('utf8');
  let cfg: Json;
  try {
    cfg = JSON.parse(text) as Json;
  } catch (e) {
    throw new Error(`Config is not valid JSON (comments are not supported): ${(e as Error).message}`);
  }
  const info = listServers(cfg, format).find((s) => s.name === server);
  if (!info) throw new Error(`Server "${server}" not found in ${file}`);
  if (info.kind !== 'stdio') throw new Error(`Server "${server}" is a ${info.kind} server; only local stdio servers can be wrapped`);
  if (info.wrapped) throw new Error(`Server "${server}" is already wrapped by Trace`);
  const entry = getEntry(cfg, format, server)!;
  const wrapped = wrapEntry(entry, format, launcher, open, server);
  const clone = JSON.parse(text) as Json;
  setEntry(clone, format, server, wrapped);
  const newText = JSON.stringify(clone, null, detectIndent(text)) + (text.endsWith('\n') ? '\n' : '');
  const afterInfo = listServers(clone, format).find((s) => s.name === server)!;
  return {
    file,
    server,
    format,
    before: info.display,
    after: afterInfo.display,
    envKeys: info.envKeys,
    newConfigText: newText,
    originalEntry: JSON.parse(JSON.stringify(entry)) as Json,
    wrappedEntry: JSON.parse(JSON.stringify(wrapped)) as Json,
    rawBefore,
  };
}

export function renderPreview(p: Plan, open: boolean): string {
  return [
    `  File:    ${p.file}`,
    `  Server:  ${p.server}`,
    `  Before:  ${p.before}`,
    `  After:   ${p.after}`,
    `  Kept:    all other fields unchanged${p.envKeys.length ? `; ${p.envKeys.length} env variable(s) preserved (names: ${p.envKeys.join(', ')}; values never shown)` : ''}`,
    `  Capture: payload capture OFF (metadata-only, redaction on)`,
    `  Browser: ${open ? 'dashboard opens automatically when the server starts' : 'not opened automatically (use `codewrks-trace open`)'}`,
    `  Backup:  ${backupsRoot()}/<id>/ (exact copy, owner-only permissions)`,
  ].join('\n');
}

export function applyPlan(p: Plan, def: { id: string; name: string }, open: boolean): ChangeRecord {
  const id = `${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}`;
  const dir = path.join(backupsRoot(), id);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  fs.writeFileSync(path.join(dir, 'config.bak'), p.rawBefore, { mode: 0o600 });
  const rec: ChangeRecord = {
    id,
    createdAt: new Date().toISOString(),
    client: def.id,
    clientName: def.name,
    file: p.file,
    server: p.server,
    format: p.format,
    openDashboard: open,
    originalEntry: p.originalEntry,
    wrappedEntry: p.wrappedEntry,
    sha256Before: sha256(p.rawBefore),
    sha256After: sha256(p.newConfigText),
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(rec, null, 2), { mode: 0o600 });
  writeAtomic(p.file, p.newConfigText);
  JSON.parse(fs.readFileSync(p.file, 'utf8')); // verify result still parses
  return rec;
}

export function listChanges(): ChangeRecord[] {
  let ids: string[];
  try {
    ids = fs.readdirSync(backupsRoot());
  } catch {
    return [];
  }
  const out: ChangeRecord[] = [];
  for (const id of ids) {
    try {
      out.push(JSON.parse(fs.readFileSync(path.join(backupsRoot(), id, 'manifest.json'), 'utf8')) as ChangeRecord);
    } catch {
      // ignore broken dir
    }
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function saveManifest(rec: ChangeRecord): void {
  fs.writeFileSync(path.join(backupsRoot(), rec.id, 'manifest.json'), JSON.stringify(rec, null, 2), { mode: 0o600 });
}

/**
 * Restores the pre-Trace configuration without ever silently discarding later user edits:
 *  - file untouched since Trace changed it  -> byte-identical restore from the backup
 *  - file edited elsewhere                  -> only the wrapped entry is restored, other edits kept
 *  - the wrapped entry itself was edited    -> refuses (unless force); the current file is always snapshotted first
 */
export function undoChange(rec: ChangeRecord, opts: { force?: boolean } = {}): { mode: 'exact' | 'entry' } {
  if (rec.restoredAt) throw new Error(`Change ${rec.id} was already restored`);
  const current = fs.readFileSync(rec.file);
  const dir = path.join(backupsRoot(), rec.id);
  let mode: 'exact' | 'entry';
  if (sha256(current) === rec.sha256After) {
    fs.writeFileSync(path.join(dir, `before-undo-${Date.now()}.bak`), current, { mode: 0o600 });
    writeAtomic(rec.file, fs.readFileSync(path.join(dir, 'config.bak')));
    mode = 'exact';
  } else {
    const text = current.toString('utf8');
    const cfg = JSON.parse(text) as Json;
    const now = getEntry(cfg, rec.format, rec.server);
    if (!now) throw new Error(`Server "${rec.server}" no longer exists in ${rec.file}; nothing restored`);
    if (!opts.force && (!rec.wrappedEntry || !isDeepStrictEqual(now, rec.wrappedEntry))) {
      throw new Error(
        `"${rec.server}" was edited after Trace connected it, so it was NOT restored and your edit is preserved. ` +
          'Re-run with --force to replace it with the original entry (a copy of the current file is saved first).',
      );
    }
    fs.writeFileSync(path.join(dir, `before-undo-${Date.now()}.bak`), current, { mode: 0o600 });
    setEntry(cfg, rec.format, rec.server, rec.originalEntry);
    writeAtomic(rec.file, JSON.stringify(cfg, null, detectIndent(text)) + (text.endsWith('\n') ? '\n' : ''));
    mode = 'entry';
  }
  rec.restoredAt = new Date().toISOString();
  rec.restoreMode = mode;
  saveManifest(rec);
  return { mode };
}

// ---------------------------------------------------------------- CLI plumbing

interface Flags {
  _: string[];
  [k: string]: string | boolean | string[];
}

function parseFlags(argv: string[]): Flags {
  const f: Flags = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--') && ['client', 'config', 'server', 'id', 'pid'].includes(key)) {
        f[key] = next;
        i++;
      } else f[key] = true;
    } else f._.push(a);
  }
  return f;
}

const out = (s: string) => process.stdout.write(`${s}\n`);

function usage(): void {
  out(
    [
      'CODEWRKS Trace — setup commands',
      '',
      '  codewrks-trace setup                      Interactive: choose a client and MCP server to wrap',
      '  codewrks-trace setup --list [--json]      Show detected clients and servers (no changes)',
      '  codewrks-trace setup --client <id> --server <name> [--config <file>] [--open] [--use-npx] [--dry-run] [--yes]',
      '  codewrks-trace undo [--id <id>] [--list] [--force] [--json]   Restore the original configuration (latest by default)',
      '  codewrks-trace status [--json]            Live sessions with request count, latency and token estimate',
      '  codewrks-trace open [--pid <n>]           Open the authenticated dashboard of a live session',
      '',
      `  Clients: ${CLIENTS.map((c) => c.id).join(', ')}`,
      '  Nothing is changed without a preview and confirmation; every change is backed up and reversible.',
    ].join('\n'),
  );
}

async function setupCommand(argv: string[]): Promise<number> {
  const f = parseFlags(argv);
  const json = f.json === true;
  const detected = detectClients();

  if (f.list) {
    if (json) out(JSON.stringify({ clients: detected }));
    else if (detected.length === 0) out('No supported MCP client configuration files found.');
    else
      for (const d of detected) {
        out(`${d.name}  (${d.file})${d.error ? `\n  ! ${d.error}` : ''}`);
        for (const s of d.servers) out(`  - ${s.name} [${s.kind}${s.wrapped ? ', traced' : ''}]`);
      }
    return 0;
  }

  let clientId = typeof f.client === 'string' ? f.client : undefined;
  let file = typeof f.config === 'string' ? path.resolve(f.config) : undefined;
  let server = typeof f.server === 'string' ? f.server : undefined;
  let open = f.open === true;
  const yes = f.yes === true;
  const interactive = !(clientId && server) && process.stdin.isTTY;
  const rl = interactive ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;

  try {
    if (!clientId || !server) {
      if (!rl) {
        process.stderr.write('Error: non-interactive use needs --client and --server (see `codewrks-trace setup --list`).\n');
        return 2;
      }
      out('CODEWRKS Trace setup — wrap one existing MCP server so you can see its real traffic.\n');
      const usable = detected.filter((d) => !d.error && d.servers.some((s) => s.kind === 'stdio'));
      if (usable.length === 0) {
        out('No supported client with local (stdio) MCP servers was found.');
        out('Run `codewrks-trace setup --list`, or wrap a server manually: see docs/CLIENT_CONFIGS.md.');
        return 1;
      }
      usable.forEach((d, i) => out(`  ${i + 1}. ${d.name}  ${d.file}`));
      const c = Number(await rl.question('\nChoose a client [number]: ')) - 1;
      const chosen = usable[c];
      if (!chosen) return 2;
      clientId = chosen.id;
      file = chosen.file;
      const stdio = chosen.servers.filter((s) => s.kind === 'stdio');
      out('');
      stdio.forEach((s, i) => out(`  ${i + 1}. ${s.name}${s.wrapped ? '  (already traced)' : ''}\n       ${s.display}`));
      const s = Number(await rl.question('\nChoose a server [number]: ')) - 1;
      if (!stdio[s]) return 2;
      server = stdio[s]!.name;
      open = /^y/i.test(await rl.question('Open the dashboard automatically each time this server starts? [y/N]: '));
    }

    const def: ClientDef | undefined = CLIENTS.find((c) => c.id === clientId);
    if (!def) {
      process.stderr.write(`Error: unknown client "${clientId}". Supported: ${CLIENTS.map((c) => c.id).join(', ')}\n`);
      return 2;
    }
    if (!file) file = detected.find((d) => d.id === def.id)?.file;
    if (!file || !fs.existsSync(file)) {
      process.stderr.write(`Error: no configuration file found for ${def.name}. Pass --config <file>.\n`);
      return 1;
    }

    const plan = planWrap(file, def.format, server!, defaultLauncher(f['use-npx'] === true), open);
    if (!json) {
      out('\nProposed change:\n');
      out(renderPreview(plan, open));
      out('');
    }
    if (f['dry-run']) {
      if (json) out(JSON.stringify({ dryRun: true, before: plan.before, after: plan.after }));
      else out('Dry run: no changes made.');
      return 0;
    }
    if (!yes) {
      if (!rl) {
        process.stderr.write('Refusing to modify configuration without --yes (or interactive confirmation).\n');
        return 2;
      }
      if (!/^y/i.test(await rl.question('Apply this change? [y/N]: '))) {
        out('Cancelled. Nothing was changed.');
        return 0;
      }
    }
    const rec = applyPlan(plan, def, open);
    if (json) out(JSON.stringify({ applied: true, id: rec.id, file: rec.file, server: rec.server }));
    else {
      out(`Done. Change id: ${rec.id}`);
      out(`Restart ${def.name} so it picks up the change, then use the server normally.`);
      out('View live traffic:   codewrks-trace open (or the CODEWRKS Trace app, Live mode)');
      out('Undo at any time:    codewrks-trace undo');
    }
    return 0;
  } catch (e) {
    process.stderr.write(`Error: ${(e as Error).message}\n`);
    return 1;
  } finally {
    rl?.close();
  }
}

async function undoCommand(argv: string[]): Promise<number> {
  const f = parseFlags(argv);
  const json = f.json === true;
  const changes = listChanges();
  if (f.list) {
    if (json) out(JSON.stringify({ changes }));
    else if (changes.length === 0) out('No recorded changes.');
    else for (const c of changes) out(`${c.id}  ${c.clientName}/${c.server}  ${c.restoredAt ? `restored ${c.restoredAt}` : 'ACTIVE'}`);
    return 0;
  }
  const id = typeof f.id === 'string' ? f.id : undefined;
  const target = id ? changes.find((c) => c.id === id) : [...changes].reverse().find((c) => !c.restoredAt);
  if (!target) {
    process.stderr.write(id ? `No change with id ${id}\n` : 'Nothing to undo.\n');
    return id ? 1 : 0;
  }
  try {
    const { mode } = undoChange(target, { force: f.force === true });
    if (json) out(JSON.stringify({ restored: true, id: target.id, mode }));
    else out(`Restored ${target.clientName}/${target.server} (${mode === 'exact' ? 'byte-identical to the original file' : 'entry restored; other edits in the file were kept'}). Restart the client.`);
    return 0;
  } catch (e) {
    process.stderr.write(`Error: ${(e as Error).message}\n`);
    return 1;
  }
}

async function statusCommand(argv: string[]): Promise<number> {
  const f = parseFlags(argv);
  const sessions = listSessions();
  const rows = await Promise.all(sessions.map(async (s) => ({ ...s, status: await querySessionStatus(s) })));
  if (f.json) {
    out(JSON.stringify({ sessions: rows, changes: listChanges().filter((c) => !c.restoredAt) }));
    return 0;
  }
  if (rows.length === 0) {
    out('No live Trace sessions. Start your MCP client (after `codewrks-trace setup`) or run `codewrks-trace demo`.');
    return 0;
  }
  for (const r of rows) {
    const st = r.status;
    out(
      `pid ${r.pid}  ${r.mode}  ${r.label}  port ${r.port}  ` +
        (st
          ? `${st.totalRequests} req, ${st.totalErrors} err, avg ${st.avgLatencyMs.toFixed(1)} ms, p95 ${st.p95LatencyMs.toFixed(1)} ms, ~${st.estimatedTotalTokens} tokens (estimate)`
          : 'status unavailable'),
    );
  }
  return 0;
}

async function openCommand(argv: string[]): Promise<number> {
  const f = parseFlags(argv);
  const sessions = listSessions().filter((s) => s.mode !== 'demo' || f.demo === true);
  const pid = typeof f.pid === 'string' ? Number(f.pid) : undefined;
  const target = pid ? sessions.find((s) => s.pid === pid) : sessions[sessions.length - 1];
  if (!target) {
    process.stderr.write('No live Trace session found. Start your MCP client after `codewrks-trace setup` first.\n');
    return 1;
  }
  const url = await requestLaunchUrl(target);
  if (!url) {
    process.stderr.write('Could not reach the session control endpoint.\n');
    return 1;
  }
  openInBrowser(url);
  out(`Opened dashboard for pid ${target.pid} (${target.label}).`);
  return 0;
}

export const SETUP_SUBCOMMANDS = ['setup', 'undo', 'status', 'open'] as const;

export async function runSubcommand(name: string, argv: string[]): Promise<number> {
  if (argv.includes('-h') || argv.includes('--help')) {
    usage();
    return 0;
  }
  switch (name) {
    case 'setup':
      return setupCommand(argv);
    case 'undo':
      return undoCommand(argv);
    case 'status':
      return statusCommand(argv);
    case 'open':
      return openCommand(argv);
    default:
      usage();
      return 2;
  }
}
