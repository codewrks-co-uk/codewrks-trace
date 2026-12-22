import React, { useEffect, useMemo, useState } from 'react';
import type {
  ContextOpportunity,
  EventStatus,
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

export const StatusBadge: React.FC<{ status: EventStatus }> = ({ status }) => {
  const styles: Record<EventStatus, string> = {
    ok: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
    pending: 'text-sky-400 bg-sky-500/10 border-sky-500/20',
    tool_error: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
    protocol_error: 'text-rose-400 bg-rose-500/10 border-rose-500/20',
    transport_error: 'text-rose-400 bg-rose-500/10 border-rose-500/20',
    cancelled: 'text-zinc-400 bg-zinc-500/10 border-zinc-500/20',
  };
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider border ${styles[status]}`}
    >
      {status.replace('_', ' ')}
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

  const recentEvents = useMemo(() => [...events].reverse().slice(0, 14), [events]);

  const pct = Math.min(100, summary.estimatedContextPercent);
  const barColor =
    pct >= 75 ? 'bg-rose-500' : pct >= 45 ? 'bg-amber-400' : 'bg-emerald-400';

  return (
    <div className="space-y-4">
      {/* Compact KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5">
        <KpiCell label="Active Connections" value={String(summary.activeConnections)} sub={`${summary.inFlightRequests} in-flight`} />
        <KpiCell label="Total Requests" value={summary.totalRequests.toLocaleString()} sub={`${summary.totalNotifications} notifications`} />
        <KpiCell
          label="Est. Tokens"
          value={`~${summary.estimatedTotalTokens.toLocaleString()}`}
          sub={`In ~${summary.estimatedInputTokens.toLocaleString()} · Out ~${summary.estimatedOutputTokens.toLocaleString()}`}
        />
        <KpiCell
          label="Avg / p95 Latency"
          value={formatMs(summary.avgLatencyMs)}
          sub={`p95 ${formatMs(summary.p95LatencyMs)}`}
        />
        <KpiCell
          label="Error Rate"
          value={`${summary.errorRate.toFixed(1)}%`}
          sub={`${summary.totalErrors} total errors`}
          accent={summary.totalErrors > 0 ? 'rose' : 'emerald'}
        />
        <KpiCell
          label="Measured Payload"
          value={formatBytes(summary.totalMeasuredBytes)}
          sub={`${summary.storedEvents}/${summary.maxEvents} events`}
        />
      </div>

      {/* Context Consumption Estimate Bar */}
      <div className="bg-[#111317] border border-[#232730] rounded-md p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-zinc-200">
              Estimated Context Window Consumption
            </span>
            <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 border border-zinc-700/60">
              Estimate · Not Provider Billing
            </span>
          </div>
          <div className="font-mono text-xs text-zinc-300 tabular-nums">
            ~{summary.estimatedTotalTokens.toLocaleString()} /{' '}
            {summary.contextWindowTokens.toLocaleString()} tokens ({pct.toFixed(1)}%)
          </div>
        </div>
        <div className="w-full h-2 bg-[#1A1D24] rounded-full overflow-hidden border border-[#232730]">
          <div className={`h-full ${barColor} transition-all duration-300`} style={{ width: `${pct}%` }} />
        </div>
        <div className="mt-2 flex flex-wrap gap-4 text-[11px] font-mono text-zinc-400">
          <span>Advertised Schemas: ~{summary.estimatedSchemaTokens.toLocaleString()} est. tokens</span>
          <span>Requests: ~{summary.estimatedInputTokens.toLocaleString()} est. tokens</span>
          <span>Responses: ~{summary.estimatedOutputTokens.toLocaleString()} est. tokens</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Largest Responses */}
        <div className="bg-[#111317] border border-[#232730] rounded-md overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-[#232730] flex items-center justify-between">
            <h3 className="text-xs font-medium text-zinc-200">Largest Responses (Measured Bytes)</h3>
            <span className="text-[11px] font-mono text-zinc-500">Top {largestResponses.length}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#232730] text-[10px] font-mono uppercase text-zinc-500 bg-[#0E1014]">
                  <th className="py-1.5 px-3">Method / Tool</th>
                  <th className="py-1.5 px-3 text-right">Bytes</th>
                  <th className="py-1.5 px-3 text-right">Est. Tokens</th>
                  <th className="py-1.5 px-3 text-right">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1D2028] text-xs font-mono">
                {largestResponses.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-zinc-500 font-sans">
                      No responses recorded yet.
                    </td>
                  </tr>
                ) : (
                  largestResponses.map((ev) => (
                    <tr
                      key={ev.id}
                      onClick={() => onSelectEvent(ev.id)}
                      className="hover:bg-[#171A21] cursor-pointer transition-colors"
                    >
                      <td className="py-1.5 px-3 text-zinc-200 truncate max-w-[220px]">
                        {ev.toolName ? `${ev.method} · ${ev.toolName}` : ev.method}
                      </td>
                      <td className="py-1.5 px-3 text-right text-zinc-300">{formatBytes(ev.responseBytes)}</td>
                      <td className="py-1.5 px-3 text-right text-zinc-400">~{ev.estimatedOutputTokens.toLocaleString()}</td>
                      <td className="py-1.5 px-3 text-right text-zinc-400">{formatMs(ev.durationMs)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Live Activity Timeline */}
        <div className="bg-[#111317] border border-[#232730] rounded-md overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-[#232730] flex items-center justify-between">
            <h3 className="text-xs font-medium text-zinc-200">Live Activity Timeline</h3>
            <span className="text-[11px] font-mono text-zinc-500">Latest {recentEvents.length}</span>
          </div>
          <div className="divide-y divide-[#1D2028] max-h-[260px] overflow-y-auto">
            {recentEvents.length === 0 ? (
              <div className="py-8 text-center text-xs text-zinc-500">Waiting for MCP traffic...</div>
            ) : (
              recentEvents.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => onSelectEvent(ev.id)}
                  className="w-full text-left px-3.5 py-2 hover:bg-[#171A21] flex items-center justify-between gap-2 transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                      {formatTime(ev.timestampIso)}
                    </span>
                    <StatusBadge status={ev.status} />
                    <span className="font-mono text-xs text-zinc-200 truncate">
                      {ev.toolName ? `${ev.method} → ${ev.toolName}` : ev.method}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-zinc-400 shrink-0 flex items-center gap-3">
                    <span>{formatMs(ev.durationMs)}</span>
                    <span>{formatBytes(ev.requestBytes + ev.responseBytes)}</span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {opportunities.length > 0 && (
        <div className="bg-[#111317] border border-[#232730] rounded-md p-3.5">
          <h3 className="text-xs font-medium text-zinc-200 mb-2">Active Context & Performance Signals</h3>
          <div className="space-y-1.5">
            {opportunities.slice(0, 4).map((opp) => (
              <OpportunityRow key={opp.id} opp={opp} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

const KpiCell: React.FC<{
  label: string;
  value: string;
  sub: string;
  accent?: 'emerald' | 'rose';
}> = ({ label, value, sub, accent }) => {
  const valColor =
    accent === 'rose'
      ? 'text-rose-400'
      : accent === 'emerald'
        ? 'text-emerald-400'
        : 'text-zinc-100';
  return (
    <div className="bg-[#111317] border border-[#232730] rounded-md px-3 py-2.5">
      <div className="text-[11px] text-zinc-400 truncate">{label}</div>
      <div className={`text-base font-semibold font-mono tabular-nums mt-0.5 ${valColor}`}>
        {value}
      </div>
      <div className="text-[10px] font-mono text-zinc-500 mt-0.5 truncate">{sub}</div>
    </div>
  );
};

const OpportunityRow: React.FC<{ opp: ContextOpportunity }> = ({ opp }) => {
  const dot =
    opp.severity === 'critical'
      ? 'bg-rose-400'
      : opp.severity === 'warning'
        ? 'bg-amber-400'
        : 'bg-sky-400';
  return (
    <div className="flex items-start gap-2.5 text-xs bg-[#0E1014] border border-[#1E222B] rounded px-2.5 py-2">
      <span className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${dot}`} />
      <div className="min-w-0">
        <div className="text-zinc-200 font-medium">{opp.title}</div>
        <div className="text-zinc-400 text-[11px] mt-0.5">{opp.detail}</div>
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

  // Keyboard navigation (ArrowUp/ArrowDown or j/k)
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

  return (
    <div className="flex flex-col h-[calc(100vh-112px)] min-h-[520px] gap-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#111317] border border-[#232730] rounded-md px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter method, tool, id, error..."
            className="bg-[#0B0C0E] border border-[#272B35] rounded px-2.5 py-1 text-xs text-zinc-200 placeholder:text-zinc-500 w-56 focus:outline-none focus:border-zinc-500"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="bg-[#0B0C0E] border border-[#272B35] rounded px-2 py-1 text-xs text-zinc-300 focus:outline-none"
          >
            <option value="all">All statuses</option>
            <option value="ok">OK</option>
            <option value="pending">Pending</option>
            <option value="tool_error">Tool Error</option>
            <option value="protocol_error">Protocol Error</option>
            <option value="transport_error">Transport Error</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="bg-[#0B0C0E] border border-[#272B35] rounded px-2 py-1 text-xs text-zinc-300 focus:outline-none"
          >
            <option value="seq_desc">Newest first</option>
            <option value="duration_desc">Slowest first</option>
            <option value="bytes_desc">Largest bytes</option>
            <option value="tokens_desc">Most est. tokens</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-zinc-500 hidden sm:inline">
            ↑/↓ or j/k to navigate
          </span>
          <button
            type="button"
            onClick={onTogglePause}
            className={`px-2.5 py-1 rounded text-xs font-mono border transition-colors ${
              paused
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                : 'bg-[#161920] text-zinc-300 border-[#272B35] hover:border-zinc-500'
            }`}
          >
            {paused ? 'Paused' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={onClear}
            className="px-2.5 py-1 rounded text-xs font-mono bg-[#161920] text-zinc-300 border border-[#272B35] hover:border-rose-500/50 hover:text-rose-300 transition-colors"
          >
            Clear
          </button>
        </div>
      </div>

      {/* Split Pane */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-3 min-h-0">
        {/* Left: Compact Event Table */}
        <div className="lg:col-span-7 bg-[#111317] border border-[#232730] rounded-md overflow-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-[#0E1014] z-10 border-b border-[#232730]">
              <tr className="text-[10px] font-mono uppercase text-zinc-500">
                <th className="py-2 px-2.5">Time</th>
                <th className="py-2 px-2.5">Method</th>
                <th className="py-2 px-2.5">Tool</th>
                <th className="py-2 px-2.5">Status</th>
                <th className="py-2 px-2.5 text-right">Duration</th>
                <th className="py-2 px-2.5 text-right">Size</th>
                <th className="py-2 px-2.5 text-right">Est. Tok</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1D2028] text-[12px] font-mono">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-zinc-500 font-sans text-xs">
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
                      onClick={() => onSelectId(ev.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#1D222C]' : 'hover:bg-[#161920]'
                      }`}
                    >
                      <td className="py-1.5 px-2.5 text-zinc-500 whitespace-nowrap">
                        {formatTime(ev.timestampIso)}
                      </td>
                      <td className="py-1.5 px-2.5 text-zinc-200 whitespace-nowrap">
                        {ev.method}
                      </td>
                      <td className="py-1.5 px-2.5 text-zinc-400 truncate max-w-[140px]">
                        {ev.toolName ?? ev.resourceUri ?? ev.promptName ?? '—'}
                      </td>
                      <td className="py-1.5 px-2.5 whitespace-nowrap">
                        <StatusBadge status={ev.status} />
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-zinc-300 whitespace-nowrap">
                        {formatMs(ev.durationMs)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-zinc-400 whitespace-nowrap">
                        {formatBytes(totalBytes)}
                      </td>
                      <td className="py-1.5 px-2.5 text-right text-zinc-400 whitespace-nowrap">
                        ~{totalTokens}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Right: Detail Inspector */}
        <div className="lg:col-span-5 bg-[#111317] border border-[#232730] rounded-md flex flex-col min-h-0">
          {!selectedEvent ? (
            <div className="flex-1 flex items-center justify-center text-xs text-zinc-500">
              Select an event to inspect details.
            </div>
          ) : (
            <>
              <div className="px-3.5 py-2.5 border-b border-[#232730] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono text-xs font-semibold text-zinc-100 truncate">
                    {selectedEvent.method}
                    {selectedEvent.toolName ? ` · ${selectedEvent.toolName}` : ''}
                  </div>
                  <div className="font-mono text-[11px] text-zinc-500 mt-0.5">
                    seq #{selectedEvent.seq} · id={String(selectedEvent.jsonRpcId ?? 'none')} ·{' '}
                    {selectedEvent.transport}
                  </div>
                </div>
                <StatusBadge status={selectedEvent.status} />
              </div>

              <div className="flex border-b border-[#232730] px-2 bg-[#0E1014]">
                {(['tree', 'raw', 'timing', 'tokens'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setDetailTab(tab)}
                    className={`px-3 py-1.5 text-[11px] font-mono uppercase tracking-wider border-b-2 transition-colors ${
                      detailTab === tab
                        ? 'border-zinc-200 text-zinc-100'
                        : 'border-transparent text-zinc-500 hover:text-zinc-300'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>

              <div className="flex-1 overflow-auto p-3.5 space-y-3 text-xs">
                {selectedEvent.errorMessage && (
                  <div className="bg-rose-500/10 border border-rose-500/25 rounded p-2.5 font-mono text-[11px] text-rose-300">
                    <div className="font-semibold">
                      Error {selectedEvent.errorCode !== undefined ? `(${selectedEvent.errorCode})` : ''}
                    </div>
                    <div className="mt-0.5 break-words">{selectedEvent.errorMessage}</div>
                  </div>
                )}

                {detailTab === 'tree' && (
                  <div className="space-y-3">
                    {!selectedEvent.payloadCaptured ? (
                      <div className="bg-[#0E1014] border border-[#232730] rounded p-3 text-zinc-400">
                        Metadata-only mode is active. Enable{' '}
                        <span className="font-mono text-zinc-200">Capture Payloads</span> in Settings
                        or pass <span className="font-mono text-zinc-200">--capture-payloads</span> to
                        inspect redacted JSON bodies.
                      </div>
                    ) : (
                      <>
                        {selectedEvent.requestPayload !== undefined && (
                          <div>
                            <div className="text-[10px] font-mono uppercase text-zinc-500 mb-1">
                              Request Payload (Redacted)
                            </div>
                            <div className="bg-[#0B0C0E] border border-[#232730] rounded p-2 overflow-x-auto">
                              <JsonTree data={selectedEvent.requestPayload} />
                            </div>
                          </div>
                        )}
                        {selectedEvent.responsePayload !== undefined && (
                          <div>
                            <div className="text-[10px] font-mono uppercase text-zinc-500 mb-1">
                              Response Payload (Redacted)
                            </div>
                            <div className="bg-[#0B0C0E] border border-[#232730] rounded p-2 overflow-x-auto">
                              <JsonTree data={selectedEvent.responsePayload} />
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {detailTab === 'raw' && (
                  <pre className="bg-[#0B0C0E] border border-[#232730] rounded p-2.5 font-mono text-[11px] text-zinc-300 overflow-x-auto whitespace-pre-wrap break-all">
                    {JSON.stringify(selectedEvent, null, 2)}
                  </pre>
                )}

                {detailTab === 'timing' && (
                  <div className="space-y-2 font-mono text-xs">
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
                  </div>
                )}

                {detailTab === 'tokens' && (
                  <div className="space-y-2 font-mono text-xs">
                    <DetailRow label="Measured Request Bytes" value={formatBytes(selectedEvent.requestBytes)} />
                    <DetailRow label="Measured Response Bytes" value={formatBytes(selectedEvent.responseBytes)} />
                    <DetailRow label="Estimated Input Tokens" value={`~${selectedEvent.estimatedInputTokens}`} />
                    <DetailRow label="Estimated Output Tokens" value={`~${selectedEvent.estimatedOutputTokens}`} />
                    <DetailRow label="Redacted Fields" value={String(selectedEvent.redactedFieldsCount)} />
                    <DetailRow
                      label="Repeated Request"
                      value={
                        selectedEvent.isRepeatedRequest
                          ? `Yes (${selectedEvent.repeatCount ?? 2}x)`
                          : 'No'
                      }
                    />
                    <div className="pt-2 text-[11px] font-sans text-zinc-500">
                      Token counts are deterministic estimates (`heuristic-bpe-v1`), separate from
                      measured byte sizes.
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
  <div className="flex items-center justify-between py-1.5 border-b border-[#1D2028]">
    <span className="text-zinc-400">{label}</span>
    <span className="text-zinc-200">{value}</span>
  </div>
);

/* -------------------------------------------------------------------------- */
/* 3. TOKEN INSPECTOR                                                         */
/* -------------------------------------------------------------------------- */

export const TokenInspectorView: React.FC<{ snapshot: SessionSnapshot }> = ({ snapshot }) => {
  const { summary, tools, events, opportunities } = snapshot;

  const rankedSchemas = useMemo(
    () => [...tools].sort((a, b) => b.estimatedTokens - a.estimatedTokens),
    [tools],
  );
  const largestResponses = useMemo(
    () =>
      [...events]
        .filter((e) => e.responseBytes > 0)
        .sort((a, b) => b.estimatedOutputTokens - a.estimatedOutputTokens)
        .slice(0, 10),
    [events],
  );
  const repeatedRequests = useMemo(
    () => events.filter((e) => e.isRepeatedRequest).slice(-10).reverse(),
    [events],
  );

  return (
    <div className="space-y-4">
      <div className="bg-[#111317] border border-[#232730] rounded-md p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium text-zinc-100">AI Context Intelligence</h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Estimated token consumption across tool schemas, requests, and responses. Values marked
            with ~ are estimates; byte sizes are measured.
          </p>
        </div>
        <div className="font-mono text-xs text-zinc-200 bg-[#0B0C0E] border border-[#232730] rounded px-3 py-1.5">
          {summary.estimatedContextPercent.toFixed(1)}% of{' '}
          {Math.round(summary.contextWindowTokens / 1024)}K window
        </div>
      </div>

      {/* Optimization Opportunities */}
      <div className="bg-[#111317] border border-[#232730] rounded-md p-3.5">
        <h3 className="text-xs font-medium text-zinc-200 mb-2.5">
          Payload & Context Reduction Opportunities ({opportunities.length})
        </h3>
        {opportunities.length === 0 ? (
          <div className="text-xs text-zinc-500">No context bloat or repetition warnings detected.</div>
        ) : (
          <div className="space-y-2">
            {opportunities.map((opp) => (
              <OpportunityRow key={opp.id} opp={opp} />
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Ranked Tool Schemas */}
        <div className="bg-[#111317] border border-[#232730] rounded-md overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-[#232730] flex justify-between items-center">
            <h3 className="text-xs font-medium text-zinc-200">Most Expensive Tool Schemas</h3>
            <span className="font-mono text-[11px] text-zinc-400">
              Total ~{summary.estimatedSchemaTokens.toLocaleString()} tok
            </span>
          </div>
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#232730] text-[10px] font-mono uppercase text-zinc-500 bg-[#0E1014]">
                <th className="py-1.5 px-3">Tool</th>
                <th className="py-1.5 px-3 text-right">Schema Bytes</th>
                <th className="py-1.5 px-3 text-right">Est. Tokens</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1D2028] text-xs font-mono">
              {rankedSchemas.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-6 text-center text-zinc-500 font-sans">
                    No tools/list response captured yet.
                  </td>
                </tr>
              ) : (
                rankedSchemas.map((t) => (
                  <tr key={t.name} className="hover:bg-[#161920]">
                    <td className="py-1.5 px-3 text-zinc-200">{t.name}</td>
                    <td className="py-1.5 px-3 text-right text-zinc-400">{formatBytes(t.schemaBytes)}</td>
                    <td className="py-1.5 px-3 text-right text-zinc-200">~{t.estimatedTokens.toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Repeated Requests */}
        <div className="bg-[#111317] border border-[#232730] rounded-md overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-[#232730] flex justify-between items-center">
            <h3 className="text-xs font-medium text-zinc-200">Repeated Identical Requests</h3>
            <span className="font-mono text-[11px] text-zinc-400">{repeatedRequests.length} recent</span>
          </div>
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#232730] text-[10px] font-mono uppercase text-zinc-500 bg-[#0E1014]">
                <th className="py-1.5 px-3">Method / Tool</th>
                <th className="py-1.5 px-3 text-right">Repeat #</th>
                <th className="py-1.5 px-3 text-right">Est. Tokens</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1D2028] text-xs font-mono">
              {repeatedRequests.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-6 text-center text-zinc-500 font-sans">
                    No repeated identical requests detected.
                  </td>
                </tr>
              ) : (
                repeatedRequests.map((ev) => (
                  <tr key={ev.id} className="hover:bg-[#161920]">
                    <td className="py-1.5 px-3 text-zinc-200">{ev.toolName ?? ev.method}</td>
                    <td className="py-1.5 px-3 text-right text-amber-300">{ev.repeatCount ?? 2}x</td>
                    <td className="py-1.5 px-3 text-right text-zinc-400">
                      ~{(ev.estimatedInputTokens + ev.estimatedOutputTokens).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Largest Responses Breakdown */}
      <div className="bg-[#111317] border border-[#232730] rounded-md overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-[#232730]">
          <h3 className="text-xs font-medium text-zinc-200">Largest Responses by Estimated Tokens</h3>
        </div>
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#232730] text-[10px] font-mono uppercase text-zinc-500 bg-[#0E1014]">
              <th className="py-1.5 px-3">Time</th>
              <th className="py-1.5 px-3">Method / Tool</th>
              <th className="py-1.5 px-3 text-right">Bytes</th>
              <th className="py-1.5 px-3 text-right">Est. Output Tokens</th>
              <th className="py-1.5 px-3 text-right">% of Window</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1D2028] text-xs font-mono">
            {largestResponses.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-zinc-500 font-sans">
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
                  <tr key={ev.id} className="hover:bg-[#161920]">
                    <td className="py-1.5 px-3 text-zinc-500">{formatTime(ev.timestampIso)}</td>
                    <td className="py-1.5 px-3 text-zinc-200">{ev.toolName ?? ev.method}</td>
                    <td className="py-1.5 px-3 text-right text-zinc-300">{formatBytes(ev.responseBytes)}</td>
                    <td className="py-1.5 px-3 text-right text-zinc-200">
                      ~{ev.estimatedOutputTokens.toLocaleString()}
                    </td>
                    <td className="py-1.5 px-3 text-right text-zinc-400">{winPct.toFixed(2)}%</td>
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

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
        <KpiCell label="Average Latency" value={formatMs(summary.avgLatencyMs)} sub="Monotonic round-trip" />
        <KpiCell label="p95 Latency" value={formatMs(summary.p95LatencyMs)} sub="95th percentile" />
        <KpiCell label="Peak Concurrency" value={String(summary.maxConcurrentRequests)} sub={`${summary.inFlightRequests} currently in-flight`} />
        <KpiCell label="Slow Threshold" value={`${snapshot.config.slowToolMs} ms`} sub="Configurable in Settings" />
      </div>

      <div className="bg-[#111317] border border-[#232730] rounded-md overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-[#232730]">
          <h3 className="text-xs font-medium text-zinc-200">Slowest Requests</h3>
        </div>
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#232730] text-[10px] font-mono uppercase text-zinc-500 bg-[#0E1014]">
              <th className="py-1.5 px-3">Time</th>
              <th className="py-1.5 px-3">Method / Tool</th>
              <th className="py-1.5 px-3">Status</th>
              <th className="py-1.5 px-3 text-right">Duration</th>
              <th className="py-1.5 px-3 text-right">Bytes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1D2028] text-xs font-mono">
            {slowCalls.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-zinc-500 font-sans">
                  No completed requests yet.
                </td>
              </tr>
            ) : (
              slowCalls.map((ev) => (
                <tr key={ev.id} className="hover:bg-[#161920]">
                  <td className="py-1.5 px-3 text-zinc-500">{formatTime(ev.timestampIso)}</td>
                  <td className="py-1.5 px-3 text-zinc-200">{ev.toolName ?? ev.method}</td>
                  <td className="py-1.5 px-3"><StatusBadge status={ev.status} /></td>
                  <td className={`py-1.5 px-3 text-right ${ev.isSlowTool ? 'text-amber-300' : 'text-zinc-200'}`}>
                    {formatMs(ev.durationMs)}
                  </td>
                  <td className="py-1.5 px-3 text-right text-zinc-400">
                    {formatBytes(ev.requestBytes + ev.responseBytes)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {tools.length > 0 && (
        <div className="bg-[#111317] border border-[#232730] rounded-md overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-[#232730]">
            <h3 className="text-xs font-medium text-zinc-200">Per-Tool Latency & Frequency</h3>
          </div>
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#232730] text-[10px] font-mono uppercase text-zinc-500 bg-[#0E1014]">
                <th className="py-1.5 px-3">Tool</th>
                <th className="py-1.5 px-3 text-right">Calls</th>
                <th className="py-1.5 px-3 text-right">Errors</th>
                <th className="py-1.5 px-3 text-right">Avg</th>
                <th className="py-1.5 px-3 text-right">p95</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1D2028] text-xs font-mono">
              {tools.map((t) => (
                <tr key={t.name} className="hover:bg-[#161920]">
                  <td className="py-1.5 px-3 text-zinc-200">{t.name}</td>
                  <td className="py-1.5 px-3 text-right text-zinc-300">{t.callCount}</td>
                  <td className="py-1.5 px-3 text-right text-zinc-400">{t.errorCount}</td>
                  <td className="py-1.5 px-3 text-right text-zinc-300">{formatMs(t.avgDurationMs)}</td>
                  <td className="py-1.5 px-3 text-right text-zinc-300">{formatMs(t.p95DurationMs)}</td>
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
  <div className="bg-[#111317] border border-[#232730] rounded-md overflow-hidden">
    <div className="px-3.5 py-2.5 border-b border-[#232730] flex justify-between items-center">
      <h3 className="text-xs font-medium text-zinc-200">Tool Inventory & Execution Summary</h3>
      <span className="font-mono text-[11px] text-zinc-500">{snapshot.tools.length} tools</span>
    </div>
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="border-b border-[#232730] text-[10px] font-mono uppercase text-zinc-500 bg-[#0E1014]">
            <th className="py-2 px-3">Tool Name</th>
            <th className="py-2 px-3 text-right">Schema Bytes</th>
            <th className="py-2 px-3 text-right">Est. Schema Tok</th>
            <th className="py-2 px-3 text-right">Calls</th>
            <th className="py-2 px-3 text-right">Errors</th>
            <th className="py-2 px-3 text-right">Avg Latency</th>
            <th className="py-2 px-3 text-right">Total Output</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#1D2028] text-xs font-mono">
          {snapshot.tools.length === 0 ? (
            <tr>
              <td colSpan={7} className="py-10 text-center text-zinc-500 font-sans">
                No tools discovered yet. Run `tools/list` or `tools/call` through the proxy.
              </td>
            </tr>
          ) : (
            snapshot.tools.map((t) => (
              <tr key={t.name} className="hover:bg-[#161920]">
                <td className="py-2 px-3 text-zinc-100">{t.name}</td>
                <td className="py-2 px-3 text-right text-zinc-400">{formatBytes(t.schemaBytes)}</td>
                <td className="py-2 px-3 text-right text-zinc-300">~{t.estimatedTokens.toLocaleString()}</td>
                <td className="py-2 px-3 text-right text-zinc-200">{t.callCount}</td>
                <td className={`py-2 px-3 text-right ${t.errorCount > 0 ? 'text-rose-400' : 'text-zinc-500'}`}>
                  {t.errorCount}
                </td>
                <td className="py-2 px-3 text-right text-zinc-300">{formatMs(t.avgDurationMs)}</td>
                <td className="py-2 px-3 text-right text-zinc-400">{formatBytes(t.totalOutputBytes)}</td>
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
    <div className="bg-[#111317] border border-[#232730] rounded-md overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-[#232730] flex justify-between items-center">
        <h3 className="text-xs font-medium text-zinc-200">Protocol, Tool & Transport Errors</h3>
        <span className="font-mono text-[11px] text-zinc-500">{errorEvents.length} errors</span>
      </div>
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="border-b border-[#232730] text-[10px] font-mono uppercase text-zinc-500 bg-[#0E1014]">
            <th className="py-2 px-3">Time</th>
            <th className="py-2 px-3">Classification</th>
            <th className="py-2 px-3">Method / Tool</th>
            <th className="py-2 px-3">Code</th>
            <th className="py-2 px-3">Message</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#1D2028] text-xs font-mono">
          {errorEvents.length === 0 ? (
            <tr>
              <td colSpan={5} className="py-10 text-center text-zinc-500 font-sans">
                No errors recorded in this session.
              </td>
            </tr>
          ) : (
            errorEvents.map((ev) => (
              <tr
                key={ev.id}
                onClick={() => onSelectEvent(ev.id)}
                className="hover:bg-[#161920] cursor-pointer"
              >
                <td className="py-2 px-3 text-zinc-500 whitespace-nowrap">{formatTime(ev.timestampIso)}</td>
                <td className="py-2 px-3 whitespace-nowrap"><StatusBadge status={ev.status} /></td>
                <td className="py-2 px-3 text-zinc-200 whitespace-nowrap">{ev.toolName ?? ev.method}</td>
                <td className="py-2 px-3 text-zinc-400">{ev.errorCode ?? '—'}</td>
                <td className="py-2 px-3 text-rose-300/90 break-words">{ev.errorMessage ?? '—'}</td>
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
    <div className="space-y-4">
      <div className="bg-[#111317] border border-[#232730] rounded-md p-4 space-y-2 font-mono text-xs">
        <div className="flex items-center justify-between border-b border-[#232730] pb-2.5 mb-2">
          <h3 className="font-sans text-sm font-medium text-zinc-100">Active Session Metadata</h3>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onExportJsonl}
              className="px-3 py-1 rounded bg-zinc-100 text-zinc-950 font-sans text-xs font-medium hover:bg-white transition-colors"
            >
              Export Sanitised JSONL
            </button>
            <button
              type="button"
              onClick={onClear}
              className="px-3 py-1 rounded bg-[#161920] text-zinc-300 border border-[#272B35] hover:border-rose-500/50 hover:text-rose-300 font-sans text-xs transition-colors"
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
    <div className="space-y-4 max-w-2xl">
      <div className="bg-[#111317] border border-[#232730] rounded-md p-4 space-y-4">
        <div>
          <h3 className="text-sm font-medium text-zinc-100">Privacy & Capture Controls</h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Local-first defaults: metadata-only inspection with automatic secret redaction.
          </p>
        </div>

        <label className="flex items-center justify-between gap-4 py-2 border-t border-[#1D2028] cursor-pointer">
          <div>
            <div className="text-xs font-medium text-zinc-200">Opt-In Payload Capture</div>
            <div className="text-[11px] text-zinc-400">
              Store request and response JSON bodies in bounded memory (off by default).
            </div>
          </div>
          <input
            type="checkbox"
            checked={config.capturePayloads}
            disabled={saving}
            onChange={(e) => apply({ capturePayloads: e.target.checked })}
            className="h-4 w-4 accent-zinc-200"
          />
        </label>

        <label className="flex items-center justify-between gap-4 py-2 border-t border-[#1D2028] cursor-pointer">
          <div>
            <div className="text-xs font-medium text-zinc-200">Automatic Secret Redaction</div>
            <div className="text-[11px] text-zinc-400">
              Redact API keys, bearer tokens, JWTs, passwords, and private keys before storage or export.
            </div>
          </div>
          <input
            type="checkbox"
            checked={config.redactSecrets}
            disabled={saving}
            onChange={(e) => apply({ redactSecrets: e.target.checked })}
            className="h-4 w-4 accent-zinc-200"
          />
        </label>
      </div>

      <div className="bg-[#111317] border border-[#232730] rounded-md p-4 space-y-3">
        <div>
          <h3 className="text-sm font-medium text-zinc-100">Context Window & Thresholds</h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Configure target model context window size for estimated consumption percentages.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => {
                setCustomWindow(String(p.value));
                apply({ contextWindowTokens: p.value });
              }}
              className={`px-2.5 py-1 rounded text-xs font-mono border transition-colors ${
                config.contextWindowTokens === p.value
                  ? 'bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold'
                  : 'bg-[#0B0C0E] text-zinc-300 border-[#272B35] hover:border-zinc-500'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Custom Window (tokens)</label>
            <input
              type="number"
              min={1024}
              value={customWindow}
              onChange={(e) => setCustomWindow(e.target.value)}
              className="w-full bg-[#0B0C0E] border border-[#272B35] rounded px-2.5 py-1 text-xs font-mono text-zinc-200"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Oversized Response (KB)</label>
            <input
              type="number"
              min={1}
              value={oversizedKb}
              onChange={(e) => setOversizedKb(e.target.value)}
              className="w-full bg-[#0B0C0E] border border-[#272B35] rounded px-2.5 py-1 text-xs font-mono text-zinc-200"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1">Slow Tool Threshold (ms)</label>
            <input
              type="number"
              min={10}
              value={slowMs}
              onChange={(e) => setSlowMs(e.target.value)}
              className="w-full bg-[#0B0C0E] border border-[#272B35] rounded px-2.5 py-1 text-xs font-mono text-zinc-200"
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
            className="px-3 py-1.5 rounded bg-zinc-100 text-zinc-950 text-xs font-medium hover:bg-white transition-colors"
          >
            {saving ? 'Saving...' : 'Apply Thresholds'}
          </button>
        </div>
      </div>
    </div>
  );
};
