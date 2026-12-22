import React, { useState } from 'react';

interface JsonTreeProps {
  data: unknown;
  name?: string;
  depth?: number;
}

export const JsonTree: React.FC<JsonTreeProps> = ({ data, name, depth = 0 }) => {
  const [expanded, setExpanded] = useState(depth < 2);

  if (data === null || data === undefined) {
    return (
      <div className="font-mono text-[12px] leading-5 pl-3">
        {name !== undefined && <span className="cw-text-2">{name}: </span>}
        <span className="cw-text-muted italic">{String(data)}</span>
      </div>
    );
  }

  if (typeof data !== 'object') {
    const color =
      typeof data === 'string'
        ? 'text-emerald-600 dark:text-emerald-300/90'
        : typeof data === 'number'
          ? 'text-sky-600 dark:text-sky-300/90'
          : typeof data === 'boolean'
            ? 'text-amber-600 dark:text-amber-300/90'
            : 'cw-text';

    const display =
      typeof data === 'string' ? `"${data}"` : String(data);

    return (
      <div className="font-mono text-[12px] leading-5 pl-3 break-all">
        {name !== undefined && <span className="cw-text-2">{name}: </span>}
        <span className={color}>{display}</span>
      </div>
    );
  }

  const isArray = Array.isArray(data);
  const entries = isArray
    ? data.map((v, idx) => [String(idx), v] as const)
    : Object.entries(data as Record<string, unknown>);

  const openBracket = isArray ? '[' : '{';
  const closeBracket = isArray ? ']' : '}';

  if (entries.length === 0) {
    return (
      <div className="font-mono text-[12px] leading-5 pl-3">
        {name !== undefined && <span className="cw-text-2">{name}: </span>}
        <span className="cw-text-muted">
          {openBracket}
          {closeBracket}
        </span>
      </div>
    );
  }

  return (
    <div className="font-mono text-[12px] leading-5 pl-3">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="inline-flex items-center gap-1 text-left hover:opacity-80 rounded px-1 -ml-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-zinc-500"
      >
        <span className="cw-text-muted w-3 inline-block select-none">
          {expanded ? '▾' : '▸'}
        </span>
        {name !== undefined && <span className="cw-text">{name}: </span>}
        <span className="cw-text-muted">
          {openBracket}
          {!expanded && (
            <span className="cw-text-muted mx-1">
              {entries.length} {entries.length === 1 ? 'item' : 'items'}
            </span>
          )}
          {!expanded && closeBracket}
        </span>
      </button>
      {expanded && (
        <div className="border-l cw-border ml-1.5 pl-1">
          {entries.map(([k, v]) => (
            <JsonTree key={k} name={k} data={v} depth={depth + 1} />
          ))}
          <div className="cw-text-muted pl-3">{closeBracket}</div>
        </div>
      )}
    </div>
  );
};
