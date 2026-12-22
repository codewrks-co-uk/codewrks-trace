import crypto from 'node:crypto';
import type {
  ContextOpportunity,
  RepeatedRequestGroup,
  TokenEstimate,
  ToolSchemaInfo,
  TraceEvent,
} from '../types.js';

export const CONTEXT_WINDOW_PRESETS: ReadonlyArray<{ label: string; tokens: number }> = [
  { label: '8K', tokens: 8192 },
  { label: '16K', tokens: 16384 },
  { label: '32K', tokens: 32768 },
  { label: '64K', tokens: 65536 },
  { label: '128K', tokens: 131072 },
  { label: '256K', tokens: 262144 },
];

export function parseContextWindowInput(raw: string | undefined): number {
  if (!raw) return 131072;
  const normalized = raw.trim().toLowerCase();
  const presetMap: Record<string, number> = {
    '8k': 8192,
    '16k': 16384,
    '32k': 32768,
    '64k': 65536,
    '128k': 131072,
    '256k': 262144,
  };
  if (normalized in presetMap) {
    return presetMap[normalized]!;
  }
  const num = Number(normalized);
  if (Number.isFinite(num) && num >= 1024 && num <= 10_000_000) {
    return Math.floor(num);
  }
  return 131072;
}

/**
 * Deterministic, zero-dependency token estimation heuristic.
 * Clearly marked as an estimate (`isEstimate: true`).
 */
export function estimateTokens(input: unknown): TokenEstimate {
  if (input === undefined || input === null) {
    return {
      estimatedTokens: 0,
      bytes: 0,
      chars: 0,
      method: 'heuristic-bpe-v1',
      isEstimate: true,
    };
  }

  const text = typeof input === 'string' ? input : JSON.stringify(input);
  const bytes = Buffer.byteLength(text, 'utf8');
  const chars = text.length;
  if (chars === 0) {
    return {
      estimatedTokens: 0,
      bytes: 0,
      chars: 0,
      method: 'heuristic-bpe-v1',
      isEstimate: true,
    };
  }

  let structuralCount = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 123 || c === 125 || c === 91 || c === 93 || c === 58 || c === 44 || c === 34) {
      structuralCount++;
    }
  }

  const structuralRatio = structuralCount / chars;
  const charsPerToken = structuralRatio > 0.12 ? 3.25 : 3.95;
  const estimatedTokens = Math.max(1, Math.ceil(chars / charsPerToken));

  return {
    estimatedTokens,
    bytes,
    chars,
    method: 'heuristic-bpe-v1',
    isEstimate: true,
  };
}

function canonicalizeValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (depth > 16) return '[MAX_DEPTH]';
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item, depth + 1));
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const out: Record<string, unknown> = {};
  for (const k of sortedKeys) {
    out[k] = canonicalizeValue(obj[k], depth + 1);
  }
  return out;
}

/**
 * Computes a one-way SHA-256 canonical request fingerprint over method, toolName,
 * and key-sorted arguments so distinct argument sets are distinguished accurately
 * without retaining raw sensitive payloads in memory.
 */
export function hashCanonicalRequest(method: string, toolName: string | undefined, params: unknown): string {
  let cleanParams = params ?? null;
  if (cleanParams && typeof cleanParams === 'object' && !Array.isArray(cleanParams)) {
    const copy = { ...(cleanParams as Record<string, unknown>) };
    delete copy._meta;
    cleanParams = copy;
  }
  const payload = JSON.stringify({
    method,
    toolName: toolName ?? '',
    params: canonicalizeValue(cleanParams),
  });
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

export function analyzeContextOpportunities(params: {
  tools: ToolSchemaInfo[];
  events: TraceEvent[];
  repeatedGroups: RepeatedRequestGroup[];
  contextWindowTokens: number;
  estimatedTotalTokens: number;
  oversizedResponseBytes: number;
  slowToolMs: number;
}): ContextOpportunity[] {
  const opportunities: ContextOpportunity[] = [];
  const {
    tools,
    events,
    repeatedGroups,
    contextWindowTokens,
    estimatedTotalTokens,
    oversizedResponseBytes,
    slowToolMs,
  } = params;

  const pct = contextWindowTokens > 0 ? (estimatedTotalTokens / contextWindowTokens) * 100 : 0;
  if (pct >= 75) {
    opportunities.push({
      id: 'ctx-pressure-critical',
      severity: 'critical',
      category: 'context_pressure',
      title: `Cumulative session traffic reaches ${pct.toFixed(1)}% of configured ${Math.round(contextWindowTokens / 1024)}K budget`,
      detail: `Deduplicated session estimate is ~${estimatedTotalTokens.toLocaleString()} tokens across advertised schemas and MCP exchanges.`,
      estimatedTokensImpact: estimatedTotalTokens,
    });
  } else if (pct >= 45) {
    opportunities.push({
      id: 'ctx-pressure-warn',
      severity: 'warning',
      category: 'context_pressure',
      title: `Cumulative session traffic reaches ${pct.toFixed(1)}% of configured ${Math.round(contextWindowTokens / 1024)}K budget`,
      detail: `Consider paginating large tool responses or trimming verbose tool descriptions.`,
      estimatedTokensImpact: estimatedTotalTokens,
    });
  }

  const totalSchemaTokens = tools.reduce((acc, t) => acc + t.estimatedTokens, 0);
  if (totalSchemaTokens > 4000) {
    const topTool = [...tools].sort((a, b) => b.estimatedTokens - a.estimatedTokens)[0];
    opportunities.push({
      id: 'schema-bloat-total',
      severity: totalSchemaTokens > 12000 ? 'critical' : 'warning',
      category: 'schema_bloat',
      title: `Advertised tool schemas represent ~${totalSchemaTokens.toLocaleString()} est. tokens`,
      detail: topTool
        ? `${tools.length} tools advertised. Largest schema: "${topTool.name}" (~${topTool.estimatedTokens.toLocaleString()} est. tokens).`
        : `${tools.length} tools advertised.`,
      estimatedTokensImpact: totalSchemaTokens,
      ...(topTool ? { toolName: topTool.name } : {}),
    });
  }

  for (const t of tools) {
    if (t.estimatedTokens >= 1000) {
      opportunities.push({
        id: `schema-tool-${t.name}`,
        severity: 'warning',
        category: 'schema_bloat',
        title: `Heavy tool schema: ${t.name} (~${t.estimatedTokens.toLocaleString()} est. tokens)`,
        detail: `Description is ${t.descriptionLength} chars (${t.schemaBytes.toLocaleString()} bytes).`,
        estimatedTokensImpact: t.estimatedTokens,
        toolName: t.name,
      });
    }
  }

  const oversizedEvents = events.filter((e) => e.responseBytes >= oversizedResponseBytes);
  if (oversizedEvents.length > 0) {
    const largest = [...oversizedEvents].sort((a, b) => b.responseBytes - a.responseBytes)[0]!;
    opportunities.push({
      id: `oversized-${largest.id}`,
      severity: 'warning',
      category: 'oversized_response',
      title: `${oversizedEvents.length} oversized tool/resource response${oversizedEvents.length > 1 ? 's' : ''} detected`,
      detail: `Largest: ${largest.toolName ?? largest.method} (${(largest.responseBytes / 1024).toFixed(1)} KB, ~${largest.estimatedOutputTokens.toLocaleString()} est. tokens). Add pagination, field filtering, or summary modes.`,
      estimatedTokensImpact: largest.estimatedOutputTokens,
      ...(largest.toolName ? { toolName: largest.toolName } : {}),
    });
  }

  if (repeatedGroups.length > 0) {
    const totalRedundant = repeatedGroups.reduce((acc, g) => acc + g.redundantCalls, 0);
    const totalAvoidable = repeatedGroups.reduce((acc, g) => acc + g.potentialAvoidableTokens, 0);
    const topGroup = repeatedGroups[0]!;
    opportunities.push({
      id: `repeat-group-${topGroup.fingerprint}`,
      severity: totalRedundant >= 3 ? 'warning' : 'info',
      category: 'repeated_request',
      title: `${totalRedundant} redundant identical call${totalRedundant > 1 ? 's' : ''} (~${totalAvoidable.toLocaleString()} avoidable est. tokens)`,
      detail: `Top group: ${topGroup.toolName ?? topGroup.method} (#${topGroup.shortHash}) invoked ${topGroup.totalOccurrences}x (${topGroup.redundantCalls} redundant).`,
      estimatedTokensImpact: totalAvoidable,
      ...(topGroup.toolName ? { toolName: topGroup.toolName } : {}),
    });
  }

  const slowEvents = events.filter((e) => (e.durationMs ?? 0) >= slowToolMs);
  if (slowEvents.length > 0) {
    const slowest = [...slowEvents].sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0))[0]!;
    opportunities.push({
      id: `slow-${slowest.id}`,
      severity: (slowest.durationMs ?? 0) >= slowToolMs * 3 ? 'critical' : 'warning',
      category: 'slow_tool',
      title: `${slowEvents.length} slow call${slowEvents.length > 1 ? 's' : ''} exceeding ${slowToolMs} ms`,
      detail: `Slowest: ${slowest.toolName ?? slowest.method} took ${(slowest.durationMs ?? 0).toFixed(1)} ms.`,
      ...(slowest.toolName ? { toolName: slowest.toolName } : {}),
    });
  }

  return opportunities.slice(0, 12);
}
