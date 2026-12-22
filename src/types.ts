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
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedSchemaTokens: number;
  estimatedTotalTokens: number;
  contextWindowTokens: number;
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
  opportunities: ContextOpportunity[];
  config: TraceConfig;
}
