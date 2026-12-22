const SENSITIVE_KEY_PATTERN =
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|bearer|secret|password|passwd|pwd|private[-_]?key|client[-_]?secret|session[-_]?token|credential|credentials|aws_secret_access_key|github_token|npm_token)$/i;

const SECRET_VALUE_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> = [
  { pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, replacement: 'Bearer [REDACTED]' },
  { pattern: /\bsk-[A-Za-z0-9_-]{16,}\b/g, replacement: '[REDACTED_OPENAI_KEY]' },
  { pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g, replacement: '[REDACTED_ANTHROPIC_KEY]' },
  { pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, replacement: '[REDACTED_GITHUB_TOKEN]' },
  { pattern: /\bAIza[0-9A-Za-z\-_]{30,}\b/g, replacement: '[REDACTED_GOOGLE_KEY]' },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/g, replacement: '[REDACTED_AWS_KEY]' },
  { pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, replacement: '[REDACTED_JWT]' },
  {
    pattern: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
];

export interface RedactionResult {
  value: unknown;
  redactedCount: number;
  truncated: boolean;
}

export function redactString(input: string): { value: string; count: number } {
  let out = input;
  let count = 0;
  for (const { pattern, replacement } of SECRET_VALUE_PATTERNS) {
    const matches = out.match(pattern);
    if (matches && matches.length > 0) {
      count += matches.length;
      out = out.replace(pattern, replacement);
    }
  }
  return { value: out, count };
}

export function redactValue(
  input: unknown,
  options: { enabled?: boolean; maxDepth?: number; maxStringLength?: number } = {},
): RedactionResult {
  const enabled = options.enabled ?? true;
  const maxDepth = options.maxDepth ?? 12;
  const maxStringLength = options.maxStringLength ?? 32768;

  let redactedCount = 0;
  let truncated = false;

  function walk(node: unknown, depth: number): unknown {
    if (node === null || node === undefined) return node;

    if (typeof node === 'string') {
      let s = node;
      if (s.length > maxStringLength) {
        s = s.slice(0, maxStringLength) + `… [TRUNCATED ${node.length - maxStringLength} chars]`;
        truncated = true;
      }
      if (!enabled) return s;
      const res = redactString(s);
      redactedCount += res.count;
      return res.value;
    }

    if (typeof node === 'number' || typeof node === 'boolean') {
      return node;
    }

    if (depth >= maxDepth) {
      truncated = true;
      return '[MAX_DEPTH_TRUNCATED]';
    }

    if (Array.isArray(node)) {
      const limit = 200;
      const slice = node.length > limit ? node.slice(0, limit) : node;
      if (node.length > limit) truncated = true;
      const mapped = slice.map((item) => walk(item, depth + 1));
      if (node.length > limit) {
        mapped.push(`[TRUNCATED ${node.length - limit} items]`);
      }
      return mapped;
    }

    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (enabled && SENSITIVE_KEY_PATTERN.test(k)) {
          redactedCount += 1;
          out[k] = '[REDACTED]';
        } else {
          out[k] = walk(v, depth + 1);
        }
      }
      return out;
    }

    return String(node);
  }

  const value = walk(input, 0);
  return { value, redactedCount, truncated };
}
