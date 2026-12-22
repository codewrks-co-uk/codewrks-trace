import React, { useCallback, useEffect, useRef, useState } from 'react';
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

const NAV_ITEMS: ReadonlyArray<{ id: NavTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'traffic', label: 'Live Traffic' },
  { id: 'tokens', label: 'Token Inspector' },
  { id: 'performance', label: 'Performance' },
  { id: 'tools', label: 'Tools' },
  { id: 'errors', label: 'Errors' },
  { id: 'sessions', label: 'Sessions' },
  { id: 'settings', label: 'Settings' },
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

export const App: React.FC = () => {
  const [token, setToken] = useState<string>(getInitialToken);
  const [tokenInput, setTokenInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [tab, setTab] = useState<NavTab>('overview');
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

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
      <div className="min-h-screen bg-[#0B0C0E] flex items-center justify-center p-4">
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
          className="w-full max-w-md bg-[#111317] border border-[#232730] rounded-md p-6 space-y-4"
        >
          <div>
            <div className="font-mono text-xs uppercase tracking-widest text-zinc-400">
              CODEWRKS Trace
            </div>
            <h1 className="text-base font-semibold text-zinc-100 mt-1">
              Session Authentication Required
            </h1>
            <p className="text-xs text-zinc-400 mt-1">
              Paste the per-session access token printed to stderr when starting{' '}
              <code className="text-zinc-200">codewrks-trace</code>.
            </p>
          </div>
          {authError && (
            <div className="text-xs font-mono text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded px-3 py-2">
              {authError}
            </div>
          )}
          <input
            type="password"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="64-character hex session token"
            className="w-full bg-[#0B0C0E] border border-[#272B35] rounded px-3 py-2 text-xs font-mono text-zinc-100 focus:outline-none focus:border-zinc-500"
          />
          <button
            type="submit"
            className="w-full py-2 rounded bg-zinc-100 text-zinc-950 text-xs font-semibold hover:bg-white transition-colors"
          >
            Connect to Local Session
          </button>
        </form>
      </div>
    );
  }

  const summary = snapshot?.summary;

  return (
    <div className="min-h-screen bg-[#0B0C0E] text-zinc-100 flex">
      {/* Slim Monochrome Sidebar */}
      <aside className="w-52 shrink-0 bg-[#0E1014] border-r border-[#232730] flex flex-col justify-between">
        <div>
          <div className="px-4 py-3.5 border-b border-[#232730]">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-semibold tracking-wider text-zinc-100">
                CODEWRKS TRACE
              </span>
              <span className="font-mono text-[10px] text-zinc-500">v0.1.0</span>
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5 truncate">
              MCP Context &amp; Perf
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
                  className={`w-full flex items-center justify-between px-3 py-1.5 rounded text-xs transition-colors ${
                    active
                      ? 'bg-[#1A1E26] text-zinc-100 font-medium border border-[#2A303C]'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#14171D] border border-transparent'
                  }`}
                >
                  <span>{item.label}</span>
                  {errorCount > 0 && (
                    <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-300 border border-rose-500/25">
                      {errorCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-3 border-t border-[#232730] space-y-2 text-[11px]">
          <div className="flex items-center gap-2 font-mono text-zinc-400">
            <span
              className={`w-2 h-2 rounded-full ${
                connected ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
            <span>{connected ? 'Loopback Live' : 'Reconnecting...'}</span>
          </div>
          <div className="text-zinc-500 font-mono text-[10px]">
            Precision-built by{' '}
            <a
              href="https://codewrks.co.uk"
              target="_blank"
              rel="noopener noreferrer"
              className="text-zinc-300 hover:text-white underline decoration-zinc-700"
            >
              &gt; codewrks_
            </a>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-11 border-b border-[#232730] bg-[#0E1014] px-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-xs font-medium text-zinc-200">
              {NAV_ITEMS.find((n) => n.id === tab)?.label}
            </span>
            {summary && (
              <span className="font-mono text-[11px] text-zinc-500 truncate hidden sm:inline">
                {summary.sessionId} · {summary.transport}
                {summary.protocolVersion ? ` · MCP ${summary.protocolVersion}` : ''}
                {summary.serverName ? ` · ${summary.serverName}` : ''}
              </span>
            )}
          </div>
          {summary && (
            <div className="flex items-center gap-2.5 font-mono text-[11px]">
              <span
                className={`px-2 py-0.5 rounded border ${
                  summary.capturePayloads
                    ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                    : 'bg-[#161920] text-zinc-400 border-[#272B35]'
                }`}
              >
                {summary.capturePayloads ? 'Payloads: Opt-In' : 'Metadata-Only'}
              </span>
              <span className="px-2 py-0.5 rounded bg-[#161920] text-zinc-300 border border-[#272B35]">
                Ctx ~{summary.estimatedContextPercent.toFixed(1)}%
              </span>
            </div>
          )}
        </header>

        <main className="flex-1 p-4 overflow-y-auto">
          {!snapshot ? (
            <div className="py-16 text-center text-xs text-zinc-500 font-mono">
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
