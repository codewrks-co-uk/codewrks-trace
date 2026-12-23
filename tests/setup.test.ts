import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { applyPlan, defaultLauncher, listChanges, planWrap, renderPreview, undoChange } from '../dist/setup/commands.js';
import { listSessions, requestLaunchUrl } from '../dist/registry.js';
import { isTraceWrapped, listServers, maskArgs } from '../dist/setup/clients.js';

const CLI = path.resolve(import.meta.dirname, '..', 'dist', 'cli.js');
const FIXTURE = path.resolve(import.meta.dirname, 'fixtures', 'synthetic-mcp-stdio.mjs');

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwt-'));
  process.env.CODEWRKS_TRACE_HOME = path.join(dir, 'home');
  return dir;
}

const SECRET = 'sk-abcdefghijklmnopqrstuvwxyz123456';
const sampleMcpServers = () =>
  JSON.stringify(
    {
      mcpServers: {
        files: { command: 'npx', args: ['-y', 'server-fs', '--api-key', SECRET, '/work'], env: { API_TOKEN: 'super-secret-value' } },
        remote: { url: 'https://example.test/mcp' },
      },
      other: { keep: true },
    },
    null,
    4,
  ) + '\n';

test('Setup preview masks secrets, hides env values, never enables payload capture', () => {
  const dir = sandbox();
  const file = path.join(dir, 'mcp.json');
  fs.writeFileSync(file, sampleMcpServers());
  const plan = planWrap(file, 'mcpServers', 'files', defaultLauncher(false), false);
  const preview = renderPreview(plan, false);
  assert.doesNotMatch(preview, new RegExp(SECRET));
  assert.doesNotMatch(preview, /super-secret-value/);
  assert.match(preview, /API_TOKEN/);
  assert.match(preview, /payload capture OFF/);
  assert.doesNotMatch(plan.newConfigText, /--capture-payloads/);
  assert.doesNotMatch(plan.after, /--capture-payloads/);
});

test('Apply backs up, preserves other fields, and undo restores byte-identical original', () => {
  const dir = sandbox();
  const file = path.join(dir, 'mcp.json');
  const original = sampleMcpServers();
  fs.writeFileSync(file, original);
  const plan = planWrap(file, 'mcpServers', 'files', defaultLauncher(false), true);
  const rec = applyPlan(plan, { id: 'lmstudio', name: 'LM Studio' }, true);
  const wrapped = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(wrapped.other, { keep: true });
  assert.deepEqual(wrapped.mcpServers.files.env, { API_TOKEN: 'super-secret-value' });
  assert.deepEqual(wrapped.mcpServers.remote, { url: 'https://example.test/mcp' });
  assert.equal(isTraceWrapped([wrapped.mcpServers.files.command, ...wrapped.mcpServers.files.args]), true);
  assert.equal(listChanges().length, 1);
  // backup directory is owner-only
  const backupDir = path.join(process.env.CODEWRKS_TRACE_HOME!, 'backups', rec.id);
  assert.equal(fs.statSync(backupDir).mode & 0o077, 0);
  for (const f of fs.readdirSync(backupDir)) assert.equal(fs.statSync(path.join(backupDir, f)).mode & 0o077, 0, `${f} must be owner-only`);
  assert.equal(fs.statSync(process.env.CODEWRKS_TRACE_HOME!).mode & 0o077, 0);
  const res = undoChange(rec);
  assert.equal(res.mode, 'exact');
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.throws(() => undoChange(rec), /already restored/);
});

test('Undo after unrelated user edits restores only the wrapped entry', () => {
  const dir = sandbox();
  const file = path.join(dir, 'mcp.json');
  fs.writeFileSync(file, sampleMcpServers());
  const rec = applyPlan(planWrap(file, 'mcpServers', 'files', defaultLauncher(false), false), { id: 'cursor', name: 'Cursor' }, false);
  const edited = JSON.parse(fs.readFileSync(file, 'utf8'));
  edited.other.addedLater = 1;
  fs.writeFileSync(file, JSON.stringify(edited, null, 4));
  assert.equal(undoChange(rec).mode, 'entry');
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(after.other.addedLater, 1);
  assert.equal(after.mcpServers.files.command, 'npx');
});

test('OpenCode format, remote servers, double wrapping and invalid JSON are handled safely', () => {
  const dir = sandbox();
  const file = path.join(dir, 'opencode.json');
  fs.writeFileSync(
    file,
    JSON.stringify({ mcp: { git: { type: 'local', command: ['uvx', 'mcp-server-git'], enabled: true }, web: { type: 'remote', url: 'https://x.test/mcp' } } }, null, 2),
  );
  const servers = listServers(JSON.parse(fs.readFileSync(file, 'utf8')), 'opencode');
  assert.deepEqual(servers.map((s) => [s.name, s.kind]), [['git', 'stdio'], ['web', 'remote']]);
  assert.throws(() => planWrap(file, 'opencode', 'web', defaultLauncher(false), false), /remote server/);
  const rec = applyPlan(planWrap(file, 'opencode', 'git', defaultLauncher(false), false), { id: 'opencode', name: 'OpenCode' }, false);
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(cfg.mcp.git.type, 'local');
  assert.equal(cfg.mcp.git.enabled, true);
  assert.ok(Array.isArray(cfg.mcp.git.command) && cfg.mcp.git.command.includes('--'));
  assert.throws(() => planWrap(file, 'opencode', 'git', defaultLauncher(false), false), /already wrapped/);
  undoChange(rec);
  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, '{ // comment\n "mcpServers": {} }');
  assert.throws(() => planWrap(bad, 'mcpServers', 'x', defaultLauncher(false), false), /not valid JSON/);
  assert.deepEqual(maskArgs(['--token', 'abc', '--password=hunter2', 'ok']), ['--token', '[REDACTED]', '--password=[REDACTED]', 'ok']);
});

test('CLI setup refuses to modify without --yes in non-interactive mode; --dry-run changes nothing', () => {
  const dir = sandbox();
  const file = path.join(dir, 'mcp.json');
  const original = sampleMcpServers();
  fs.writeFileSync(file, original);
  const env = { ...process.env, CODEWRKS_TRACE_HOME: process.env.CODEWRKS_TRACE_HOME! };
  const base = [CLI, 'setup', '--client', 'cursor', '--config', file, '--server', 'files'];
  const refuse = spawnSync(process.execPath, base, { env, encoding: 'utf8', input: '' });
  assert.notEqual(refuse.status, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  const dry = spawnSync(process.execPath, [...base, '--dry-run'], { env, encoding: 'utf8' });
  assert.equal(dry.status, 0);
  assert.doesNotMatch(dry.stdout, new RegExp(SECRET));
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});

test('Live session registry: status and single-use launch URL via same-user control socket; no demo substitution', async () => {
  const dir = sandbox();
  const env = { ...process.env, CODEWRKS_TRACE_HOME: process.env.CODEWRKS_TRACE_HOME! };
  const child = spawn(process.execPath, [CLI, 'stdio', '--quiet', '--port', '0', '--name', 'synthetic', '--', process.execPath, FIXTURE], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const lines: string[] = [];
  child.stdout.on('data', (c: Buffer) => lines.push(c.toString('utf8')));
  try {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo', arguments: { text: 'hi' } } }) + '\n');
    const run = (a: string[]) => spawnSync(process.execPath, [CLI, ...a], { env, encoding: 'utf8' });
    let status: { sessions: Array<{ label: string; mode: string; port: number; status: { totalRequests: number } | null }> } = { sessions: [] };
    for (let i = 0; i < 40; i++) {
      status = JSON.parse(run(['status', '--json']).stdout);
      if (status.sessions[0]?.status && status.sessions[0].status.totalRequests >= 1) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(status.sessions.length, 1);
    assert.equal(status.sessions[0]!.label, 'synthetic');
    assert.equal(status.sessions[0]!.mode, 'stdio');
    assert.ok(status.sessions[0]!.status!.totalRequests >= 1);
    // registry record contains no token
    const recFile = path.join(process.env.CODEWRKS_TRACE_HOME!, 'run', `${child.pid}.json`);
    assert.doesNotMatch(fs.readFileSync(recFile, 'utf8'), /token/i);
    assert.equal(fs.statSync(recFile).mode & 0o077, 0);
    // control socket mints a single-use token-free launch URL that exchanges for an authenticated cookie session
    process.env.CODEWRKS_TRACE_HOME = env.CODEWRKS_TRACE_HOME;
    const rec = listSessions()[0]!;
    const url = (await requestLaunchUrl(rec))!;
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/auth\/launch\/[0-9a-f]{48}$/);
    const ex = await fetch(url, { redirect: 'manual' });
    assert.equal(ex.status, 302);
    const cookie = (ex.headers.get('set-cookie') ?? '').split(';')[0]!;
    assert.equal((await fetch(url, { redirect: 'manual' })).status, 401);
    const snap = (await (await fetch(`http://127.0.0.1:${rec.port}/api/snapshot`, { headers: { Cookie: cookie } })).json()) as { sessionMode: string; summary: { totalRequests: number } };
    assert.equal(snap.sessionMode, 'live');
    assert.ok(snap.summary.totalRequests >= 1);
    // protocol stdout carries only JSON-RPC
    for (let i = 0; i < 40 && lines.join('').trim() === ''; i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(lines.join('').trim().split('\n').every((l) => l.startsWith('{"jsonrpc"')));
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => child.on('exit', r));
  }
  // record removed on exit
  assert.equal(fs.existsSync(path.join(process.env.CODEWRKS_TRACE_HOME!, 'run', `${child.pid}.json`)), false);
  void dir;
});

test('Regression: captured stderr (MCP client log) never contains the dashboard token', async () => {
  const dir = sandbox();
  void dir;
  const env = { ...process.env, CODEWRKS_TRACE_HOME: process.env.CODEWRKS_TRACE_HOME! };
  const child = spawn(process.execPath, [CLI, 'stdio', '--port', '0', '--', process.execPath, FIXTURE], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (c: Buffer) => (err += c.toString('utf8')));
  await new Promise((r) => setTimeout(r, 600));
  child.stdin.end();
  await new Promise((r) => child.on('exit', r));
  assert.match(err, /Dashboard \(loopback\)/);
  assert.doesNotMatch(err, /[0-9a-f]{64}/);
  assert.doesNotMatch(err, /token=/);
});

test('Undo never silently overwrites later user changes to the wrapped entry (and snapshots first)', () => {
  const dir = sandbox();
  const file = path.join(dir, 'mcp.json');
  fs.writeFileSync(file, sampleMcpServers());
  const rec = applyPlan(planWrap(file, 'mcpServers', 'files', defaultLauncher(false), false), { id: 'cursor', name: 'Cursor' }, false);
  // user edits the wrapped entry itself afterwards
  const edited = JSON.parse(fs.readFileSync(file, 'utf8'));
  edited.mcpServers.files.args.push('--my-new-flag');
  fs.writeFileSync(file, JSON.stringify(edited, null, 4));
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => undoChange(rec), /edited after Trace connected it/);
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'file must be untouched by a refused undo');
  assert.equal(listChanges()[0]!.restoredAt, undefined);
  // explicit --force restores, and a snapshot of the edited file is kept (owner-only)
  assert.equal(undoChange(rec, { force: true }).mode, 'entry');
  const snaps = fs.readdirSync(path.join(process.env.CODEWRKS_TRACE_HOME!, 'backups', rec.id)).filter((n) => n.startsWith('before-undo-'));
  assert.equal(snaps.length, 1);
  const snapPath = path.join(process.env.CODEWRKS_TRACE_HOME!, 'backups', rec.id, snaps[0]!);
  assert.match(fs.readFileSync(snapPath, 'utf8'), /--my-new-flag/);
  assert.equal(fs.statSync(snapPath).mode & 0o077, 0);
});

test('Undo after the user deleted the server entry restores nothing and reports why', () => {
  const dir = sandbox();
  const file = path.join(dir, 'mcp.json');
  fs.writeFileSync(file, sampleMcpServers());
  const rec = applyPlan(planWrap(file, 'mcpServers', 'files', defaultLauncher(false), false), { id: 'cursor', name: 'Cursor' }, false);
  const edited = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete edited.mcpServers.files;
  fs.writeFileSync(file, JSON.stringify(edited));
  assert.throws(() => undoChange(rec), /no longer exists/);
});
