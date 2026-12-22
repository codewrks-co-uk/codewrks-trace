import React, { useCallback, useEffect, useRef, useState } from 'react';
import { TraceLogo } from './components/TraceLogo';
import {
  ErrorsView,
  LiveTrafficView,
  OverviewView,
  PerformanceView,
  SessionsView,
  SettingsView,
  TokenInspectorView,
  ToolsView,
} from './components/Views';
import type { SessionSnapshot, TraceConfig, TraceEvent } from './types';

type NavTab =
  | 'overview'
  | 'traffic'
  | 'tokens'
  | 'performance'
  | 'tools'
  | 'errors'
  | 'sessions'
  | 'settings';

const NAV_ITEMS: ReadonlyArray<{ id: NavTab; label: string; keyHint: string }> = [
  { id: 'overview', label: 'Overview', keyHint: '1' },
  { id: 'traffic', label: 'Live Traffic', keyHint: '2' },
  { id: 'tokens', label: 'Token Inspector', keyHint: '3' },
  { id: 'performance', label: 'Performance', keyHint: '4' },
  { id: 'tools', label: 'Tools', keyHint: '5' },
  { id: 'errors', label: 'Errors', keyHint: '6' },
  { id: 'sessions', label: 'Sessions', keyHint: '7' },
  { id: 'settings', label: 'Settings', keyHint: '8' },
];

function getInitialToken(): string {
  const params = new URLSearchParams(window.location.search);
  const q = params.get('token');
  if (q) {
    sessionStorage.setItem('cw_trace_token', q);
    return q;
  }
  return sessionStorage.getItem('cw_trace_token') ?? '';
}

function getInitialTab(): NavTab {
  const params = new URLSearchParams(window.location.search);
  const view = params.get('view') as NavTab | null;
  if (view && NAV_ITEMS.some((n) => n.id === view)) {
    return view;
  }
  return 'overview';
}

function getInitialTheme(): 'dark' | 'light' {
  const params = new URLSearchParams(window.location.search);
  const q = params.get('theme');
  if (q === 'light' || q === 'dark') return q;
  const saved = localStorage.getItem('cw_trace_theme');
  if (saved === 'light' || saved === 'dark') return saved;
  return 'dark';
}

export const App: React.FC = () => {
  const [token, setToken] = useState<string>(getInitialToken);
  const [tokenInput, setTokenInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [tab, setTab] = useState<NavTab>(getInitialTab);
  const [theme, setTheme] = useState<'dark' | 'light'>(getInitialTheme);
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('cw_trace_theme', theme);
  }, [theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const idx = Number(e.key);
      if (idx >= 1 && idx <= NAV_ITEMS.length) {
        const target = NAV_ITEMS[idx - 1];
        if (target) setTab(target.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const fetchSnapshot = useCallback(async (tok: string) => {
    const res = await fetch('/api/snapshot', {
      headers: { Authorization: `Bearer ${tok}` },
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error('Unauthorized: invalid session token');
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as SessionSnapshot;
    setSnapshot(data);
    setAuthError(null);
  }, []);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | undefined;

    const connect = async () => {
      try {
        await fetchSnapshot(token);
      } catch (err) {
        if (!cancelled) {
          setAuthError(err instanceof Error ? err.message : 'Authentication failed');
        }
        return;
      }

      if (cancelled) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`);

      ws.onopen = () => {
        if (!cancelled) setConnected(true);
      };
      ws.onclose = () => {
        if (!cancelled) {
          setConnected(false);
          reconnectTimer = window.setTimeout(connect, 1500);
        }
      };
      ws.onmessage = (msg) => {
        if (pausedRef.current) return;
        try {
          const parsed = JSON.parse(msg.data as string) as {
            type: 'snapshot' | 'event' | 'summary';
            data: unknown;
          };
          if (parsed.type === 'snapshot') {
            setSnapshot(parsed.data as SessionSnapshot);
          } else if (parsed.type === 'event') {
            const incoming = parsed.data as TraceEvent;
            setSnapshot((prev) => {
              if (!prev) return prev;
              const idx = prev.events.findIndex((e) => e.id === incoming.id);
              const nextEvents =
                idx >= 0
                  ? prev.events.map((e, i) => (i === idx ? incoming : e))
                  : [...prev.events.slice(-(prev.config.maxEvents - 1)), incoming];
              return { ...prev, events: nextEvents };
            });
          } else if (parsed.type === 'summary') {
            const payload = parsed.data as {
              summary: SessionSnapshot['summary'];
              tools: SessionSnapshot['tools'];
              opportunities: SessionSnapshot['opportunities'];
            };
            setSnapshot((prev) =>
              prev
                ? {
                    ...prev,
                    summary: payload.summary,
                    tools: payload.tools,
                    opportunities: payload.opportunities,
                  }
                : prev,
            );
          }
        } catch {
          // ignore malformed frames
        }
      };
    };

    connect();
    return () => {
      cancelled = true;
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [token, fetchSnapshot]);

  const handleClear = async () => {
    if (!token) return;
    await fetch('/api/clear', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    await fetchSnapshot(token);
  };

  const handleSaveSettings = async (patch: Partial<TraceConfig>) => {
    if (!token) return;
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const data = (await res.json()) as { snapshot: SessionSnapshot };
      setSnapshot(data.snapshot);
    }
  };

  const handleExportJsonl = () => {
    if (!token) return;
    window.open(`/api/export.jsonl?token=${encodeURIComponent(token)}`, '_blank', 'noopener');
  };

  const handleSelectEvent = (id: string) => {
    setSelectedEventId(id);
    setTab('traffic');
  };

  if (!token || authError) {
    return (
      <div className="min-h-screen cw-bg flex items-center justify-center p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = tokenInput.trim();
            if (trimmed) {
              sessionStorage.setItem('cw_trace_token', trimmed);
              setAuthError(null);
              setToken(trimmed);
            }
          }}
          className="w-full max-w-md cw-surface border cw-border rounded-md p-6 space-y-4"
        >
          <div className="flex items-center gap-2.5">
            <TraceLogo className="size-7 text-[#0284C7] dark:text-[#00E5FF] shrink-0" />
            <div>
              <div className="font-mono text-xs uppercase tracking-widest cw-text-2">
                CODEWRKS Trace
              </div>
              <h1 className="text-base font-semibold cw-text mt-0.5">
                Session Authentication Required
              </h1>
            </div>
          </div>
          <p className="text-xs cw-text-2">
            Paste the per-session access token printed to stderr when starting{' '}
            <code className="cw-text">codewrks-trace</code>.
          </p>
          {authError && (
            <div className="text-xs font-mono text-rose-500 bg-rose-500/10 border border-rose-500/25 rounded px-3 py-2">
              {authError}
            </div>
          )}
          <input
            type="password"
            aria-label="Session access token"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="64-character hex session token"
            className="w-full cw-bg border cw-border-strong rounded px-3 py-2 text-xs font-mono cw-text focus:outline-none focus:border-zinc-500"
          />
          <button
            type="submit"
            className="w-full py-2 rounded cw-btn-primary text-xs font-semibold hover:opacity-90 transition-opacity"
          >
            Connect to Local Session
          </button>
        </form>
      </div>
    );
  }

  const summary = snapshot?.summary;

  return (
    <div className="min-h-screen cw-bg cw-text flex">
      {/* Slim Monochrome Sidebar */}
      <aside className="w-52 shrink-0 cw-sidebar border-r cw-border flex flex-col justify-between">
        <div>
          <div className="px-3.5 py-3 border-b cw-border flex items-center gap-2.5">
            <TraceLogo className="size-6 text-[#0284C7] dark:text-[#00E5FF] shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-xs font-semibold tracking-wider cw-text truncate">
                  CODEWRKS TRACE
                </span>
                <span className="font-mono text-[10px] cw-text-muted">v0.1.0</span>
              </div>
              <div className="text-[11px] cw-text-muted truncate">
                MCP Context &amp; Perf
              </div>
            </div>
          </div>

          <nav className="p-2 space-y-0.5" aria-label="Primary">
            {NAV_ITEMS.map((item) => {
              const active = tab === item.id;
              const errorCount =
                item.id === 'errors' && summary ? summary.totalErrors : 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full flex items-center justify-between px-3 py-1.5 rounded text-xs transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-zinc-500 ${
                    active
                      ? 'cw-selected cw-text font-medium border cw-border-strong'
                      : 'cw-text-2 hover:cw-text hover:cw-elevated border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-[10px] cw-text-muted w-3">{item.keyHint}</span>
                    <span>{item.label}</span>
                  </span>
                  {errorCount > 0 && (
                    <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-500 border border-rose-500/25">
                      {errorCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-3 border-t cw-border space-y-2.5 text-[11px]">
          {summary && (
            <div className="cw-surface border cw-border rounded-md p-2.5 space-y-1.5 font-mono text-[10px]">
              <div className="flex items-center justify-between cw-text-2">
                <span>Context Est.</span>
                <span className="cw-text">{summary.estimatedContextPercent.toFixed(1)}%</span>
              </div>
              <div className="h-1 w-full cw-elevated rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0284C7] dark:bg-[#00E5FF] transition-all duration-300"
                  style={{ width: `${Math.min(100, summary.estimatedContextPercent)}%` }}
                />
              </div>
              <div className="flex items-center justify-between cw-text-muted pt-0.5">
                <span>Buffer</span>
                <span>{summary.storedEvents}/{summary.maxEvents}</span>
              </div>
            </div>
          )}
          <div className="flex items-center gap-2 font-mono cw-text-2">
            <span
              className={`size-2 rounded-full ${
                connected ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            <span>{connected ? 'Loopback Live' : 'Reconnecting...'}</span>
          </div>
          <div className="cw-text-muted font-mono text-[10px]">
            Precision-built by{' '}
            <a
              href="https://codewrks.co.uk"
              target="_blank"
              rel="noopener noreferrer"
              className="cw-text-2 hover:cw-text underline decoration-zinc-500/40"
            >
              &gt; codewrks_
            </a>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-11 border-b cw-border cw-sidebar px-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="text-xs font-semibold cw-text">
              {NAV_ITEMS.find((n) => n.id === tab)?.label}
            </h1>
            {summary && (
              <span className="font-mono text-[11px] cw-text-muted truncate hidden sm:inline">
                {summary.sessionId} · {summary.transport}
                {summary.protocolVersion ? ` · MCP ${summary.protocolVersion}` : ''}
                {summary.serverName ? ` · ${summary.serverName}` : ''}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 font-mono text-[11px]">
            {summary && (
              <>
                <span
                  className={`px-2 py-0.5 rounded border ${
                    summary.capturePayloads
                      ? 'bg-amber-500/10 text-amber-500 border-amber-500/25'
                      : 'cw-elevated cw-text-2 cw-border'
                  }`}
                >
                  {summary.capturePayloads ? 'Payloads: Opt-In' : 'Metadata-Only'}
                </span>
                <span className="px-2 py-0.5 rounded cw-elevated cw-text-2 border cw-border">
                  Ctx ~{summary.estimatedContextPercent.toFixed(1)}%
                </span>
              </>
            )}
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="px-2 py-0.5 rounded cw-elevated cw-text-2 border cw-border hover:cw-border-strong transition-colors"
            >
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 overflow-y-auto">
          {!snapshot ? (
            <div className="py-16 text-center text-xs cw-text-muted font-mono">
              Loading session telemetry...
            </div>
          ) : (
            <>
              {tab === 'overview' && (
                <OverviewView snapshot={snapshot} onSelectEvent={handleSelectEvent} />
              )}
              {tab === 'traffic' && (
                <LiveTrafficView
                  events={snapshot.events}
                  selectedId={selectedEventId}
                  onSelectId={setSelectedEventId}
                  paused={paused}
                  onTogglePause={() => setPaused((p) => !p)}
                  onClear={handleClear}
                />
              )}
              {tab === 'tokens' && <TokenInspectorView snapshot={snapshot} />}
              {tab === 'performance' && <PerformanceView snapshot={snapshot} />}
              {tab === 'tools' && <ToolsView snapshot={snapshot} />}
              {tab === 'errors' && (
                <ErrorsView events={snapshot.events} onSelectEvent={handleSelectEvent} />
              )}
              {tab === 'sessions' && (
                <SessionsView
                  snapshot={snapshot}
                  onExportJsonl={handleExportJsonl}
                  onClear={handleClear}
                />
              )}
              {tab === 'settings' && (
                <SettingsView config={snapshot.config} onSave={handleSaveSettings} />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
};
