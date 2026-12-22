import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { performance } from 'node:perf_hooks';
import {
  analyzeContextOpportunities,
  estimateTokens,
  hashCanonicalRequest,
} from '../intelligence/tokens.js';
import { redactValue } from '../security/redactor.js';
import type {
  EventStatus,
  JsonRpcMessage,
  SessionSnapshot,
  SessionSummary,
  ToolSchemaInfo,
  TraceConfig,
  TraceEvent,
  TransportType,
} from '../types.js';

interface InFlightEntry {
  event: TraceEvent;
  method: string;
  toolName?: string;
}

interface ToolRuntimeStats {
  name: string;
  descriptionLength: number;
  schemaBytes: number;
  estimatedTokens: number;
  hasInputSchema: boolean;
  callCount: number;
  errorCount: number;
  durations: number[];
  totalInputBytes: number;
  totalOutputBytes: number;
  estimatedTotalTokens: number;
}

function percentile95(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[idx] ?? 0;
}

export class ObservabilityEngine extends EventEmitter {
  readonly sessionId: string;
  readonly startedAtIso: string;
  private config: TraceConfig;

  private seqCounter = 0;
  private events: TraceEvent[] = [];
  private evictedEvents = 0;
  private inFlight = new Map<string, InFlightEntry>();
  private activeConnectionIds = new Set<string>();
  private maxConcurrentRequests = 0;

  private totalRequests = 0;
  private totalResponses = 0;
  private totalNotifications = 0;
  private totalErrors = 0;
  private totalMeasuredBytes = 0;
  private estimatedInputTokens = 0;
  private estimatedOutputTokens = 0;
  private estimatedSchemaTokens = 0;

  private latencies: number[] = [];
  private repeatCounts = new Map<string, number>();
  private toolStats = new Map<string, ToolRuntimeStats>();

  private protocolVersion: string | undefined;
  private serverName: string | undefined;
  private serverVersion: string | undefined;

  constructor(config: Partial<TraceConfig> & { transport: TransportType }) {
    super();
    this.sessionId = `sess_${crypto.randomBytes(6).toString('hex')}`;
    this.startedAtIso = new Date().toISOString();
    this.config = {
      transport: config.transport,
      capturePayloads: config.capturePayloads ?? false,
      redactSecrets: config.redactSecrets ?? true,
      contextWindowTokens: config.contextWindowTokens ?? 131072,
      maxEvents: config.maxEvents ?? 2000,
      maxPayloadBytes: config.maxPayloadBytes ?? 262144,
      oversizedResponseBytes: config.oversizedResponseBytes ?? 16384,
      slowToolMs: config.slowToolMs ?? 1000,
    };
  }

  getConfig(): TraceConfig {
    return { ...this.config };
  }

  updateConfig(patch: Partial<Pick<TraceConfig, 'capturePayloads' | 'redactSecrets' | 'contextWindowTokens' | 'oversizedResponseBytes' | 'slowToolMs'>>): TraceConfig {
    if (patch.capturePayloads !== undefined) this.config.capturePayloads = patch.capturePayloads;
    if (patch.redactSecrets !== undefined) this.config.redactSecrets = patch.redactSecrets;
    if (patch.contextWindowTokens !== undefined && patch.contextWindowTokens >= 1024) {
      this.config.contextWindowTokens = Math.floor(patch.contextWindowTokens);
    }
    if (patch.oversizedResponseBytes !== undefined && patch.oversizedResponseBytes >= 512) {
      this.config.oversizedResponseBytes = Math.floor(patch.oversizedResponseBytes);
    }
    if (patch.slowToolMs !== undefined && patch.slowToolMs >= 10) {
      this.config.slowToolMs = Math.floor(patch.slowToolMs);
    }
    this.emit('update', this.getSummary());
    return this.getConfig();
  }

  registerConnection(connectionId: string): void {
    this.activeConnectionIds.add(connectionId);
    this.emit('update', this.getSummary());
  }

  unregisterConnection(connectionId: string): void {
    this.activeConnectionIds.delete(connectionId);
    // Mark any orphaned in-flight requests on this connection as transport_error
    for (const [key, entry] of this.inFlight.entries()) {
      if (key.startsWith(`${connectionId}:`)) {
        this.inFlight.delete(key);
        entry.event.status = 'transport_error';
        entry.event.errorMessage = 'Connection closed before response arrived';
        entry.event.monotonicEndMs = performance.now();
        entry.event.durationMs = entry.event.monotonicEndMs - entry.event.monotonicStartMs;
        this.totalErrors += 1;
        this.emit('event', entry.event);
      }
    }
    this.emit('update', this.getSummary());
  }

  recordClientMessage(
    connectionId: string,
    msg: JsonRpcMessage,
    rawBytes: number,
    transportMeta?: { protocolVersion?: string; mcpMethod?: string; mcpName?: string },
  ): void {
    try {
      const nowMs = performance.now();
      const nowIso = new Date().toISOString();
      this.totalMeasuredBytes += rawBytes;

      const isRequest = msg.id !== undefined && msg.id !== null && typeof msg.method === 'string';
      const isNotification = (msg.id === undefined || msg.id === null) && typeof msg.method === 'string';

      const method = typeof msg.method === 'string' ? msg.method : (transportMeta?.mcpMethod ?? 'unknown');
      const paramsObj = (msg.params && typeof msg.params === 'object') ? (msg.params as Record<string, unknown>) : undefined;
      const metaObj = (msg._meta && typeof msg._meta === 'object')
        ? msg._meta
        : (paramsObj?._meta && typeof paramsObj._meta === 'object' ? (paramsObj._meta as Record<string, unknown>) : undefined);

      const toolName =
        method === 'tools/call' && typeof paramsObj?.name === 'string'
          ? paramsObj.name
          : transportMeta?.mcpName;
      const resourceUri = method === 'resources/read' && typeof paramsObj?.uri === 'string' ? paramsObj.uri : undefined;
      const promptName = method === 'prompts/get' && typeof paramsObj?.name === 'string' ? paramsObj.name : undefined;

      // 2026-07-28 stateless per-request protocol version (header or _meta) + legacy initialize
      const headerProto = transportMeta?.protocolVersion;
      const metaProto =
        typeof metaObj?.['io.modelcontextprotocol/protocolVersion'] === 'string'
          ? (metaObj['io.modelcontextprotocol/protocolVersion'] as string)
          : typeof metaObj?.protocolVersion === 'string'
            ? (metaObj.protocolVersion as string)
            : undefined;
      const initProto = method === 'initialize' && typeof paramsObj?.protocolVersion === 'string'
        ? paramsObj.protocolVersion
        : undefined;
      const detectedProto = headerProto ?? metaProto ?? initProto;
      if (detectedProto) {
        this.protocolVersion = detectedProto;
      }

      // Handle cancellation notifications
      if (method === 'notifications/cancelled' || method === '$/cancelRequest') {
        const cancelId = paramsObj?.requestId ?? paramsObj?.id;
        if (cancelId !== undefined && cancelId !== null) {
          const flightKey = `${connectionId}:${String(cancelId)}`;
          const entry = this.inFlight.get(flightKey);
          if (entry) {
            entry.event.status = 'cancelled';
            entry.event.monotonicEndMs = nowMs;
            entry.event.durationMs = nowMs - entry.event.monotonicStartMs;
            this.inFlight.delete(flightKey);
          }
        }
      }

      const inputEstimate = estimateTokens(msg);
      this.estimatedInputTokens += inputEstimate.estimatedTokens;

      let isRepeatedRequest = false;
      let repeatCount = 1;
      if (isRequest) {
        this.totalRequests += 1;
        const hash = hashCanonicalRequest(method, toolName, msg.params);
        repeatCount = (this.repeatCounts.get(hash) ?? 0) + 1;
        this.repeatCounts.set(hash, repeatCount);
        if (repeatCount > 1) isRepeatedRequest = true;
      } else if (isNotification) {
        this.totalNotifications += 1;
      }

      let capturedPayload: unknown;
      let redactedFieldsCount = 0;
      if (this.config.capturePayloads) {
        const red = redactValue(msg, {
          enabled: this.config.redactSecrets,
          maxStringLength: Math.min(32768, this.config.maxPayloadBytes),
        });
        capturedPayload = red.value;
        redactedFieldsCount = red.redactedCount;
      }

      const event: TraceEvent = {
        seq: ++this.seqCounter,
        id: `evt_${this.seqCounter}_${crypto.randomBytes(3).toString('hex')}`,
        sessionId: this.sessionId,
        connectionId,
        transport: this.config.transport,
        direction: 'client_to_server',
        kind: isRequest ? 'request' : isNotification ? 'notification' : 'message' as TraceEvent['kind'],
        method,
        ...(toolName !== undefined ? { toolName } : {}),
        ...(resourceUri !== undefined ? { resourceUri } : {}),
        ...(promptName !== undefined ? { promptName } : {}),
        ...(msg.id !== undefined ? { jsonRpcId: msg.id } : {}),
        status: isRequest ? 'pending' : 'ok',
        timestampIso: nowIso,
        monotonicStartMs: nowMs,
        requestBytes: rawBytes,
        responseBytes: 0,
        estimatedInputTokens: inputEstimate.estimatedTokens,
        estimatedOutputTokens: 0,
        ...(isRepeatedRequest ? { isRepeatedRequest, repeatCount } : {}),
        ...(detectedProto !== undefined ? { protocolVersionHint: detectedProto } : {}),
        ...(capturedPayload !== undefined ? { requestPayload: capturedPayload } : {}),
        payloadCaptured: this.config.capturePayloads,
        redactedFieldsCount,
      };

      this.pushEvent(event);

      if (isRequest && msg.id !== undefined && msg.id !== null) {
        const flightKey = `${connectionId}:${String(msg.id)}`;
        this.inFlight.set(flightKey, {
          event,
          method,
          ...(toolName !== undefined ? { toolName } : {}),
        });
        if (this.inFlight.size > this.maxConcurrentRequests) {
          this.maxConcurrentRequests = this.inFlight.size;
        }
      }

      this.emit('event', event);
      this.emit('update', this.getSummary());
    } catch {
      // Inspection must never disrupt live MCP traffic
    }
  }

  recordServerMessage(connectionId: string, msg: JsonRpcMessage, rawBytes: number): void {
    try {
      const nowMs = performance.now();
      this.totalMeasuredBytes += rawBytes;

      const isResponse = msg.id !== undefined && msg.id !== null && ('result' in msg || 'error' in msg);
      const isNotification = (msg.id === undefined || msg.id === null) && typeof msg.method === 'string';

      const outputEstimate = estimateTokens(msg);
      this.estimatedOutputTokens += outputEstimate.estimatedTokens;

      if (isResponse) {
        this.totalResponses += 1;
        const flightKey = `${connectionId}:${String(msg.id)}`;
        const entry = this.inFlight.get(flightKey);

        let status: EventStatus = 'ok';
        let errorCode: number | undefined;
        let errorMessage: string | undefined;

        if (msg.error) {
          status = 'protocol_error';
          errorCode = msg.error.code;
          errorMessage = msg.error.message;
          this.totalErrors += 1;
        } else if (
          msg.result &&
          typeof msg.result === 'object' &&
          (msg.result as Record<string, unknown>).isError === true
        ) {
          status = 'tool_error';
          errorMessage = 'Tool returned isError: true';
          this.totalErrors += 1;
        } else if (
          msg.result &&
          typeof msg.result === 'object' &&
          ((msg.result as Record<string, unknown>).status === 'input_required' ||
            (msg.result as Record<string, unknown>).input_required === true)
        ) {
          // 2026-07-28 Multi Round-Trip Requests (MRTR)
          status = 'input_required';
        }

        let capturedResponse: unknown;
        let redactedCount = 0;
        if (this.config.capturePayloads) {
          const red = redactValue(msg, {
            enabled: this.config.redactSecrets,
            maxStringLength: Math.min(32768, this.config.maxPayloadBytes),
          });
          capturedResponse = red.value;
          redactedCount = red.redactedCount;
        }

        if (entry) {
          this.inFlight.delete(flightKey);
          const ev = entry.event;
          const durationMs = Math.max(0, nowMs - ev.monotonicStartMs);
          ev.monotonicEndMs = nowMs;
          ev.durationMs = durationMs;
          ev.responseBytes = rawBytes;
          ev.estimatedOutputTokens = outputEstimate.estimatedTokens;
          ev.status = status;
          if (errorCode !== undefined) ev.errorCode = errorCode;
          if (errorMessage !== undefined) ev.errorMessage = errorMessage;
          if (rawBytes >= this.config.oversizedResponseBytes) ev.isOversizedResponse = true;
          if (durationMs >= this.config.slowToolMs) ev.isSlowTool = true;
          if (capturedResponse !== undefined) ev.responsePayload = capturedResponse;
          ev.redactedFieldsCount += redactedCount;

          this.recordLatency(durationMs);

          // Update initialize or server/discover metadata (2024-11-05 .. 2026-07-28)
          if ((entry.method === 'initialize' || entry.method === 'server/discover') && msg.result && typeof msg.result === 'object') {
            const resObj = msg.result as Record<string, unknown>;
            if (typeof resObj.protocolVersion === 'string') {
              this.protocolVersion = resObj.protocolVersion;
            }
            if (resObj.serverInfo && typeof resObj.serverInfo === 'object') {
              const info = resObj.serverInfo as Record<string, unknown>;
              if (typeof info.name === 'string') this.serverName = info.name;
              if (typeof info.version === 'string') this.serverVersion = info.version;
            }
            if (Array.isArray(resObj.tools)) {
              this.ingestToolsList(resObj);
            }
          }

          // Capture 2026-07-28 cacheable list metadata (ttlMs / cacheScope)
          if (msg.result && typeof msg.result === 'object') {
            const resObj = msg.result as Record<string, unknown>;
            if (typeof resObj.ttlMs === 'number') ev.cacheTtlMs = resObj.ttlMs;
            if (typeof resObj.cacheScope === 'string') ev.cacheScope = resObj.cacheScope;
          }

          // Update advertised tool schemas on tools/list
          if (entry.method === 'tools/list' && msg.result && typeof msg.result === 'object') {
            this.ingestToolsList(msg.result as Record<string, unknown>);
          }

          // Update per-tool call metrics on tools/call
          if (entry.method === 'tools/call' && entry.toolName) {
            this.recordToolCallMetrics(
              entry.toolName,
              durationMs,
              ev.requestBytes,
              rawBytes,
              ev.estimatedInputTokens + outputEstimate.estimatedTokens,
              status !== 'ok',
            );
          }

          this.emit('event', ev);
          this.emit('update', this.getSummary());
          return;
        }

        // Unmatched response (e.g. out-of-band or started before attach)
        const unmatched: TraceEvent = {
          seq: ++this.seqCounter,
          id: `evt_${this.seqCounter}_${crypto.randomBytes(3).toString('hex')}`,
          sessionId: this.sessionId,
          connectionId,
          transport: this.config.transport,
          direction: 'server_to_client',
          kind: msg.error ? 'error' : 'response',
          method: 'unmatched_response',
          jsonRpcId: msg.id ?? null,
          status,
          ...(errorCode !== undefined ? { errorCode } : {}),
          ...(errorMessage !== undefined ? { errorMessage } : {}),
          timestampIso: new Date().toISOString(),
          monotonicStartMs: nowMs,
          monotonicEndMs: nowMs,
          durationMs: 0,
          requestBytes: 0,
          responseBytes: rawBytes,
          estimatedInputTokens: 0,
          estimatedOutputTokens: outputEstimate.estimatedTokens,
          ...(rawBytes >= this.config.oversizedResponseBytes ? { isOversizedResponse: true } : {}),
          ...(capturedResponse !== undefined ? { responsePayload: capturedResponse } : {}),
          payloadCaptured: this.config.capturePayloads,
          redactedFieldsCount: redactedCount,
        };
        this.pushEvent(unmatched);
        this.emit('event', unmatched);
        this.emit('update', this.getSummary());
        return;
      }

      if (isNotification) {
        this.totalNotifications += 1;
      }

      let capturedPayload: unknown;
      let redactedCount = 0;
      if (this.config.capturePayloads) {
        const red = redactValue(msg, {
          enabled: this.config.redactSecrets,
          maxStringLength: Math.min(32768, this.config.maxPayloadBytes),
        });
        capturedPayload = red.value;
        redactedCount = red.redactedCount;
      }

      const notifEvent: TraceEvent = {
        seq: ++this.seqCounter,
        id: `evt_${this.seqCounter}_${crypto.randomBytes(3).toString('hex')}`,
        sessionId: this.sessionId,
        connectionId,
        transport: this.config.transport,
        direction: 'server_to_client',
        kind: isNotification ? 'notification' : 'error',
        method: typeof msg.method === 'string' ? msg.method : 'server_message',
        status: msg.error ? 'protocol_error' : 'ok',
        ...(msg.error ? { errorCode: msg.error.code, errorMessage: msg.error.message } : {}),
        timestampIso: new Date().toISOString(),
        monotonicStartMs: nowMs,
        requestBytes: 0,
        responseBytes: rawBytes,
        estimatedInputTokens: 0,
        estimatedOutputTokens: outputEstimate.estimatedTokens,
        ...(capturedPayload !== undefined ? { responsePayload: capturedPayload } : {}),
        payloadCaptured: this.config.capturePayloads,
        redactedFieldsCount: redactedCount,
      };
      this.pushEvent(notifEvent);
      this.emit('event', notifEvent);
      this.emit('update', this.getSummary());
    } catch {
      // Inspection must never disrupt live MCP traffic
    }
  }

  recordTransportDiagnostic(connectionId: string, message: string, isError = false): void {
    try {
      if (isError) this.totalErrors += 1;
      const nowMs = performance.now();
      const ev: TraceEvent = {
        seq: ++this.seqCounter,
        id: `evt_${this.seqCounter}_${crypto.randomBytes(3).toString('hex')}`,
        sessionId: this.sessionId,
        connectionId,
        transport: this.config.transport,
        direction: 'server_to_client',
        kind: 'transport',
        method: 'transport/diagnostic',
        status: isError ? 'transport_error' : 'ok',
        ...(isError ? { errorMessage: message } : {}),
        timestampIso: new Date().toISOString(),
        monotonicStartMs: nowMs,
        requestBytes: 0,
        responseBytes: Buffer.byteLength(message, 'utf8'),
        estimatedInputTokens: 0,
        estimatedOutputTokens: 0,
        ...(this.config.capturePayloads ? { responsePayload: { message } } : {}),
        payloadCaptured: this.config.capturePayloads,
        redactedFieldsCount: 0,
      };
      this.pushEvent(ev);
      this.emit('event', ev);
      this.emit('update', this.getSummary());
    } catch {
      // ignore
    }
  }

  private ingestToolsList(result: Record<string, unknown>): void {
    const tools = result.tools;
    if (!Array.isArray(tools)) return;
    let schemaTokensTotal = 0;
    for (const rawTool of tools) {
      if (!rawTool || typeof rawTool !== 'object') continue;
      const t = rawTool as Record<string, unknown>;
      const name = typeof t.name === 'string' ? t.name : 'unnamed_tool';
      const desc = typeof t.description === 'string' ? t.description : '';
      const est = estimateTokens(t);
      schemaTokensTotal += est.estimatedTokens;

      const existing = this.toolStats.get(name);
      if (existing) {
        existing.descriptionLength = desc.length;
        existing.schemaBytes = est.bytes;
        existing.estimatedTokens = est.estimatedTokens;
        existing.hasInputSchema = Boolean(t.inputSchema);
      } else {
        this.toolStats.set(name, {
          name,
          descriptionLength: desc.length,
          schemaBytes: est.bytes,
          estimatedTokens: est.estimatedTokens,
          hasInputSchema: Boolean(t.inputSchema),
          callCount: 0,
          errorCount: 0,
          durations: [],
          totalInputBytes: 0,
          totalOutputBytes: 0,
          estimatedTotalTokens: 0,
        });
      }
    }
    this.estimatedSchemaTokens = schemaTokensTotal;
  }

  private recordToolCallMetrics(
    name: string,
    durationMs: number,
    inBytes: number,
    outBytes: number,
    estTokens: number,
    isError: boolean,
  ): void {
    let st = this.toolStats.get(name);
    if (!st) {
      st = {
        name,
        descriptionLength: 0,
        schemaBytes: 0,
        estimatedTokens: 0,
        hasInputSchema: false,
        callCount: 0,
        errorCount: 0,
        durations: [],
        totalInputBytes: 0,
        totalOutputBytes: 0,
        estimatedTotalTokens: 0,
      };
      this.toolStats.set(name, st);
    }
    st.callCount += 1;
    if (isError) st.errorCount += 1;
    st.durations.push(durationMs);
    if (st.durations.length > 500) st.durations.shift();
    st.totalInputBytes += inBytes;
    st.totalOutputBytes += outBytes;
    st.estimatedTotalTokens += estTokens;
  }

  private recordLatency(durationMs: number): void {
    this.latencies.push(durationMs);
    if (this.latencies.length > 2000) this.latencies.shift();
  }

  private pushEvent(event: TraceEvent): void {
    this.events.push(event);
    while (this.events.length > this.config.maxEvents) {
      this.events.shift();
      this.evictedEvents += 1;
    }
  }

  getTools(): ToolSchemaInfo[] {
    return Array.from(this.toolStats.values()).map((st) => {
      const totalDurationMs = st.durations.reduce((a, b) => a + b, 0);
      return {
        name: st.name,
        descriptionLength: st.descriptionLength,
        schemaBytes: st.schemaBytes,
        estimatedTokens: st.estimatedTokens,
        hasInputSchema: st.hasInputSchema,
        callCount: st.callCount,
        errorCount: st.errorCount,
        totalDurationMs,
        avgDurationMs: st.durations.length > 0 ? totalDurationMs / st.durations.length : 0,
        p95DurationMs: percentile95(st.durations),
        totalInputBytes: st.totalInputBytes,
        totalOutputBytes: st.totalOutputBytes,
        estimatedTotalTokens: st.estimatedTotalTokens,
      };
    });
  }

  getSummary(): SessionSummary {
    const avgLatencyMs =
      this.latencies.length > 0
        ? this.latencies.reduce((a, b) => a + b, 0) / this.latencies.length
        : 0;
    const p95LatencyMs = percentile95(this.latencies);
    const estimatedTotalTokens =
      this.estimatedInputTokens + this.estimatedOutputTokens + this.estimatedSchemaTokens;
    const estimatedContextPercent =
      this.config.contextWindowTokens > 0
        ? Math.min(100, (estimatedTotalTokens / this.config.contextWindowTokens) * 100)
        : 0;
    const errorRate =
      this.totalRequests > 0 ? (this.totalErrors / this.totalRequests) * 100 : 0;

    return {
      sessionId: this.sessionId,
      startedAtIso: this.startedAtIso,
      transport: this.config.transport,
      ...(this.protocolVersion !== undefined ? { protocolVersion: this.protocolVersion } : {}),
      ...(this.serverName !== undefined ? { serverName: this.serverName } : {}),
      ...(this.serverVersion !== undefined ? { serverVersion: this.serverVersion } : {}),
      activeConnections: this.activeConnectionIds.size,
      inFlightRequests: this.inFlight.size,
      maxConcurrentRequests: this.maxConcurrentRequests,
      totalRequests: this.totalRequests,
      totalResponses: this.totalResponses,
      totalNotifications: this.totalNotifications,
      totalErrors: this.totalErrors,
      errorRate,
      avgLatencyMs,
      p95LatencyMs,
      totalMeasuredBytes: this.totalMeasuredBytes,
      estimatedInputTokens: this.estimatedInputTokens,
      estimatedOutputTokens: this.estimatedOutputTokens,
      estimatedSchemaTokens: this.estimatedSchemaTokens,
      estimatedTotalTokens,
      contextWindowTokens: this.config.contextWindowTokens,
      estimatedContextPercent,
      capturePayloads: this.config.capturePayloads,
      redactSecrets: this.config.redactSecrets,
      maxEvents: this.config.maxEvents,
      storedEvents: this.events.length,
      evictedEvents: this.evictedEvents,
    };
  }

  getSnapshot(): SessionSnapshot {
    const summary = this.getSummary();
    const tools = this.getTools();
    const events = [...this.events];
    const opportunities = analyzeContextOpportunities({
      tools,
      events,
      repeatCounts: this.repeatCounts,
      contextWindowTokens: this.config.contextWindowTokens,
      estimatedTotalTokens: summary.estimatedTotalTokens,
      oversizedResponseBytes: this.config.oversizedResponseBytes,
      slowToolMs: this.config.slowToolMs,
    });
    return {
      summary,
      events,
      tools,
      opportunities,
      config: this.getConfig(),
    };
  }

  clear(): void {
    this.events = [];
    this.evictedEvents = 0;
    this.inFlight.clear();
    this.latencies = [];
    this.repeatCounts.clear();
    this.toolStats.clear();
    this.totalRequests = 0;
    this.totalResponses = 0;
    this.totalNotifications = 0;
    this.totalErrors = 0;
    this.totalMeasuredBytes = 0;
    this.estimatedInputTokens = 0;
    this.estimatedOutputTokens = 0;
    this.estimatedSchemaTokens = 0;
    this.maxConcurrentRequests = 0;
    this.emit('clear');
    this.emit('update', this.getSummary());
  }

  exportJsonl(): string {
    return this.events
      .map((ev) => {
        const sanitized = this.config.redactSecrets
          ? redactValue(ev, { enabled: true }).value
          : ev;
        return JSON.stringify(sanitized);
      })
      .join('\n') + (this.events.length > 0 ? '\n' : '');
  }
}
