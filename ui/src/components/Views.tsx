import React, { useEffect, useMemo, useState } from 'react';
import type {
  ContextOpportunity,
  EventStatus,
  RepeatedRequestGroup,
  SessionSnapshot,
  TraceConfig,
  TraceEvent,
} from '../types';
import { JsonTree } from './JsonTree';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatMs(ms: number | undefined): string {
  if (ms === undefined) return '—';
  if (ms < 1) return `${ms.toFixed(2)} ms`;
  if (ms < 1000) return `${ms.toFixed(1)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toISOString().slice(11, 23);
  } catch {
    return iso;
  }
}

const STATUS_LABELS: Record<EventStatus, string> = {
  ok: 'OK',
  pending: 'Pending',
  input_required: 'Input Required',
  tool_error: 'Tool Error',
  protocol_error: 'Protocol Error',
  transport_error: 'Transport Error',
  cancelled: 'Cancelled',
};

export const StatusBadge: React.FC<{ status: EventStatus }> = ({ status }) => {
  const styles: Record<EventStatus, string> = {
    ok: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/25',
    pending: 'text-sky-600 dark:text-sky-400 bg-sky-500/10 border-sky-500/25',
    input_required: 'text-sky-600 dark:text-sky-300 bg-sky-500/10 border-sky-500/25',
    tool_error: 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/25',
    protocol_error: 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/25',
    transport_error: 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/25',
    cancelled: 'cw-text-2 cw-elevated cw-border',
  };
  const dotStyles: Record<EventStatus, string> = {
    ok: 'bg-emerald-500',
    pending: 'bg-sky-500',
    input_required: 'bg-sky-400',
    tool_error: 'bg-amber-500',
    protocol_error: 'bg-rose-500',
    transport_error: 'bg-rose-500',
    cancelled: 'bg-zinc-400',
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium border ${styles[status]}`}
    >
      <span className={`size-1.5 rounded-full ${dotStyles[status]}`} />
      <span>{STATUS_LABELS[status]}</span>
    </span>
  );
};

/* -------------------------------------------------------------------------- */
/* 1. OVERVIEW                                                                */
/* -------------------------------------------------------------------------- */

export const OverviewView: React.FC<{
  snapshot: SessionSnapshot;
  onSelectEvent: (id: string) => void;
}> = ({ snapshot, onSelectEvent }) => {
  const { summary, events, opportunities } = snapshot;

  const largestResponses = useMemo(
    () =>
      [...events]
        .filter((e) => e.responseBytes > 0)
        .sort((a, b) => b.responseBytes - a.responseBytes)
        .slice(0, 6),
    [events],
  );

  const recentEvents = useMemo(() => [...events].reverse().slice(0, 12), [events]);

  const chartEvents = useMemo(() => events.slice(-28), [events]);
  const maxChartTokens = useMemo(
    () =>
      Math.max(
        1,
        ...chartEvents.map((e) => e.estimatedInputTokens + e.estimatedOutputTokens),
      ),
    [chartEvents],
  );

  const win = Math.max(1, summary.contextWindowTokens);
  const schemaPct = Math.min(100, (summary.estimatedSchemaTokens / win) * 100);
  const execPct = Math.min(100 - schemaPct, (summary.nonSchemaTrafficTokens / win) * 100);
  const pct = Math.min(100, summary.estimatedContextPercent);

  return (
    <div className="space-y-5">
      {/* Unified Hairline Metric Band (Subtle Charcoal Hairlines) */}
      <div className="cw-surface border cw-border rounded-lg grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 md:divide-x cw-divide overflow-hidden">
        <MetricCell
          label="Active Connections"
          value={String(summary.activeConnections)}
          sub={`${summary.inFlightRequests} in-flight`}
        />
        <MetricCell
          label="Total Requests"
          value={summary.totalRequests.toLocaleString()}
          sub={`${summary.totalNotifications} notifications`}
        />
        <MetricCell
          label="Observed MCP Traffic"
          value={`~${summary.observedTrafficTokens.toLocaleString()}`}
          sub={`In ~${summary.estimatedInputTokens.toLocaleString()} · Out ~${summary.estimatedOutputTokens.toLocaleString()}`}
        />
        <MetricCell
          label="Avg / p95 Latency"
          value={formatMs(summary.avgLatencyMs)}
          sub={`p95 ${formatMs(summary.p95LatencyMs)}`}
        />
        <MetricCell
          label="Error Rate"
          value={`${summary.errorRate.toFixed(1)}%`}
          sub={`${summary.totalErrors} ${summary.totalErrors === 1 ? 'error' : 'errors'}`}
          accent={summary.totalErrors > 0 ? 'rose' : 'emerald'}
        />
        <MetricCell
          label="Measured Payload"
          value={formatBytes(summary.totalMeasuredBytes)}
          sub={`${summary.storedEvents} / ${summary.maxEvents} events`}
        />
      </div>

      {/* Deduplicated Session Token Accounting vs Configured Budget + Event Distribution */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 cw-surface border cw-border rounded-lg p-5 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold cw-text">
                  Cumulative Session vs Configured Context Budget
                </h2>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-md cw-elevated cw-text-2 border cw-border">
                  Estimate · Not Live Model Context Occupancy
                </span>
              </div>
              <div className="text-sm font-semibold tabular-nums cw-text">
                ~{summary.estimatedTotalTokens.toLocaleString()}{' '}
                <span className="font-normal cw-text-2">
                  / {summary.contextWindowTokens.toLocaleString()} budget ({pct.toFixed(1)}%)
                </span>
              </div>
            </div>

            {/* Segmented Progress Bar (Schemas counted once + Non-Discovery Traffic) */}
            <div className="w-full h-2.5 cw-elevated rounded-full overflow-hidden border cw-border flex">
              {schemaPct > 0 && (
                <div
                  className="h-full bg-sky-500 transition-all duration-300"
                  style={{ width: `${Math.max(1, schemaPct)}%` }}
                  title="Advertised Schema Footprint (counted once)"
                />
              )}
              {execPct > 0 && (
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${Math.max(1, execPct)}%` }}
                  title="Execution Traffic (excl. tools/list discovery)"
                />
              )}
            </div>
          </div>

          <div className="mt-4 pt-3 border-t cw-hairline grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="flex items-start gap-2">
              <span className="size-2 rounded-full bg-sky-500 mt-1 shrink-0" />
              <div>
                <div className="cw-text-2">Advertised Schemas</div>
                <div className="font-semibold tabular-nums cw-text">
                  ~{summary.estimatedSchemaTokens.toLocaleString()} tok
                </div>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <span className="size-2 rounded-full bg-emerald-500 mt-1 shrink-0" />
              <div>
                <div className="cw-text-2">Execution Traffic</div>
                <div className="font-semibold tabular-nums cw-text">
                  ~{summary.nonSchemaTrafficTokens.toLocaleString()} tok
                </div>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <span className="size-2 rounded-full bg-zinc-400 mt-1 shrink-0" />
              <div>
                <div className="cw-text-2">Observed Wire Total</div>
                <div className="font-semibold tabular-nums cw-text">
                  ~{summary.observedTrafficTokens.toLocaleString()} tok
                </div>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <span className="size-2 rounded-full bg-amber-500 mt-1 shrink-0" />
              <div>
                <div className="cw-text-2">Potentially Avoidable</div>
                <div className="font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                  ~{summary.potentialAvoidableTokens.toLocaleString()} tok
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Recent Event Token Footprint Spark-Bars */}
        <div className="xl:col-span-5 cw-surface border cw-border rounded-lg p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-sm font-semibold cw-text">Event Token Distribution</h2>
              <p className="text-xs cw-text-2 mt-0.5">Recent {chartEvents.length} protocol frames</p>
            </div>
            <span className="text-xs tabular-nums cw-text-muted">
              Peak ~{maxChartTokens.toLocaleString()} tok
            </span>
          </div>

          {chartEvents.length === 0 ? (
            <div className="h-20 flex items-center justify-center text-xs cw-text-muted">
              No events captured yet
            </div>
          ) : (
            <div className="h-20 flex items-end gap-1 pt-2">
              {chartEvents.map((ev) => {
                const tok = ev.estimatedInputTokens + ev.estimatedOutputTokens;
                const heightPct = Math.max(10, Math.round((tok / maxChartTokens) * 100));
                const barTone =
                  ev.status === 'tool_error' ||
                  ev.status === 'protocol_error' ||
                  ev.status === 'transport_error'
                    ? 'bg-rose-500'
                    : ev.isSlowTool
                      ? 'bg-amber-500'
                      : 'bg-zinc-500/80 dark:bg-zinc-400/80 hover:bg-emerald-500';
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onSelectEvent(ev.id)}
                    title={`${ev.toolName ?? ev.method}: ~${tok} est. tokens (${formatMs(ev.durationMs)})`}
                    aria-label={`Inspect ${ev.toolName ?? ev.method}`}
                    className="flex-1 h-full flex items-end group focus:outline-none"
                  >
                    <span
                      className={`w-full rounded-t-sm transition-all ${barTone}`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Largest Responses + Live Activity Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="cw-surface border cw-border rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b cw-hairline flex items-center justify-between">
            <h3 className="text-sm font-semibold cw-text">Largest Responses</h3>
            <span className="text-xs cw-text-muted">Measured payload bytes</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b cw-hairline text-xs font-medium cw-text-2 cw-sidebar">
                  <th className="py-2.5 px-4 font-medium">Method / Tool</th>
                  <th className="py-2.5 px-4 font-medium text-right">Bytes</th>
                  <th className="py-2.5 px-4 font-medium text-right">Est. Tokens</th>
                  <th className="py-2.5 px-4 font-medium text-right">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y cw-divide text-xs">
                {largestResponses.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center cw-text-muted">
                      No responses recorded yet.
                    </td>
                  </tr>
                ) : (
                  largestResponses.map((ev) => (
                    <tr
                      key={ev.id}
                      onClick={() => onSelectEvent(ev.id)}
                      className="hover:cw-elevated cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-4 font-mono cw-text truncate max-w-[220px]">
                        {ev.toolName ? `${ev.method} · ${ev.toolName}` : ev.method}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums cw-text-2">
                        {formatBytes(ev.responseBytes)}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums cw-text-2">
                        ~{ev.estimatedOutputTokens.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums cw-text-muted">
                        {formatMs(ev.durationMs)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="cw-surface border cw-border rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b cw-hairline flex items-center justify-between">
            <h3 className="text-sm font-semibold cw-text">Live Activity Timeline</h3>
            <span className="text-xs tabular-nums cw-text-muted">Latest {recentEvents.length}</span>
          </div>
          <div className="divide-y cw-divide max-h-[290px] overflow-y-auto">
            {recentEvents.length === 0 ? (
              <div className="py-10 text-center text-xs cw-text-muted">
                Waiting for MCP traffic...
              </div>
            ) : (
              recentEvents.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => onSelectEvent(ev.id)}
                  className="w-full text-left px-4 py-2.5 hover:cw-elevated flex items-center justify-between gap-3 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="tabular-nums text-xs cw-text-muted shrink-0">
                      {formatTime(ev.timestampIso)}
                    </span>
                    <StatusBadge status={ev.status} />
                    <span className="font-mono text-xs cw-text truncate">
                      {ev.toolName ? `${ev.method} → ${ev.toolName}` : ev.method}
                    </span>
                  </div>
                  <div className="tabular-nums text-xs cw-text-2 shrink-0 flex items-center gap-3.5">
                    <span>{formatMs(ev.durationMs)}</span>
                    <span className="cw-text-muted">{formatBytes(ev.requestBytes + ev.responseBytes)}</span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {opportunities.length > 0 && (
        <div className="cw-surface border cw-border rounded-lg p-5">
          <h3 className="text-sm font-semibold cw-text mb-3">
            Context &amp; Performance Optimization Signals
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {opportunities.slice(0, 4).map((opp) => (
              <OpportunityRow key={opp.id} opp={opp} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

const MetricCell: React.FC<{
  label: string;
  value: string;
  sub: string;
  accent?: 'emerald' | 'rose' | 'amber';
}> = ({ label, value, sub, accent }) => {
  const valColor =
    accent === 'rose'
      ? 'text-rose-600 dark:text-rose-400'
      : accent === 'emerald'
        ? 'text-emerald-600 dark:text-emerald-400'
        : accent === 'amber'
          ? 'text-amber-600 dark:text-amber-400'
          : 'cw-text';
  return (
    <div className="px-4 py-3.5">
      <div className="text-xs font-medium cw-text-2 truncate">{label}</div>
      <div className={`text-[20px] font-semibold tracking-tight tabular-nums mt-1 ${valColor}`}>
        {value}
      </div>
      <div className="text-[11.5px] tabular-nums cw-text-muted mt-0.5 truncate">{sub}</div>
    </div>
  );
};

const OpportunityRow: React.FC<{ opp: ContextOpportunity }> = ({ opp }) => {
  const dot =
    opp.severity === 'critical'
      ? 'bg-rose-500'
      : opp.severity === 'warning'
        ? 'bg-amber-500'
        : 'bg-sky-500';
  return (
    <div className="flex items-start gap-3 text-xs cw-sidebar border cw-border rounded-md px-3.5 py-2.5">
      <span className={`size-2 rounded-full mt-1 shrink-0 ${dot}`} />
      <div className="min-w-0">
        <div className="cw-text font-semibold">{opp.title}</div>
        <div className="cw-text-2 text-xs mt-0.5 leading-relaxed">{opp.detail}</div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. LIVE TRAFFIC (SPLIT-PANE)                                               */
/* -------------------------------------------------------------------------- */

export const LiveTrafficView: React.FC<{
  events: TraceEvent[];
  selectedId: string | null;
  onSelectId: (id: string) => void;
  paused: boolean;
  onTogglePause: () => void;
  onClear: () => void;
}> = ({ events, selectedId, onSelectId, paused, onTogglePause, onClear }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'seq_desc' | 'duration_desc' | 'bytes_desc' | 'tokens_desc'>('seq_desc');
  const [detailTab, setDetailTab] = useState<'tree' | 'raw' | 'timing' | 'tokens'>('tree');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopyJson = (key: string, value: unknown) => {
    try {
      navigator.clipboard?.writeText(JSON.stringify(value, null, 2));
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = events.filter((ev) => {
      if (statusFilter !== 'all' && ev.status !== statusFilter) return false;
      if (!q) return true;
      return (
        ev.method.toLowerCase().includes(q) ||
        (ev.toolName?.toLowerCase().includes(q) ?? false) ||
        (ev.errorMessage?.toLowerCase().includes(q) ?? false) ||
        String(ev.jsonRpcId ?? '').includes(q)
      );
    });

    list.sort((a, b) => {
      if (sortBy === 'duration_desc') return (b.durationMs ?? -1) - (a.durationMs ?? -1);
      if (sortBy === 'bytes_desc') return b.requestBytes + b.responseBytes - (a.requestBytes + a.responseBytes);
      if (sortBy === 'tokens_desc') {
        return (
          b.estimatedInputTokens +
          b.estimatedOutputTokens -
          (a.estimatedInputTokens + a.estimatedOutputTokens)
        );
      }
      return b.seq - a.seq;
    });
    return list;
  }, [events, search, statusFilter, sortBy]);

  const selectedEvent = useMemo(
    () => filtered.find((e) => e.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (filtered.length === 0) return;

      const idx = selectedEvent ? filtered.findIndex((x) => x.id === selectedEvent.id) : -1;
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        const next = filtered[Math.min(filtered.length - 1, idx + 1)];
        if (next) onSelectId(next.id);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        const prev = filtered[Math.max(0, idx - 1)];
        if (prev) onSelectId(prev.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filtered, selectedEvent, onSelectId]);

  const TAB_NAMES: Record<typeof detailTab, string> = {
    tree: 'tree',
    raw: 'raw',
    timing: 'timing',
    tokens: 'tokens',
  };

  return (
    <div className="flex flex-col h-[calc(100vh-124px)] min-h-[540px] gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 cw-surface border cw-border rounded-lg px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            aria-label="Filter traffic"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search method, tool, request ID..."
            className="cw-bg border cw-border-strong rounded-md px-3 py-1.5 text-xs cw-text placeholder:cw-text-muted w-64 focus:outline-none focus:border-zinc-500"
          />
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="cw-bg border cw-border-strong rounded-md px-2.5 py-1.5 text-xs cw-text focus:outline-none"
          >
            <option value="all">All statuses</option>
            <option value="ok">OK</option>
            <option value="pending">Pending</option>
            <option value="input_required">Input Required</option>
            <option value="tool_error">Tool Error</option>
            <option value="protocol_error">Protocol Error</option>
            <option value="transport_error">Transport Error</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <select
            aria-label="Sort traffic"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="cw-bg border cw-border-strong rounded-md px-2.5 py-1.5 text-xs cw-text focus:outline-none"
          >
            <option value="seq_desc">Newest first</option>
            <option value="duration_desc">Slowest first</option>
            <option value="bytes_desc">Largest bytes</option>
            <option value="tokens_desc">Most est. tokens</option>
          </select>
          {(search.trim() !== '' || statusFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setStatusFilter('all');
              }}
              className="px-2.5 py-1.5 rounded-md text-xs font-medium cw-text-2 hover:cw-text border cw-border"
            >
              Reset filters
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <span className="text-xs cw-text-muted hidden sm:inline">
            Use ↑/↓ or j/k to navigate
          </span>
          <button
            type="button"
            onClick={onTogglePause}
            className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
              paused
                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
                : 'cw-elevated cw-text cw-border-strong hover:opacity-90'
            }`}
          >
            {paused ? 'Paused' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={onClear}
            className="px-3 py-1.5 rounded-md text-xs font-medium cw-elevated cw-text-2 border cw-border-strong hover:border-rose-500/50 hover:text-rose-500 transition-colors"
          >
            Clear
          </button>
        </div>
      </div>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-0">
        <div className="lg:col-span-7 cw-surface border cw-border rounded-lg overflow-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 cw-sidebar z-10 border-b cw-hairline">
              <tr className="text-xs font-medium cw-text-2">
                <th className="py-2.5 px-3 font-medium">Time</th>
                <th className="py-2.5 px-3 font-medium">Method</th>
                <th className="py-2.5 px-3 font-medium">Tool / Target</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Duration</th>
                <th className="py-2.5 px-3 font-medium text-right">Size</th>
                <th className="py-2.5 px-3 font-medium text-right">Est. Tokens</th>
              </tr>
            </thead>
            <tbody className="divide-y cw-divide text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-14 text-center cw-text-muted">
                    No matching MCP events.
                  </td>
                </tr>
              ) : (
                filtered.map((ev) => {
                  const isSelected = selectedEvent?.id === ev.id;
                  const totalBytes = ev.requestBytes + ev.responseBytes;
                  const totalTokens = ev.estimatedInputTokens + ev.estimatedOutputTokens;
                  return (
                    <tr
                      key={ev.id}
                      aria-selected={isSelected}
                      onClick={() => onSelectId(ev.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'cw-selected' : 'hover:cw-elevated'
                      }`}
                    >
                      <td className="py-2.5 px-3 tabular-nums cw-text-muted whitespace-nowrap">
                        {formatTime(ev.timestampIso)}
                      </td>
                      <td className="py-2.5 px-3 font-mono cw-text whitespace-nowrap">
                        {ev.method}
                      </td>
                      <td className="py-2.5 px-3 font-mono cw-text-2 truncate max-w-[150px]">
                        {ev.toolName ?? ev.resourceUri ?? ev.promptName ?? '—'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <StatusBadge status={ev.status} />
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums cw-text whitespace-nowrap">
                        {formatMs(ev.durationMs)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums cw-text-2 whitespace-nowrap">
                        {formatBytes(totalBytes)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums cw-text-2 whitespace-nowrap">
                        ~{totalTokens}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="lg:col-span-5 cw-surface border cw-border rounded-lg flex flex-col min-h-0 overflow-hidden">
          {!selectedEvent ? (
            <div className="flex-1 flex items-center justify-center text-xs cw-text-muted">
              Select an event to inspect details.
            </div>
          ) : (
            <>
              <div className="px-4 py-3 border-b cw-hairline flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono text-xs font-semibold cw-text truncate">
                    {selectedEvent.method}
                    {selectedEvent.toolName ? ` · ${selectedEvent.toolName}` : ''}
                  </div>
                  <div className="text-xs cw-text-muted mt-0.5 tabular-nums">
                    Seq #{selectedEvent.seq} · ID {String(selectedEvent.jsonRpcId ?? 'none')} ·{' '}
                    {selectedEvent.transport}
                    {selectedEvent.protocolVersionHint ? ` · ${selectedEvent.protocolVersionHint}` : ''}
                  </div>
                </div>
                <StatusBadge status={selectedEvent.status} />
              </div>

              <div className="px-4 py-2.5 border-b cw-hairline cw-sidebar grid grid-cols-2 gap-x-5 gap-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="cw-text-muted">Duration</span>
                  <span className="font-medium tabular-nums cw-text">{formatMs(selectedEvent.durationMs)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="cw-text-muted">Payload</span>
                  <span className="font-medium tabular-nums cw-text">
                    {formatBytes(selectedEvent.requestBytes + selectedEvent.responseBytes)}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="cw-text-muted">Est. Tokens</span>
                  <span className="font-medium tabular-nums cw-text">
                    ~{selectedEvent.estimatedInputTokens + selectedEvent.estimatedOutputTokens}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="cw-text-muted">Timestamp</span>
                  <span className="tabular-nums cw-text-2">{formatTime(selectedEvent.timestampIso)}</span>
                </div>
              </div>

              <div className="flex border-b cw-hairline px-3 cw-surface">
                {(['tree', 'raw', 'timing', 'tokens'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setDetailTab(tab)}
                    className={`px-3 py-2 text-xs font-medium capitalize border-b-2 transition-colors ${
                      detailTab === tab
                        ? 'border-current cw-text'
                        : 'border-transparent cw-text-muted hover:cw-text'
                    }`}
                  >
                    {TAB_NAMES[tab]}
                  </button>
                ))}
              </div>

              <div className="flex-1 overflow-auto p-4 space-y-3.5 text-xs">
                {selectedEvent.errorMessage && (
                  <div className="bg-rose-500/10 border border-rose-500/25 rounded-md p-3 text-xs text-rose-500">
                    <div className="font-semibold">
                      Error {selectedEvent.errorCode !== undefined ? `(${selectedEvent.errorCode})` : ''}
                    </div>
                    <div className="mt-1 font-mono text-[11.5px] break-words">
                      {selectedEvent.errorMessage}
                    </div>
                  </div>
                )}

                {detailTab === 'tree' && (
                  <div className="space-y-3.5">
                    {!selectedEvent.payloadCaptured ? (
                      <div className="cw-sidebar border cw-border rounded-md p-3.5 cw-text-2 leading-relaxed">
                        Metadata-only mode is active. Enable{' '}
                        <span className="font-medium cw-text">Opt-In Payload Capture</span> in Settings
                        or pass <code className="font-mono cw-text">--capture-payloads</code> to
                        inspect redacted JSON bodies.
                      </div>
                    ) : (
                      <>
                        {selectedEvent.requestPayload !== undefined && (
                          <div>
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="text-xs font-medium cw-text-2">
                                Request Payload (Redacted)
                              </span>
                              <button
                                type="button"
                                aria-label="Copy request JSON"
                                onClick={() => handleCopyJson('req', selectedEvent.requestPayload)}
                                className="text-[11px] font-medium px-2 py-0.5 rounded border cw-border cw-text-2 hover:cw-text"
                              >
                                {copiedKey === 'req' ? 'Copied' : 'Copy'}
                              </button>
                            </div>
                            <div className="cw-bg border cw-border rounded-md p-2.5 overflow-x-auto">
                              <JsonTree data={selectedEvent.requestPayload} />
                            </div>
                          </div>
                        )}
                        {selectedEvent.responsePayload !== undefined && (
                          <div>
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="text-xs font-medium cw-text-2">
                                Response Payload (Redacted)
                              </span>
                              <button
                                type="button"
                                aria-label="Copy response JSON"
                                onClick={() => handleCopyJson('res', selectedEvent.responsePayload)}
                                className="text-[11px] font-medium px-2 py-0.5 rounded border cw-border cw-text-2 hover:cw-text"
                              >
                                {copiedKey === 'res' ? 'Copied' : 'Copy'}
                              </button>
                            </div>
                            <div className="cw-bg border cw-border rounded-md p-2.5 overflow-x-auto">
                              <JsonTree data={selectedEvent.responsePayload} />
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {detailTab === 'raw' && (
                  <pre className="cw-bg border cw-border rounded-md p-3 font-mono text-[11.5px] cw-text-2 overflow-x-auto whitespace-pre-wrap break-all">
                    {JSON.stringify(selectedEvent, null, 2)}
                  </pre>
                )}

                {detailTab === 'timing' && (
                  <div className="space-y-2 text-xs">
                    <DetailRow label="Timestamp (UTC)" value={selectedEvent.timestampIso} />
                    <DetailRow label="Monotonic Start" value={`${selectedEvent.monotonicStartMs.toFixed(3)} ms`} />
                    <DetailRow
                      label="Monotonic End"
                      value={
                        selectedEvent.monotonicEndMs !== undefined
                          ? `${selectedEvent.monotonicEndMs.toFixed(3)} ms`
                          : 'Pending'
                      }
                    />
                    <DetailRow label="Round-Trip Duration" value={formatMs(selectedEvent.durationMs)} />
                    <DetailRow label="Slow Tool Flag" value={selectedEvent.isSlowTool ? 'Yes' : 'No'} />
                    {selectedEvent.cacheTtlMs !== undefined && (
                      <DetailRow
                        label="Cache TTL (2026-07-28)"
                        value={`${selectedEvent.cacheTtlMs} ms (${selectedEvent.cacheScope ?? 'default'})`}
                      />
                    )}
                  </div>
                )}

                {detailTab === 'tokens' && (
                  <div className="space-y-2 text-xs">
                    <DetailRow label="Measured Request Bytes" value={formatBytes(selectedEvent.requestBytes)} />
                    <DetailRow label="Measured Response Bytes" value={formatBytes(selectedEvent.responseBytes)} />
                    <DetailRow label="Estimated Input Tokens" value={`~${selectedEvent.estimatedInputTokens}`} />
                    <DetailRow label="Estimated Output Tokens" value={`~${selectedEvent.estimatedOutputTokens}`} />
                    <DetailRow label="Redacted Fields" value={String(selectedEvent.redactedFieldsCount)} />
                    {selectedEvent.requestFingerprint && (
                      <DetailRow label="Argument Fingerprint" value={`#${selectedEvent.requestFingerprint.slice(0, 8)}`} />
                    )}
                    <DetailRow
                      label="Repeated Request"
                      value={
                        selectedEvent.isRepeatedRequest
                          ? `Yes (occurrence #${selectedEvent.repeatCount ?? 2})`
                          : 'No'
                      }
                    />
                    <div className="pt-2 text-xs cw-text-muted leading-relaxed">
                      Token counts are deterministic estimates (<code className="font-mono">heuristic-bpe-v1</code>),
                      distinct from measured byte sizes.
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

const DetailRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-center justify-between py-2 border-b cw-hairline">
    <span className="cw-text-2">{label}</span>
    <span className="font-medium tabular-nums cw-text">{value}</span>
  </div>
);

/* -------------------------------------------------------------------------- */
/* 3. TOKEN INSPECTOR (SEPARATED ACCOUNTING + CONSOLIDATED REPEAT GROUPS)     */
/* -------------------------------------------------------------------------- */

export const TokenInspectorView: React.FC<{
  snapshot: SessionSnapshot;
  onSelectEvent?: (id: string) => void;
}> = ({ snapshot, onSelectEvent }) => {
  const { summary, tools, events, repeatedGroups, opportunities } = snapshot;
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const toggleGroup = (fp: string) => {
    setExpandedGroups((prev) => ({ ...prev, [fp]: !prev[fp] }));
  };

  const rankedSchemas = useMemo(
    () => [...tools].sort((a, b) => b.estimatedTokens - a.estimatedTokens),
    [tools],
  );
  const maxSchemaTokens = rankedSchemas[0]?.estimatedTokens ?? 1;

  const largestResponses = useMemo(
    () =>
      [...events]
        .filter((e) => e.responseBytes > 0)
        .sort((a, b) => b.estimatedOutputTokens - a.estimatedOutputTokens)
        .slice(0, 10),
    [events],
  );

  return (
    <div className="space-y-5">
      {/* Separated Token Accounting Band (Zero Double Counting) */}
      <div className="cw-surface border cw-border rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b cw-hairline flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold cw-text">AI Context &amp; Token Accounting</h2>
            <p className="text-xs cw-text-2 mt-0.5">
              Advertised schemas are deduplicated from <code className="font-mono">tools/list</code> wire responses.
              Cumulative session traffic is compared against your configured budget—not live LLM context occupancy.
            </p>
          </div>
          <span className="text-[11px] font-medium px-2.5 py-1 rounded-md cw-elevated cw-text-2 border cw-border">
            Deterministic Estimate (~)
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 divide-y md:divide-y-0 md:divide-x cw-divide">
          <MetricCell
            label="Observed Wire Traffic"
            value={`~${summary.observedTrafficTokens.toLocaleString()}`}
            sub={`In ~${summary.estimatedInputTokens.toLocaleString()} · Out ~${summary.estimatedOutputTokens.toLocaleString()}`}
          />
          <MetricCell
            label="Advertised Schemas"
            value={`~${summary.estimatedSchemaTokens.toLocaleString()}`}
            sub={`${tools.length} advertised ${tools.length === 1 ? 'tool' : 'tools'}`}
          />
          <MetricCell
            label="Execution Traffic"
            value={`~${summary.nonSchemaTrafficTokens.toLocaleString()}`}
            sub="Excludes schema discovery"
          />
          <MetricCell
            label="Potentially Avoidable"
            value={`~${summary.potentialAvoidableTokens.toLocaleString()}`}
            sub={`${repeatedGroups.reduce((a, g) => a + g.redundantCalls, 0)} redundant calls`}
            accent={summary.potentialAvoidableTokens > 0 ? 'amber' : undefined}
          />
          <MetricCell
            label="Configured Budget"
            value={`${Math.round(summary.contextWindowTokens / 1024)}K`}
            sub={`~${summary.estimatedTotalTokens.toLocaleString()} deduped (${summary.estimatedContextPercent.toFixed(1)}%)`}
          />
        </div>
      </div>

      <div className="cw-surface border cw-border rounded-lg p-5">
        <h3 className="text-sm font-semibold cw-text mb-3">
          Payload &amp; Context Reduction Opportunities ({opportunities.length})
        </h3>
        {opportunities.length === 0 ? (
          <div className="text-xs cw-text-muted">No context bloat or repetition warnings detected.</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {opportunities.map((opp) => (
              <OpportunityRow key={opp.id} opp={opp} />
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Ranked Schemas */}
        <div className="xl:col-span-5 cw-surface border cw-border rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b cw-hairline flex justify-between items-center">
            <h3 className="text-sm font-semibold cw-text">Most Expensive Tool Schemas</h3>
            <span className="text-xs tabular-nums cw-text-2">
              ~{summary.estimatedSchemaTokens.toLocaleString()} tok
            </span>
          </div>
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b cw-hairline text-xs font-medium cw-text-2 cw-sidebar">
                <th className="py-2.5 px-4 font-medium">Tool</th>
                <th className="py-2.5 px-4 font-medium">Share</th>
                <th className="py-2.5 px-4 font-medium text-right">Bytes</th>
                <th className="py-2.5 px-4 font-medium text-right">Est. Tokens</th>
              </tr>
            </thead>
            <tbody className="divide-y cw-divide text-xs">
              {rankedSchemas.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center cw-text-muted">
                    No tools/list response captured yet.
                  </td>
                </tr>
              ) : (
                rankedSchemas.map((t) => {
                  const share = Math.max(4, Math.round((t.estimatedTokens / maxSchemaTokens) * 100));
                  return (
                    <tr key={t.name} className="hover:cw-elevated">
                      <td className="py-2.5 px-4 font-mono cw-text">{t.name}</td>
                      <td className="py-2.5 px-4 w-24">
                        <div className="h-1.5 w-full cw-elevated rounded-full overflow-hidden">
                          <div className="h-full bg-sky-500" style={{ width: `${share}%` }} />
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums cw-text-2">{formatBytes(t.schemaBytes)}</td>
                      <td className="py-2.5 px-4 text-right tabular-nums font-medium cw-text">
                        ~{t.estimatedTokens.toLocaleString()}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Consolidated Repeated Identical Request Groups */}
        <div className="xl:col-span-7 cw-surface border cw-border rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b cw-hairline flex justify-between items-center">
            <div>
              <h3 className="text-sm font-semibold cw-text">Consolidated Repeated Requests</h3>
              <p className="text-[11px] cw-text-muted mt-0.5">
                Grouped by canonical argument SHA-256 fingerprint (no raw secret retention)
              </p>
            </div>
            <span className="text-xs tabular-nums cw-text-2">
              {repeatedGroups.length} {repeatedGroups.length === 1 ? 'group' : 'groups'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b cw-hairline text-xs font-medium cw-text-2 cw-sidebar">
                  <th className="py-2.5 px-4 font-medium">Method / Tool</th>
                  <th className="py-2.5 px-3 font-medium text-right">Total</th>
                  <th className="py-2.5 px-3 font-medium text-right">Redundant</th>
                  <th className="py-2.5 px-3 font-medium text-right">Est. Tokens</th>
                  <th className="py-2.5 px-4 font-medium text-right">Avoidable</th>
                </tr>
              </thead>
              <tbody className="divide-y cw-divide text-xs">
                {repeatedGroups.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center cw-text-muted">
                      No repeated identical requests detected.
                    </td>
                  </tr>
                ) : (
                  repeatedGroups.map((group: RepeatedRequestGroup) => {
                    const isExpanded = Boolean(expandedGroups[group.fingerprint]);
                    return (
                      <React.Fragment key={group.fingerprint}>
                        <tr
                          onClick={() => toggleGroup(group.fingerprint)}
                          aria-expanded={isExpanded}
                          className="hover:cw-elevated cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2">
                              <span className="cw-text-muted w-3 inline-block select-none">
                                {isExpanded ? '▾' : '▸'}
                              </span>
                              <span className="font-mono cw-text font-medium">
                                {group.toolName ?? group.method}
                              </span>
                              <span className="font-mono text-[11px] px-1.5 py-0.5 rounded cw-elevated cw-text-muted border cw-border">
                                #{group.shortHash}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums cw-text font-medium">
                            {group.totalOccurrences}x
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-amber-600 dark:text-amber-400 font-medium">
                            {group.redundantCalls}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums cw-text-2">
                            ~{group.estimatedTotalTokens.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-amber-600 dark:text-amber-400 font-semibold">
                            ~{group.potentialAvoidableTokens.toLocaleString()}
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="cw-sidebar">
                            <td colSpan={5} className="px-6 py-3">
                              <div className="text-[11px] font-medium cw-text-2 mb-2">
                                Chronological Call History ({group.occurrences.length} occurrences)
                              </div>
                              <div className="divide-y cw-divide border cw-border rounded-md cw-surface overflow-hidden">
                                {group.occurrences.map((occ, idx) => (
                                  <button
                                    key={occ.eventId}
                                    type="button"
                                    onClick={() => onSelectEvent?.(occ.eventId)}
                                    className="w-full text-left px-3 py-1.5 hover:cw-elevated flex items-center justify-between gap-3 text-[11.5px]"
                                  >
                                    <div className="flex items-center gap-2.5">
                                      <span className="font-mono cw-text-muted">Seq #{occ.seq}</span>
                                      <span className="tabular-nums cw-text-2">
                                        {formatTime(occ.timestampIso)}
                                      </span>
                                      <span
                                        className={`text-[10.5px] px-1.5 py-0.5 rounded border ${
                                          idx === 0
                                            ? 'cw-elevated cw-text-2 cw-border'
                                            : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25'
                                        }`}
                                      >
                                        {idx === 0 ? 'Initial' : `Redundant #${idx}`}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-3 tabular-nums cw-text-2">
                                      <span>{formatMs(occ.durationMs)}</span>
                                      <span>{formatBytes(occ.totalBytes)}</span>
                                      <span className="cw-text font-medium">
                                        ~{occ.estimatedTokens.toLocaleString()} tok
                                      </span>
                                    </div>
                                  </button>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="cw-surface border cw-border rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b cw-hairline">
          <h3 className="text-sm font-semibold cw-text">Largest Responses by Estimated Tokens</h3>
        </div>
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b cw-hairline text-xs font-medium cw-text-2 cw-sidebar">
              <th className="py-2.5 px-4 font-medium">Time</th>
              <th className="py-2.5 px-4 font-medium">Method / Tool</th>
              <th className="py-2.5 px-4 font-medium text-right">Bytes</th>
              <th className="py-2.5 px-4 font-medium text-right">Est. Output Tokens</th>
              <th className="py-2.5 px-4 font-medium text-right">% of Configured Budget</th>
            </tr>
          </thead>
          <tbody className="divide-y cw-divide text-xs">
            {largestResponses.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center cw-text-muted">
                  No responses captured yet.
                </td>
              </tr>
            ) : (
              largestResponses.map((ev) => {
                const winPct =
                  summary.contextWindowTokens > 0
                    ? (ev.estimatedOutputTokens / summary.contextWindowTokens) * 100
                    : 0;
                return (
                  <tr key={ev.id} className="hover:cw-elevated">
                    <td className="py-2.5 px-4 tabular-nums cw-text-muted">{formatTime(ev.timestampIso)}</td>
                    <td className="py-2.5 px-4 font-mono cw-text">{ev.toolName ?? ev.method}</td>
                    <td className="py-2.5 px-4 text-right tabular-nums cw-text-2">{formatBytes(ev.responseBytes)}</td>
                    <td className="py-2.5 px-4 text-right tabular-nums font-medium cw-text">
                      ~{ev.estimatedOutputTokens.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums cw-text-2">{winPct.toFixed(2)}%</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 4. PERFORMANCE                                                             */
/* -------------------------------------------------------------------------- */

export const PerformanceView: React.FC<{ snapshot: SessionSnapshot }> = ({ snapshot }) => {
  const { summary, events, tools } = snapshot;
  const slowCalls = useMemo(
    () =>
      [...events]
        .filter((e) => e.durationMs !== undefined)
        .sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0))
        .slice(0, 12),
    [events],
  );
  const maxDur = slowCalls[0]?.durationMs ?? 1;

  return (
    <div className="space-y-5">
      <div className="cw-surface border cw-border rounded-lg grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x cw-divide overflow-hidden">
        <MetricCell label="Average Latency" value={formatMs(summary.avgLatencyMs)} sub="Monotonic round-trip" />
        <MetricCell label="p95 Latency" value={formatMs(summary.p95LatencyMs)} sub="95th percentile" />
        <MetricCell label="Peak Concurrency" value={String(summary.maxConcurrentRequests)} sub={`${summary.inFlightRequests} currently in-flight`} />
        <MetricCell label="Slow Threshold" value={`${snapshot.config.slowToolMs} ms`} sub="Configurable in Settings" />
      </div>

      <div className="cw-surface border cw-border rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b cw-hairline">
          <h3 className="text-sm font-semibold cw-text">Slowest Requests</h3>
        </div>
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b cw-hairline text-xs font-medium cw-text-2 cw-sidebar">
              <th className="py-2.5 px-4 font-medium">Time</th>
              <th className="py-2.5 px-4 font-medium">Method / Tool</th>
              <th className="py-2.5 px-4 font-medium">Status</th>
              <th className="py-2.5 px-4 font-medium">Relative Latency</th>
              <th className="py-2.5 px-4 font-medium text-right">Duration</th>
              <th className="py-2.5 px-4 font-medium text-right">Bytes</th>
            </tr>
          </thead>
          <tbody className="divide-y cw-divide text-xs">
            {slowCalls.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center cw-text-muted">
                  No completed requests yet.
                </td>
              </tr>
            ) : (
              slowCalls.map((ev) => {
                const ratio = Math.max(4, Math.round(((ev.durationMs ?? 0) / maxDur) * 100));
                return (
                  <tr key={ev.id} className="hover:cw-elevated">
                    <td className="py-2.5 px-4 tabular-nums cw-text-muted">{formatTime(ev.timestampIso)}</td>
                    <td className="py-2.5 px-4 font-mono cw-text">{ev.toolName ?? ev.method}</td>
                    <td className="py-2.5 px-4"><StatusBadge status={ev.status} /></td>
                    <td className="py-2.5 px-4 w-32">
                      <div className="h-1.5 w-full cw-elevated rounded-full overflow-hidden">
                        <div
                          className={`h-full ${ev.isSlowTool ? 'bg-amber-500' : 'bg-zinc-400 dark:bg-zinc-300'}`}
                          style={{ width: `${ratio}%` }}
                        />
                      </div>
                    </td>
                    <td className={`py-2.5 px-4 text-right tabular-nums font-medium ${ev.isSlowTool ? 'text-amber-500' : 'cw-text'}`}>
                      {formatMs(ev.durationMs)}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums cw-text-2">
                      {formatBytes(ev.requestBytes + ev.responseBytes)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {tools.length > 0 && (
        <div className="cw-surface border cw-border rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b cw-hairline">
            <h3 className="text-sm font-semibold cw-text">Per-Tool Latency &amp; Call Frequency</h3>
          </div>
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b cw-hairline text-xs font-medium cw-text-2 cw-sidebar">
                <th className="py-2.5 px-4 font-medium">Tool</th>
                <th className="py-2.5 px-4 font-medium text-right">Calls</th>
                <th className="py-2.5 px-4 font-medium text-right">Errors</th>
                <th className="py-2.5 px-4 font-medium text-right">Avg Latency</th>
                <th className="py-2.5 px-4 font-medium text-right">p95 Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y cw-divide text-xs">
              {tools.map((t) => (
                <tr key={t.name} className="hover:cw-elevated">
                  <td className="py-2.5 px-4 font-mono cw-text">{t.name}</td>
                  <td className="py-2.5 px-4 text-right tabular-nums cw-text">{t.callCount}</td>
                  <td className="py-2.5 px-4 text-right tabular-nums cw-text-muted">{t.errorCount}</td>
                  <td className="py-2.5 px-4 text-right tabular-nums cw-text-2">{formatMs(t.avgDurationMs)}</td>
                  <td className="py-2.5 px-4 text-right tabular-nums cw-text-2">{formatMs(t.p95DurationMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 5. TOOLS                                                                   */
/* -------------------------------------------------------------------------- */

export const ToolsView: React.FC<{ snapshot: SessionSnapshot }> = ({ snapshot }) => (
  <div className="cw-surface border cw-border rounded-lg overflow-hidden">
    <div className="px-4 py-3.5 border-b cw-hairline flex justify-between items-center">
      <h3 className="text-sm font-semibold cw-text">Tool Inventory &amp; Execution Summary</h3>
      <span className="text-xs tabular-nums cw-text-muted">{snapshot.tools.length} tools</span>
    </div>
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="border-b cw-hairline text-xs font-medium cw-text-2 cw-sidebar">
            <th className="py-2.5 px-4 font-medium">Tool Name</th>
            <th className="py-2.5 px-4 font-medium text-right">Schema Bytes</th>
            <th className="py-2.5 px-4 font-medium text-right">Est. Schema Tokens</th>
            <th className="py-2.5 px-4 font-medium text-right">Calls</th>
            <th className="py-2.5 px-4 font-medium text-right">Errors</th>
            <th className="py-2.5 px-4 font-medium text-right">Avg Latency</th>
            <th className="py-2.5 px-4 font-medium text-right">Total Output</th>
          </tr>
        </thead>
        <tbody className="divide-y cw-divide text-xs">
          {snapshot.tools.length === 0 ? (
            <tr>
              <td colSpan={7} className="py-12 text-center cw-text-muted">
                No tools discovered yet. Run <code className="font-mono cw-text">tools/list</code> or{' '}
                <code className="font-mono cw-text">tools/call</code> through the proxy.
              </td>
            </tr>
          ) : (
            snapshot.tools.map((t) => (
              <tr key={t.name} className="hover:cw-elevated">
                <td className="py-2.5 px-4 font-mono cw-text">{t.name}</td>
                <td className="py-2.5 px-4 text-right tabular-nums cw-text-2">{formatBytes(t.schemaBytes)}</td>
                <td className="py-2.5 px-4 text-right tabular-nums cw-text">~{t.estimatedTokens.toLocaleString()}</td>
                <td className="py-2.5 px-4 text-right tabular-nums cw-text">{t.callCount}</td>
                <td className={`py-2.5 px-4 text-right tabular-nums ${t.errorCount > 0 ? 'text-rose-500 font-medium' : 'cw-text-muted'}`}>
                  {t.errorCount}
                </td>
                <td className="py-2.5 px-4 text-right tabular-nums cw-text-2">{formatMs(t.avgDurationMs)}</td>
                <td className="py-2.5 px-4 text-right tabular-nums cw-text-2">{formatBytes(t.totalOutputBytes)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  </div>
);

/* -------------------------------------------------------------------------- */
/* 6. ERRORS                                                                  */
/* -------------------------------------------------------------------------- */

export const ErrorsView: React.FC<{
  events: TraceEvent[];
  onSelectEvent: (id: string) => void;
}> = ({ events, onSelectEvent }) => {
  const errorEvents = useMemo(
    () =>
      events
        .filter(
          (e) =>
            e.status === 'tool_error' ||
            e.status === 'protocol_error' ||
            e.status === 'transport_error',
        )
        .reverse(),
    [events],
  );

  return (
    <div className="cw-surface border cw-border rounded-lg overflow-hidden">
      <div className="px-4 py-3.5 border-b cw-hairline flex justify-between items-center">
        <h3 className="text-sm font-semibold cw-text">Protocol, Tool &amp; Transport Errors</h3>
        <span className="text-xs tabular-nums cw-text-muted">{errorEvents.length} errors</span>
      </div>
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="border-b cw-hairline text-xs font-medium cw-text-2 cw-sidebar">
            <th className="py-2.5 px-4 font-medium">Time</th>
            <th className="py-2.5 px-4 font-medium">Classification</th>
            <th className="py-2.5 px-4 font-medium">Method / Tool</th>
            <th className="py-2.5 px-4 font-medium">Code</th>
            <th className="py-2.5 px-4 font-medium">Message</th>
          </tr>
        </thead>
        <tbody className="divide-y cw-divide text-xs">
          {errorEvents.length === 0 ? (
            <tr>
              <td colSpan={5} className="py-12 text-center cw-text-muted">
                No errors recorded in this session.
              </td>
            </tr>
          ) : (
            errorEvents.map((ev) => (
              <tr
                key={ev.id}
                onClick={() => onSelectEvent(ev.id)}
                className="hover:cw-elevated cursor-pointer"
              >
                <td className="py-2.5 px-4 tabular-nums cw-text-muted whitespace-nowrap">
                  {formatTime(ev.timestampIso)}
                </td>
                <td className="py-2.5 px-4 whitespace-nowrap"><StatusBadge status={ev.status} /></td>
                <td className="py-2.5 px-4 font-mono cw-text whitespace-nowrap">{ev.toolName ?? ev.method}</td>
                <td className="py-2.5 px-4 font-mono cw-text-2">{ev.errorCode ?? '—'}</td>
                <td className="py-2.5 px-4 text-rose-500 break-words">{ev.errorMessage ?? '—'}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 7. SESSIONS                                                                */
/* -------------------------------------------------------------------------- */

export const SessionsView: React.FC<{
  snapshot: SessionSnapshot;
  onExportJsonl: () => void;
  onClear: () => void;
}> = ({ snapshot, onExportJsonl, onClear }) => {
  const { summary } = snapshot;
  return (
    <div className="space-y-4 max-w-3xl">
      <div className="cw-surface border cw-border rounded-lg p-5 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b cw-hairline pb-3.5 mb-2">
          <div>
            <h3 className="text-base font-semibold cw-text">Active Session Metadata</h3>
            <p className="text-xs cw-text-2 mt-0.5">
              Loopback session telemetry and sanitised JSONL export
            </p>
          </div>
          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={onExportJsonl}
              className="px-3.5 py-1.5 rounded-md cw-btn-primary text-xs font-medium hover:opacity-90 transition-opacity"
            >
              Export Sanitised JSONL
            </button>
            <button
              type="button"
              onClick={onClear}
              className="px-3.5 py-1.5 rounded-md cw-elevated cw-text-2 border cw-border-strong hover:border-rose-500/50 hover:text-rose-500 text-xs font-medium transition-colors"
            >
              Clear Session
            </button>
          </div>
        </div>
        <DetailRow label="Session ID" value={summary.sessionId} />
        <DetailRow label="Started At (UTC)" value={summary.startedAtIso} />
        <DetailRow label="Transport" value={summary.transport} />
        <DetailRow label="MCP Protocol Version" value={summary.protocolVersion ?? 'Not negotiated yet'} />
        <DetailRow
          label="Upstream Server"
          value={
            summary.serverName
              ? `${summary.serverName}${summary.serverVersion ? ` v${summary.serverVersion}` : ''}`
              : 'Unknown'
          }
        />
        <DetailRow
          label="Bounded Ring Buffer"
          value={`${summary.storedEvents} stored / ${summary.maxEvents} max (${summary.evictedEvents} evicted)`}
        />
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 8. SETTINGS                                                                */
/* -------------------------------------------------------------------------- */

const PRESETS = [
  { label: '8K', value: 8192 },
  { label: '16K', value: 16384 },
  { label: '32K', value: 32768 },
  { label: '64K', value: 65536 },
  { label: '128K', value: 131072 },
  { label: '256K', value: 262144 },
];

export const SettingsView: React.FC<{
  config: TraceConfig;
  onSave: (patch: Partial<TraceConfig>) => Promise<void>;
}> = ({ config, onSave }) => {
  const [customWindow, setCustomWindow] = useState(String(config.contextWindowTokens));
  const [oversizedKb, setOversizedKb] = useState(String(Math.round(config.oversizedResponseBytes / 1024)));
  const [slowMs, setSlowMs] = useState(String(config.slowToolMs));
  const [saving, setSaving] = useState(false);

  const apply = async (patch: Partial<TraceConfig>) => {
    setSaving(true);
    try {
      await onSave(patch);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5 max-w-2xl">
      <div className="cw-surface border cw-border rounded-lg p-5 space-y-4">
        <div>
          <h3 className="text-base font-semibold cw-text">Privacy &amp; Capture Controls</h3>
          <p className="text-xs cw-text-2 mt-1">
            Local-first defaults: metadata-only inspection with automatic secret redaction.
          </p>
        </div>

        <label className="flex items-center justify-between gap-4 py-3 border-t cw-hairline cursor-pointer">
          <div>
            <div className="text-sm font-medium cw-text">Opt-In Payload Capture</div>
            <div className="text-xs cw-text-2 mt-0.5">
              Store request and response JSON bodies in bounded memory (off by default).
            </div>
          </div>
          <input
            type="checkbox"
            checked={config.capturePayloads}
            disabled={saving}
            onChange={(e) => apply({ capturePayloads: e.target.checked })}
            className="size-4 accent-zinc-600"
          />
        </label>

        <label className="flex items-center justify-between gap-4 py-3 border-t cw-hairline cursor-pointer">
          <div>
            <div className="text-sm font-medium cw-text">Automatic Secret Redaction</div>
            <div className="text-xs cw-text-2 mt-0.5">
              Redact API keys, bearer tokens, JWTs, passwords, and private keys before storage or export.
            </div>
          </div>
          <input
            type="checkbox"
            checked={config.redactSecrets}
            disabled={saving}
            onChange={(e) => apply({ redactSecrets: e.target.checked })}
            className="size-4 accent-zinc-600"
          />
        </label>
      </div>

      <div className="cw-surface border cw-border rounded-lg p-5 space-y-4">
        <div>
          <h3 className="text-base font-semibold cw-text">Configured Context Budget &amp; Thresholds</h3>
          <p className="text-xs cw-text-2 mt-1">
            Configure target context budget for session traffic comparisons (not live model context occupancy).
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => {
                setCustomWindow(String(p.value));
                apply({ contextWindowTokens: p.value });
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium tabular-nums border transition-colors ${
                config.contextWindowTokens === p.value
                  ? 'cw-btn-primary border-transparent font-semibold'
                  : 'cw-bg cw-text-2 cw-border-strong hover:cw-text'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-1">
          <div>
            <label className="block text-xs font-medium cw-text-2 mb-1.5">Custom Budget (tokens)</label>
            <input
              type="number"
              min={1024}
              value={customWindow}
              onChange={(e) => setCustomWindow(e.target.value)}
              className="w-full cw-bg border cw-border-strong rounded-md px-3 py-1.5 text-xs tabular-nums cw-text"
            />
          </div>
          <div>
            <label className="block text-xs font-medium cw-text-2 mb-1.5">Oversized Response (KB)</label>
            <input
              type="number"
              min={1}
              value={oversizedKb}
              onChange={(e) => setOversizedKb(e.target.value)}
              className="w-full cw-bg border cw-border-strong rounded-md px-3 py-1.5 text-xs tabular-nums cw-text"
            />
          </div>
          <div>
            <label className="block text-xs font-medium cw-text-2 mb-1.5">Slow Tool Threshold (ms)</label>
            <input
              type="number"
              min={10}
              value={slowMs}
              onChange={(e) => setSlowMs(e.target.value)}
              className="w-full cw-bg border cw-border-strong rounded-md px-3 py-1.5 text-xs tabular-nums cw-text"
            />
          </div>
        </div>

        <div className="pt-1">
          <button
            type="button"
            disabled={saving}
            onClick={() =>
              apply({
                contextWindowTokens: Number(customWindow) || 131072,
                oversizedResponseBytes: (Number(oversizedKb) || 16) * 1024,
                slowToolMs: Number(slowMs) || 1000,
              })
            }
            className="px-4 py-2 rounded-md cw-btn-primary text-xs font-semibold hover:opacity-90 transition-opacity"
          >
            {saving ? 'Saving...' : 'Apply Thresholds'}
          </button>
        </div>
      </div>
    </div>
  );
};
