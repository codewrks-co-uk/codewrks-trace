import crypto from 'node:crypto';
import type { ContextOpportunity, TokenEstimate, ToolSchemaInfo, TraceEvent } from '../types.js';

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
 * Structural JSON punctuation and short keys tokenize denser (~3.2 chars/token)
 * than natural language prose (~4.0 chars/token).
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
    if (
      c === 123 || // {
      c === 125 || // }
      c === 91 ||  // [
      c === 93 ||  // ]
      c === 58 ||  // :
      c === 44 ||  // ,
      c === 34     // "
    ) {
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

export function hashCanonicalRequest(method: string, toolName: string | undefined, params: unknown): string {
  const payload = JSON.stringify({ method, toolName: toolName ?? '', params: params ?? null });
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

export function analyzeContextOpportunities(params: {
  tools: ToolSchemaInfo[];
  events: TraceEvent[];
  repeatCounts: Map<string, number>;
  contextWindowTokens: number;
  estimatedTotalTokens: number;
  oversizedResponseBytes: number;
  slowToolMs: number;
}): ContextOpportunity[] {
  const opportunities: ContextOpportunity[] = [];
  const {
    tools,
    events,
    repeatCounts,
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
      title: `Estimated session context at ${pct.toFixed(1)}% of ${Math.round(contextWindowTokens / 1024)}K window`,
      detail: `Estimated ${estimatedTotalTokens.toLocaleString()} tokens consumed across schemas, requests, and responses. Risk of context truncation or degraded recall.`,
      estimatedTokensImpact: estimatedTotalTokens,
    });
  } else if (pct >= 45) {
    opportunities.push({
      id: 'ctx-pressure-warn',
      severity: 'warning',
      category: 'context_pressure',
      title: `Estimated session context at ${pct.toFixed(1)}% of ${Math.round(contextWindowTokens / 1024)}K window`,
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
      title: `Advertised tool schemas consume ~${totalSchemaTokens.toLocaleString()} est. tokens`,
      detail: topTool
        ? `${tools.length} tools advertised. Largest schema: "${topTool.name}" (~${topTool.estimatedTokens.toLocaleString()} est. tokens). Trim verbose descriptions or unnecessary enum docs.`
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
        detail: `Description is ${t.descriptionLength} chars (${t.schemaBytes.toLocaleString()} bytes). Consider shortening parameter descriptions or examples.`,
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

  let maxRepeat = 0;
  for (const count of repeatCounts.values()) {
    if (count > maxRepeat) maxRepeat = count;
  }
  const repeatedEvents = events.filter((e) => e.isRepeatedRequest);
  if (repeatedEvents.length > 0 && maxRepeat >= 2) {
    const sample = repeatedEvents[repeatedEvents.length - 1]!;
    opportunities.push({
      id: `repeat-${sample.method}-${sample.toolName ?? 'call'}`,
      severity: maxRepeat >= 4 ? 'warning' : 'info',
      category: 'repeated_request',
      title: `Repeated identical requests detected (up to ${maxRepeat}x)`,
      detail: `Example: ${sample.toolName ?? sample.method} called identically ${sample.repeatCount ?? maxRepeat} times. Consider client-side or server-side caching.`,
      estimatedTokensImpact: sample.estimatedInputTokens + sample.estimatedOutputTokens,
      ...(sample.toolName ? { toolName: sample.toolName } : {}),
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
