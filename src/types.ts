export type TransportType = 'stdio' | 'streamable-http' | 'sse';

export type ContextWindowPreset =
  | 8192
  | 16384
  | 32768
  | 65536
  | 131072
  | 262144
  | number;

export type EventKind = 'request' | 'response' | 'notification' | 'error' | 'transport';

export type EventStatus =
  | 'pending'
  | 'ok'
  | 'input_required'
  | 'tool_error'
  | 'protocol_error'
  | 'transport_error'
  | 'cancelled';

export interface TokenEstimate {
  estimatedTokens: number;
  bytes: number;
  chars: number;
  method: 'heuristic-bpe-v1';
  isEstimate: true;
}

export interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  _meta?: Record<string, unknown>;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface TraceEvent {
  seq: number;
  id: string;
  sessionId: string;
  connectionId: string;
  transport: TransportType;
  direction: 'client_to_server' | 'server_to_client';
  kind: EventKind;
  method: string;
  toolName?: string;
  resourceUri?: string;
  promptName?: string;
  jsonRpcId?: string | number | null;
  requestFingerprint?: string;
  status: EventStatus;
  errorCode?: number;
  errorMessage?: string;
  timestampIso: string;
  monotonicStartMs: number;
  monotonicEndMs?: number;
  durationMs?: number;
  requestBytes: number;
  responseBytes: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  isRepeatedRequest?: boolean;
  repeatCount?: number;
  isOversizedResponse?: boolean;
  isSlowTool?: boolean;
  protocolVersionHint?: string;
  cacheTtlMs?: number;
  cacheScope?: string;
  requestPayload?: unknown;
  responsePayload?: unknown;
  payloadCaptured: boolean;
  redactedFieldsCount: number;
}

export interface RepeatedRequestOccurrence {
  eventId: string;
  seq: number;
  timestampIso: string;
  status: EventStatus;
  durationMs?: number;
  totalBytes: number;
  estimatedTokens: number;
}

export interface RepeatedRequestGroup {
  fingerprint: string;
  shortHash: string;
  method: string;
  toolName?: string;
  totalOccurrences: number;
  redundantCalls: number;
  estimatedTotalTokens: number;
  potentialAvoidableTokens: number;
  occurrences: RepeatedRequestOccurrence[];
}

export interface ToolSchemaInfo {
  name: string;
  descriptionLength: number;
  schemaBytes: number;
  estimatedTokens: number;
  hasInputSchema: boolean;
  callCount: number;
  errorCount: number;
  totalDurationMs: number;
  avgDurationMs: number;
  p95DurationMs: number;
  totalInputBytes: number;
  totalOutputBytes: number;
  estimatedTotalTokens: number;
}

export interface ContextOpportunity {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  category: 'schema_bloat' | 'oversized_response' | 'repeated_request' | 'slow_tool' | 'context_pressure';
  title: string;
  detail: string;
  estimatedTokensImpact?: number;
  toolName?: string;
}

export interface SessionSummary {
  sessionId: string;
  startedAtIso: string;
  transport: TransportType;
  protocolVersion?: string;
  serverName?: string;
  serverVersion?: string;
  activeConnections: number;
  inFlightRequests: number;
  maxConcurrentRequests: number;
  totalRequests: number;
  totalResponses: number;
  totalNotifications: number;
  totalErrors: number;
  errorRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  totalMeasuredBytes: number;
  /** Client-to-server observed MCP wire token estimate */
  estimatedInputTokens: number;
  /** Server-to-client observed MCP wire token estimate */
  estimatedOutputTokens: number;
  /** Total observed MCP wire traffic token estimate (input + output) */
  observedTrafficTokens: number;
  /**Observed execution traffic excluding schema-discovery responses (tools/list, server/discover) */
  nonSchemaTrafficTokens: number;
  /** Static advertised tool schema footprint from latest tools/list or server/discover */
  estimatedSchemaTokens: number;
  /** Deduplicated cumulative session token estimate (advertised schemas + non-discovery traffic; never double-counts tools/list) */
  estimatedTotalTokens: number;
  /** Potentially avoidable tokens across redundant repeated identical requests */
  potentialAvoidableTokens: number;
  /** Configured target context budget for comparison (not live model context occupancy) */
  contextWindowTokens: number;
  /** Deduplicated cumulative session estimate as % of configured context budget */
  estimatedContextPercent: number;
  capturePayloads: boolean;
  redactSecrets: boolean;
  maxEvents: number;
  storedEvents: number;
  evictedEvents: number;
}

export interface TraceConfig {
  transport: TransportType;
  capturePayloads: boolean;
  redactSecrets: boolean;
  contextWindowTokens: number;
  maxEvents: number;
  maxPayloadBytes: number;
  oversizedResponseBytes: number;
  slowToolMs: number;
}

export interface SessionSnapshot {
  summary: SessionSummary;
  events: TraceEvent[];
  tools: ToolSchemaInfo[];
  repeatedGroups: RepeatedRequestGroup[];
  opportunities: ContextOpportunity[];
  config: TraceConfig;
}
