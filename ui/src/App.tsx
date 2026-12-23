import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CodewrksLogo } from './components/CodewrksLogo';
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

interface NavItem {
  id: NavTab;
  label: string;
  group: 'Observability' | 'Inspection' | 'System';
  keyHint: string;
  icon: React.ReactNode;
}

const iconClass = 'size-4 shrink-0 opacity-80';

const NAV_ITEMS: ReadonlyArray<NavItem> = [
  {
    id: 'overview',
    label: 'Overview',
    group: 'Observability',
    keyHint: '1',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={iconClass}>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    ),
  },
  {
    id: 'traffic',
    label: 'Live Traffic',
    group: 'Observability',
    keyHint: '2',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={iconClass}>
        <path d="M4 7h16M4 12h16M4 17h10" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'tokens',
    label: 'Token Inspector',
    group: 'Observability',
    keyHint: '3',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={iconClass}>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7.5v5l3.2 2" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'performance',
    label: 'Performance',
    group: 'Observability',
    keyHint: '4',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={iconClass}>
        <path d="M3 17l5-5 4 3 8-9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    id: 'tools',
    label: 'Tools',
    group: 'Inspection',
    keyHint: '5',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={iconClass}>
        <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2-2 1.5-3.5z" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    id: 'errors',
    label: 'Errors',
    group: 'Inspection',
    keyHint: '6',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={iconClass}>
        <path d="M12 4L3 20h18L12 4z" strokeLinejoin="round" />
        <path d="M12 10v4M12 17h.01" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'sessions',
    label: 'Sessions',
    group: 'System',
    keyHint: '7',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={iconClass}>
        <rect x="3.5" y="5" width="17" height="14" rx="2" />
        <path d="M7.5 10l2.5 2-2.5 2M12.5 14h4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    id: 'settings',
    label: 'Settings',
    group: 'System',
    keyHint: '8',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={iconClass}>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4L18 18M18 6l-1.6 1.6M7.6 16.4L6 18" strokeLinecap="round" />
      </svg>
    ),
  },
];

const NAV_GROUPS: ReadonlyArray<NavItem['group']> = ['Observability', 'Inspection', 'System'];

function getInitialToken(): string {
  const params = new URLSearchParams(window.location.search);
  const q = params.get('token');
  if (q) {
    sessionStorage.setItem('cw_trace_token', q);
    params.delete('token');
    const cleanSearch = params.toString();
    const cleanUrl = window.location.pathname + (cleanSearch ? `?${cleanSearch}` : '') + window.location.hash;
    window.history.replaceState(null, '', cleanUrl);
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
  const [cookieAuthed, setCookieAuthed] = useState<boolean>(false);
  const [authChecked, setAuthChecked] = useState<boolean>(false);
  const [serverStopped, setServerStopped] = useState<boolean>(false);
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

  const buildAuthHeaders = useCallback(
    (tok: string, extra?: Record<string, string>): Record<string, string> => ({
      'X-Requested-With': 'codewrks-trace',
      ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
      ...extra,
    }),
    [],
  );

  const fetchSnapshot = useCallback(
    async (tok: string) => {
      const res = await fetch('/api/snapshot', {
        credentials: 'same-origin',
        headers: buildAuthHeaders(tok),
      });
      if (res.status === 401 || res.status === 403) {
        throw new Error('Unauthorized: session authentication required');
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as SessionSnapshot;
      setSnapshot(data);
      if (!tok) setCookieAuthed(true);
      setAuthError(null);
    },
    [buildAuthHeaders],
  );

  useEffect(() => {
    if (serverStopped) return;
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | undefined;

    const connect = async () => {
      try {
        await fetchSnapshot(token);
        if (!cancelled) setAuthChecked(true);
      } catch (err) {
        if (!cancelled) {
          setAuthChecked(true);
          if (token) {
            setAuthError(err instanceof Error ? err.message : 'Authentication failed');
          }
        }
        return;
      }

      if (cancelled) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsQuery = token ? `?token=${encodeURIComponent(token)}` : '';
      ws = new WebSocket(`${proto}//${window.location.host}/ws${wsQuery}`);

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
              repeatedGroups?: SessionSnapshot['repeatedGroups'];
              opportunities: SessionSnapshot['opportunities'];
            };
            setSnapshot((prev) =>
              prev
                ? {
                    ...prev,
                    summary: payload.summary,
                    tools: payload.tools,
                    repeatedGroups: payload.repeatedGroups ?? prev.repeatedGroups,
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
  }, [token, serverStopped, fetchSnapshot]);

  const handleClear = async () => {
    await fetch('/api/clear', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildAuthHeaders(token),
    });
    await fetchSnapshot(token);
  };

  const handleSaveSettings = async (patch: Partial<TraceConfig>) => {
    const res = await fetch('/api/settings', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildAuthHeaders(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const data = (await res.json()) as { snapshot: SessionSnapshot };
      setSnapshot(data.snapshot);
    }
  };

  const handleExportJsonl = () => {
    const q = token ? `?token=${encodeURIComponent(token)}` : '';
    window.open(`/api/export.jsonl${q}`, '_blank', 'noopener');
  };

  const handleShutdown = async () => {
    try {
      await fetch('/api/shutdown', {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildAuthHeaders(token),
      });
    } catch {
      // ignore connection close during shutdown
    }
    setServerStopped(true);
    setConnected(false);
  };

  const handleSelectEvent = (id: string) => {
    setSelectedEventId(id);
    setTab('traffic');
  };

  if (serverStopped) {
    return (
      <div className="min-h-screen cw-bg flex items-center justify-center p-6 font-sans-ui">
        <div className="w-full max-w-md cw-surface border cw-border rounded-lg p-7 space-y-4 text-center">
          <div className="flex justify-center">
            <CodewrksLogo className="size-12" />
          </div>
          <h1 className="text-base font-semibold cw-text">CODEWRKS Trace Stopped</h1>
          <p className="text-xs cw-text-2 leading-relaxed">
            The local demo server has shut down cleanly. Double-click{' '}
            <span className="font-medium cw-text">CODEWRKS Trace.app</span> on your Desktop whenever
            you want to start a fresh session.
          </p>
        </div>
      </div>
    );
  }

  if (!authChecked && !snapshot) {
    return (
      <div className="min-h-screen cw-bg flex items-center justify-center p-6 font-sans-ui">
        <div className="text-xs cw-text-muted">Connecting to CODEWRKS Trace...</div>
      </div>
    );
  }

  if ((!token && !cookieAuthed) || authError) {
    return (
      <div className="min-h-screen cw-bg flex items-center justify-center p-6 font-sans-ui">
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
          className="w-full max-w-md cw-surface border cw-border rounded-lg p-7 space-y-5"
        >
          <div className="flex items-center gap-3.5">
            <CodewrksLogo className="size-12 shrink-0" />
            <div>
              <div className="text-[17px] font-semibold tracking-tight cw-text">
                CODEWRKS Trace
              </div>
              <div className="text-xs cw-text-2 mt-0.5">
                Local MCP Observability &amp; Context Intelligence
              </div>
            </div>
          </div>
          <div className="border-t cw-border pt-4">
            <h1 className="text-sm font-semibold cw-text">
              Session Authentication Required
            </h1>
            <p className="text-xs cw-text-2 mt-1 leading-relaxed">
              Enter the 256-bit per-session access token printed to stderr when starting{' '}
              <code className="font-mono cw-text">codewrks-trace</code>.
            </p>
          </div>
          {authError && (
            <div className="text-xs text-rose-500 bg-rose-500/10 border border-rose-500/25 rounded-md px-3 py-2">
              {authError}
            </div>
          )}
          <input
            type="password"
            aria-label="Session access token"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="Paste 64-character hex session token"
            className="w-full cw-bg border cw-border-strong rounded-md px-3.5 py-2.5 text-xs font-mono cw-text focus:outline-none focus:border-zinc-500"
          />
          <button
            type="submit"
            className="w-full py-2.5 rounded-md cw-btn-primary text-xs font-semibold hover:opacity-90 transition-opacity"
          >
            Connect to Local Session
          </button>
        </form>
      </div>
    );
  }

  const summary = snapshot?.summary;
  const activeNav = NAV_ITEMS.find((n) => n.id === tab);

  return (
    <div className="min-h-screen cw-bg cw-text flex font-sans-ui">
      {/* Architectural Sans-Serif Sidebar */}
      <aside className="w-64 shrink-0 cw-sidebar border-r cw-border flex flex-col justify-between">
        <div>
          {/* Prominent Brand Header — Transparent Monolith + Clear Sans Title */}
          <div className="px-4 py-4 border-b cw-border flex items-center gap-3">
            <CodewrksLogo className="size-11 shrink-0" />
            <div className="min-w-0">
              <div className="text-[15px] font-semibold tracking-tight cw-text leading-tight whitespace-nowrap">
                CODEWRKS Trace
              </div>
              <div className="text-[11.5px] cw-text-2 mt-0.5 flex items-center gap-1.5">
                <span>MCP Observability</span>
                <span className="cw-text-muted">·</span>
                <span className="tabular-nums cw-text-muted">v0.2.0</span>
              </div>
            </div>
          </div>

          {/* Grouped Sans-Serif Navigation */}
          <nav className="px-3 py-3 space-y-4" aria-label="Primary">
            {NAV_GROUPS.map((group) => {
              const items = NAV_ITEMS.filter((i) => i.group === group);
              return (
                <div key={group}>
                  <div className="px-2.5 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider cw-text-muted">
                    {group}
                  </div>
                  <div className="space-y-0.5">
                    {items.map((item) => {
                      const active = tab === item.id;
                      const errorCount =
                        item.id === 'errors' && summary ? summary.totalErrors : 0;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setTab(item.id)}
                          aria-current={active ? 'page' : undefined}
                          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-[13px] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-zinc-500 ${
                            active
                              ? 'cw-selected cw-text font-medium border cw-border-strong'
                              : 'cw-text-2 hover:cw-text hover:cw-elevated border border-transparent'
                          }`}
                        >
                          <span className="flex items-center gap-2.5">
                            {item.icon}
                            <span>{item.label}</span>
                          </span>
                          <span className="flex items-center gap-1.5">
                            {errorCount > 0 && (
                              <span className="tabular-nums text-[11px] font-medium px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-500 border border-rose-500/25">
                                {errorCount}
                              </span>
                            )}
                            <span className="text-[11px] tabular-nums cw-text-muted">
                              {item.keyHint}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>
        </div>

        {/* Bottom Session Telemetry & CODEWRKS Signature */}
        <div className="p-3.5 border-t cw-border space-y-3 text-xs">
          {summary && (
            <div className="cw-surface border cw-border rounded-md p-3 space-y-2">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="cw-text-2">Session vs Budget</span>
                <span className="font-medium tabular-nums cw-text">
                  {summary.estimatedContextPercent.toFixed(1)}%
                </span>
              </div>
              <div className="h-1.5 w-full cw-elevated rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(2, summary.estimatedContextPercent))}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] cw-text-muted pt-0.5">
                <span>Ring Buffer</span>
                <span className="tabular-nums">
                  {summary.storedEvents} / {summary.maxEvents}
                </span>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs cw-text-2">
              <span
                className={`size-2 rounded-full ${
                  connected ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              <span className="font-medium">{connected ? 'Loopback Live' : 'Reconnecting'}</span>
            </div>
            <span className="text-[11px] font-mono cw-text-muted">127.0.0.1</span>
          </div>

          <div className="cw-text-muted text-[11px] pt-0.5 border-t cw-border">
            Precision-built by{' '}
            <a
              href="https://codewrks.co.uk"
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono cw-text-2 hover:cw-text underline decoration-zinc-500/40"
            >
              &gt; codewrks_
            </a>
          </div>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 border-b cw-border cw-surface px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-xs font-medium cw-text-muted hidden sm:inline">
              CODEWRKS Trace
            </span>
            <span className="cw-text-muted hidden sm:inline">/</span>
            <h1 className="text-[15px] font-semibold tracking-tight cw-text">
              {activeNav?.label}
            </h1>
            {summary && (
              <div className="hidden md:flex items-center gap-2 ml-2 pl-3 border-l cw-border text-xs cw-text-2 truncate">
                {summary.serverName && (
                  <span className="font-medium cw-text">{summary.serverName}</span>
                )}
                <span>·</span>
                <span className="uppercase text-[11px] tracking-wide">{summary.transport}</span>
                {summary.protocolVersion && (
                  <>
                    <span>·</span>
                    <span className="tabular-nums">MCP {summary.protocolVersion}</span>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 text-xs">
            {snapshot?.sessionMode === 'demo' ? (
              <span className="px-2.5 py-1 rounded-md font-semibold border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400" title="This session shows built-in synthetic data, not real MCP traffic">
                DEMO · SYNTHETIC DATA
              </span>
            ) : snapshot ? (
              <span className="px-2.5 py-1 rounded-md font-semibold border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" title="Real traffic from a wrapped MCP server">
                LIVE
              </span>
            ) : null}
            {summary && (
              <>
                <span
                  className={`px-2.5 py-1 rounded-md font-medium border ${
                    summary.capturePayloads
                      ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25'
                      : 'cw-elevated cw-text-2 cw-border'
                  }`}
                >
                  {summary.capturePayloads ? 'Payloads: Opt-In' : 'Metadata-Only'}
                </span>
                <span className="px-2.5 py-1 rounded-md cw-elevated cw-text-2 border cw-border tabular-nums hidden sm:inline-block">
                  Budget: {Math.round(summary.contextWindowTokens / 1024)}K ({summary.estimatedContextPercent.toFixed(1)}%)
                </span>
              </>
            )}
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="px-3 py-1 rounded-md cw-elevated cw-text font-medium border cw-border hover:cw-border-strong transition-colors"
            >
              {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
            </button>
            {snapshot?.canShutdown && (
              <button
                type="button"
                onClick={handleShutdown}
                className="px-3 py-1 rounded-md cw-elevated text-rose-600 dark:text-rose-400 font-medium border cw-border hover:border-rose-500/50 transition-colors"
              >
                {snapshot?.sessionMode === 'demo' ? 'Stop Demo' : 'Stop Trace'}
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-6 overflow-y-auto">
          {!snapshot ? (
            <div className="py-20 text-center text-sm cw-text-muted">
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
              {tab === 'tokens' && (
                <TokenInspectorView snapshot={snapshot} onSelectEvent={handleSelectEvent} />
              )}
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
