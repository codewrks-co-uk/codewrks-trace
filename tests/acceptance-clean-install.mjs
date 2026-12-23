#!/usr/bin/env node
/**
 * Clean-install acceptance test (no source tree, no real client configs, no network except npm fetching `ws`).
 *   1. npm pack (prepack builds) -> tarball outside the repo
 *   2. install tarball into an empty temp project
 *   3. disposable MCP client config + synthetic server copied OUTSIDE the repo
 *   4. `setup` wraps the server (preview/backup), a simulated client runs a genuine MCP tool call through it
 *   5. latency + estimated tokens + live status + authenticated dashboard (single-use launch) are verified
 *   6. redaction, metadata-only default, localhost protections are verified
 *   7. `undo` restores the original configuration byte-for-byte
 */
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO = path.resolve(import.meta.dirname, '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'cwt-accept-'));
const results = [];
let failed = false;

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  if (!ok) failed = true;
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}\n`);
}
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opts });
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- 1. pack
const packDir = path.join(T, 'pack');
fs.mkdirSync(packDir);
const pack = sh('npm', ['pack', '--pack-destination', packDir, '--cache', path.join(T, 'npm-cache'), '--json'], { cwd: REPO });
check('npm pack succeeds (prepack builds first)', pack.status === 0, pack.stderr.split('\n').slice(-2).join(' ').trim());
// prepack (build) writes to stdout before npm's JSON; take the trailing JSON array
const packJson = JSON.parse(pack.stdout.slice(pack.stdout.lastIndexOf('\n[') + 1));
const tarball = path.join(packDir, packJson[0].filename);
const packedFiles = packJson[0].files.map((f) => f.path);
check('tarball contains compiled CLI + dashboard assets', packedFiles.includes('dist/cli.js') && packedFiles.some((p) => p.startsWith('dist/ui/assets/')) && packedFiles.includes('dist/ui/index.html'));
check('tarball contains no sources, tests, macOS build files or maps', !packedFiles.some((p) => /^(src|tests|macos|ui)\//.test(p) || p.endsWith('.map')));

// ---- 2. clean install outside the repo
const consumer = path.join(T, 'consumer');
fs.mkdirSync(consumer);
sh('npm', ['init', '-y'], { cwd: consumer });
const inst = sh('npm', ['install', tarball, '--cache', path.join(T, 'npm-cache'), '--no-audit', '--no-fund'], { cwd: consumer });
check('clean npm install of tarball', inst.status === 0, inst.stderr.split('\n').slice(-2).join(' ').trim());
const pkgRoot = path.join(consumer, 'node_modules', '@codewrks', 'trace');
const cli = path.join(pkgRoot, 'dist', 'cli.js');
check('installed package has no source tree', !fs.existsSync(path.join(pkgRoot, 'src')) && fs.existsSync(cli));
const ver = sh(process.execPath, [cli, '--version']);
check('installed CLI reports version', ver.status === 0 && /^\d+\.\d+\.\d+/.test(ver.stdout.trim()), ver.stdout.trim());
const bin = path.join(consumer, 'node_modules', '.bin', 'codewrks-trace');
check('npm created the codewrks-trace bin shim', fs.existsSync(bin));
const dep = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8')).dependencies;
check('runtime dependencies are minimal (ws only)', JSON.stringify(Object.keys(dep)) === '["ws"]');

// ---- 3. disposable client + synthetic server (outside repo)
const serverDir = path.join(T, 'server');
fs.mkdirSync(serverDir);
const serverFile = path.join(serverDir, 'server.mjs');
fs.copyFileSync(path.join(REPO, 'tests', 'fixtures', 'synthetic-mcp-stdio.mjs'), serverFile);
const SECRET_ENV = 'sk-acceptance1234567890abcdefXYZ';
const configDir = path.join(T, 'client');
fs.mkdirSync(configDir);
const configFile = path.join(configDir, 'mcp.json');
fs.writeFileSync(
  configFile,
  JSON.stringify({ mcpServers: { synthetic: { command: process.execPath, args: [serverFile], env: { SYNTH_API_KEY: SECRET_ENV } }, other: { url: 'https://example.invalid/mcp' } } }, null, 2) + '\n',
);
const originalHash = sha(configFile);
const home = path.join(T, 'home');
const env = { ...process.env, CODEWRKS_TRACE_HOME: home };

// ---- 4. setup: preview, apply, backup
const dry = sh(process.execPath, [cli, 'setup', '--client', 'lmstudio', '--config', configFile, '--server', 'synthetic', '--dry-run'], { env });
check('setup preview shown, config untouched', dry.status === 0 && /Proposed change/.test(dry.stdout) && sha(configFile) === originalHash);
check('preview never prints secrets or enables payload capture', !dry.stdout.includes(SECRET_ENV) && /payload capture OFF/.test(dry.stdout));
const refuse = sh(process.execPath, [cli, 'setup', '--client', 'lmstudio', '--config', configFile, '--server', 'synthetic'], { env, input: '' });
check('setup refuses to change files without confirmation', refuse.status !== 0 && sha(configFile) === originalHash);
const apply = sh(process.execPath, [cli, 'setup', '--client', 'lmstudio', '--config', configFile, '--server', 'synthetic', '--yes', '--json'], { env });
const applied = JSON.parse(apply.stdout || '{}');
check('setup applies change and records backup', apply.status === 0 && applied.applied && fs.existsSync(path.join(home, 'backups', applied.id, 'config.bak')));
const wrapped = JSON.parse(fs.readFileSync(configFile, 'utf8'));
check('only the chosen server changed; env and other servers intact', wrapped.mcpServers.synthetic.env.SYNTH_API_KEY === SECRET_ENV && wrapped.mcpServers.other.url === 'https://example.invalid/mcp');
check('payload capture not enabled by setup', !JSON.stringify(wrapped).includes('capture-payloads'));

// ---- 5. simulate the MCP client launching the wrapped server exactly as configured
const entry = wrapped.mcpServers.synthetic;
const client = spawn(entry.command, entry.args, { env: { ...env, ...entry.env }, stdio: ['pipe', 'pipe', 'pipe'] });
let out = '';
client.stdout.on('data', (c) => (out += c));
let stderrText = '';
client.stderr.on('data', (c) => (stderrText += c));
const send = (m) => client.stdin.write(JSON.stringify(m) + '\n');
const waitFor = async (pred, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (pred()) return true;
    await sleep(25);
  }
  return false;
};
send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'acceptance', version: '1' } } });
send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'delayed', arguments: { delayMs: 120, tag: 'genuine-call', apiKey: 'sk-live-should-be-redacted-123456789' } } });
const gotAll = await waitFor(() => out.split('\n').filter(Boolean).length >= 3);
const replies = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
check('genuine MCP tool call completed through Trace', gotAll && replies.some((r) => r.id === 3 && r.result));
check('protocol stdout is pure JSON-RPC (no Trace diagnostics)', replies.every((r) => r.jsonrpc === '2.0'));
check('stderr carries no token or secret', !/[0-9a-f]{64}/.test(stderrText) && !stderrText.includes(SECRET_ENV));

// ---- 6. live status via registry, authenticated dashboard via single-use launch
process.env.CODEWRKS_TRACE_HOME = home;
const reg = await import(pathToFileURL(path.join(pkgRoot, 'dist', 'registry.js')).href);
await waitFor(() => reg.listSessions().length === 1);
const sessions = reg.listSessions();
check('live session registered (label from setup)', sessions.length === 1 && sessions[0].label === 'synthetic' && sessions[0].mode === 'stdio');
const status = await reg.querySessionStatus(sessions[0]);
check('status reports real requests, latency and token estimate', status && status.totalRequests >= 3 && status.avgLatencyMs > 0 && status.estimatedTotalTokens > 0, status ? `${status.totalRequests} req, avg ${status.avgLatencyMs.toFixed(1)} ms, ~${status.estimatedTotalTokens} tokens` : 'no status');
const url = await reg.requestLaunchUrl(sessions[0]);
check('launch URL is single-use and contains no token', /\/auth\/launch\/[0-9a-f]{48}$/.test(url ?? ''));
const port = sessions[0].port;
check('dashboard rejects unauthenticated access', (await fetch(`http://127.0.0.1:${port}/api/snapshot`)).status === 401);
const ex = await fetch(url, { redirect: 'manual' });
const cookie = (ex.headers.get('set-cookie') ?? '').split(';')[0];
check('launch exchange sets HttpOnly SameSite=Strict cookie', ex.status === 302 && /HttpOnly/.test(ex.headers.get('set-cookie') ?? '') && /SameSite=Strict/.test(ex.headers.get('set-cookie') ?? ''));
check('launch URL cannot be replayed', (await fetch(url, { redirect: 'manual' })).status === 401);
const snap = await (await fetch(`http://127.0.0.1:${port}/api/snapshot`, { headers: { Cookie: cookie } })).json();
const call = snap.events.find((e) => e.method === 'tools/call' && e.toolName === 'delayed');
check('dashboard shows the tool call with measured latency', call && call.durationMs >= 100 && call.durationMs < 2000, call ? `${call.durationMs.toFixed(1)} ms` : 'missing');
check('dashboard shows estimated tokens (labelled estimates)', call && call.estimatedInputTokens > 0 && call.estimatedOutputTokens > 0, call ? `in ~${call.estimatedInputTokens}, out ~${call.estimatedOutputTokens}` : '');
check('snapshot is LIVE (never demo) and metadata-only by default', snap.sessionMode === 'live' && snap.summary.capturePayloads === false && !call.payloadCaptured);
const snapText = JSON.stringify(snap);
check('no secrets in dashboard data', !snapText.includes(SECRET_ENV) && !snapText.includes('sk-live-should-be-redacted'));
check('bad Host header rejected (DNS-rebinding defence)', (await new Promise((resolve) => {
  import('node:http').then(({ default: http }) => {
    http.get({ host: '127.0.0.1', port, path: '/healthz', headers: { Host: 'evil.example' }, setHost: false }, (r) => { r.resume(); resolve(r.statusCode); });
  });
})) === 403);
check('foreign Origin rejected', (await fetch(`http://127.0.0.1:${port}/api/snapshot`, { headers: { Cookie: cookie, Origin: 'https://evil.example' } })).status === 403);

// ---- shutdown the client; Trace must exit and clean up
client.stdin.end();
const exited = await new Promise((resolve) => {
  const t = setTimeout(() => resolve(false), 5000);
  client.on('exit', () => { clearTimeout(t); resolve(true); });
});
check('Trace and wrapped server exit when the client disconnects', exited);
await sleep(200);
check('session record removed after exit', reg.listSessions().length === 0);

// ---- 7. undo
const undo = sh(process.execPath, [cli, 'undo', '--json'], { env });
check('undo restores configuration byte-for-byte', undo.status === 0 && sha(configFile) === originalHash && JSON.parse(undo.stdout).mode === 'exact');

fs.writeFileSync(path.join(T, 'results.json'), JSON.stringify(results, null, 2));
process.stdout.write(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed. Evidence: ${path.join(T, 'results.json')}\n`);
if (process.env.KEEP_ACCEPTANCE_DIR !== '1') fs.rmSync(T, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
