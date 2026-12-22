import { StringDecoder } from 'node:string_decoder';
import type { JsonRpcMessage } from '../types.js';

export interface ParsedLine {
  raw: string;
  byteLength: number;
  message?: JsonRpcMessage;
  parseError?: string;
}

/**
 * Streaming newline-delimited JSON-RPC 2.0 parser for MCP stdio transport.
 * Uses StringDecoder('utf8') so multi-byte Unicode characters split across
 * arbitrary chunk boundaries are reassembled without corruption.
 */
export class NdjsonLineParser {
  private readonly decoder = new StringDecoder('utf8');
  private buffer = '';
  private readonly maxLineBytes: number;

  constructor(maxLineBytes = 16 * 1024 * 1024) {
    this.maxLineBytes = maxLineBytes;
  }

  push(chunk: Buffer | string): ParsedLine[] {
    const text = typeof chunk === 'string' ? chunk : this.decoder.write(chunk);
    if (!text) return [];
    this.buffer += text;

    const results: ParsedLine[] = [];
    let newlineIndex = this.buffer.indexOf('\n');

    while (newlineIndex !== -1) {
      let line = this.buffer.slice(0, newlineIndex);
      this.buffer = this.buffer.slice(newlineIndex + 1);
      if (line.endsWith('\r')) {
        line = line.slice(0, -1);
      }
      const trimmed = line.trim();
      if (trimmed.length > 0) {
        results.push(this.parseLine(trimmed));
      }
      newlineIndex = this.buffer.indexOf('\n');
    }

    if (Buffer.byteLength(this.buffer, 'utf8') > this.maxLineBytes) {
      const oversized = this.buffer;
      this.buffer = '';
      results.push({
        raw: oversized.slice(0, 1024),
        byteLength: Buffer.byteLength(oversized, 'utf8'),
        parseError: `Line exceeded maxLineBytes (${this.maxLineBytes})`,
      });
    }

    return results;
  }

  flush(): ParsedLine[] {
    const rem = this.decoder.end();
    if (rem) this.buffer += rem;
    const trimmed = this.buffer.trim();
    this.buffer = '';
    if (!trimmed) return [];
    return [this.parseLine(trimmed)];
  }

  private parseLine(line: string): ParsedLine {
    const byteLength = Buffer.byteLength(line, 'utf8');
    try {
      const parsed = JSON.parse(line) as unknown;
      if (parsed && typeof parsed === 'object') {
        return { raw: line, byteLength, message: parsed as JsonRpcMessage };
      }
      return { raw: line, byteLength, parseError: 'JSON value is not an object' };
    } catch (err) {
      return {
        raw: line,
        byteLength,
        parseError: err instanceof Error ? err.message : 'Invalid JSON',
      };
    }
  }
}

export interface SseEvent {
  event: string;
  id?: string;
  data: string;
  byteLength: number;
  message?: JsonRpcMessage;
}

/**
 * Streaming Server-Sent Events (SSE) parser for Streamable HTTP & legacy SSE MCP transports.
 */
export class SseEventParser {
  private readonly decoder = new StringDecoder('utf8');
  private buffer = '';
  private currentEvent = 'message';
  private currentId: string | undefined;
  private dataLines: string[] = [];

  push(chunk: Buffer | string): SseEvent[] {
    const text = typeof chunk === 'string' ? chunk : this.decoder.write(chunk);
    if (!text) return [];
    this.buffer += text;

    const events: SseEvent[] = [];
    let newlineIndex = this.buffer.indexOf('\n');

    while (newlineIndex !== -1) {
      let line = this.buffer.slice(0, newlineIndex);
      this.buffer = this.buffer.slice(newlineIndex + 1);
      if (line.endsWith('\r')) {
        line = line.slice(0, -1);
      }

      if (line === '') {
        const flushed = this.dispatchEvent();
        if (flushed) events.push(flushed);
      } else if (!line.startsWith(':')) {
        const colonIdx = line.indexOf(':');
        const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
        let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
        if (value.startsWith(' ')) value = value.slice(1);

        if (field === 'event') this.currentEvent = value || 'message';
        else if (field === 'id') this.currentId = value;
        else if (field === 'data') this.dataLines.push(value);
      }

      newlineIndex = this.buffer.indexOf('\n');
    }

    return events;
  }

  flush(): SseEvent[] {
    const rem = this.decoder.end();
    if (rem) this.buffer += rem;
    const events: SseEvent[] = [];
    if (this.buffer.trim()) {
      const line = this.buffer.trim();
      if (line.startsWith('data:')) {
        this.dataLines.push(line.slice(5).trimStart());
      }
      this.buffer = '';
    }
    const dispatched = this.dispatchEvent();
    if (dispatched) events.push(dispatched);
    return events;
  }

  private dispatchEvent(): SseEvent | undefined {
    if (this.dataLines.length === 0) {
      this.currentEvent = 'message';
      this.currentId = undefined;
      return undefined;
    }
    const data = this.dataLines.join('\n');
    const byteLength = Buffer.byteLength(data, 'utf8');
    let message: JsonRpcMessage | undefined;
    try {
      const parsed = JSON.parse(data) as unknown;
      if (parsed && typeof parsed === 'object') {
        message = parsed as JsonRpcMessage;
      }
    } catch {
      // Non-JSON SSE event (e.g. legacy endpoint URI)
    }

    const evt: SseEvent = {
      event: this.currentEvent,
      data,
      byteLength,
      ...(this.currentId !== undefined ? { id: this.currentId } : {}),
      ...(message !== undefined ? { message } : {}),
    };

    this.currentEvent = 'message';
    this.currentId = undefined;
    this.dataLines = [];
    return evt;
  }
}
