export interface SerializeOptions {
  maxDepth?: number;
  maxStringLength?: number;
  maxArrayLength?: number;
  maxKeys?: number;
}

const DEFAULT_OPTS: Required<SerializeOptions> = {
  maxDepth: 12,
  maxStringLength: 8000,
  maxArrayLength: 200,
  maxKeys: 100
};

export function safeSerialize(value: unknown, options?: SerializeOptions): unknown {
  const opts = { ...DEFAULT_OPTS, ...options };
  const seen = new WeakSet<object>();

  function walk(val: unknown, depth: number): unknown {
    if (val === null || val === undefined) return val;
    const type = typeof val;
    if (type === 'boolean' || type === 'number') return val;
    if (type === 'bigint') return `${val.toString()}n`;
    if (type === 'symbol') return val.toString();
    if (type === 'function') {
      const fn = val as (...args: unknown[]) => unknown;
      return `[Function ${fn.name || 'anonymous'}]`;
    }
    if (type === 'string') {
      const str = val as string;
      return str.length > opts.maxStringLength
        ? `${str.slice(0, opts.maxStringLength)}... [truncated ${str.length - opts.maxStringLength} chars]`
        : str;
    }

    if (val instanceof Error) {
      return {
        __type: 'Error',
        name: val.name,
        message: val.message,
        stack: val.stack
      };
    }

    if (val instanceof Date) {
      return val.toISOString();
    }

    if (val instanceof RegExp) {
      return val.toString();
    }

    if (depth >= opts.maxDepth) {
      return Array.isArray(val) ? `[Array(${val.length})]` : '[Object]';
    }

    if (typeof val === 'object') {
      const obj = val as object;
      if (seen.has(obj)) return '[Circular]';
      seen.add(obj);

      try {
        if (val instanceof Map) {
          const entries: Record<string, unknown> = {};
          let count = 0;
          for (const [k, v] of val.entries()) {
            if (count >= opts.maxKeys) break;
            entries[String(k)] = walk(v, depth + 1);
            count++;
          }
          return { __type: 'Map', size: val.size, entries };
        }

        if (val instanceof Set) {
          const items: unknown[] = [];
          for (const item of val.values()) {
            if (items.length >= opts.maxArrayLength) break;
            items.push(walk(item, depth + 1));
          }
          return { __type: 'Set', size: val.size, items };
        }

        if (Array.isArray(val)) {
          const sliced = val.slice(0, opts.maxArrayLength).map((item) => walk(item, depth + 1));
          if (val.length > opts.maxArrayLength) {
            sliced.push(`... [+${val.length - opts.maxArrayLength} items]`);
          }
          return sliced;
        }

        const out: Record<string, unknown> = {};
        let keys: string[] = [];
        try {
          keys = Object.keys(obj);
        } catch {
          return '[Unserializable Object]';
        }
        const limit = Math.min(keys.length, opts.maxKeys);
        for (let i = 0; i < limit; i++) {
          const k = keys[i];
          try {
            out[k] = walk((obj as Record<string, unknown>)[k], depth + 1);
          } catch {
            out[k] = '[Getter Error]';
          }
        }
        if (keys.length > opts.maxKeys) {
          out.__truncatedKeys = keys.length - opts.maxKeys;
        }
        return out;
      } finally {
        seen.delete(obj);
      }
    }

    return String(val);
  }

  return walk(value, 0);
}

export function formatArgsPreview(args: unknown[]): string {
  return args
    .map((arg) => {
      if (typeof arg === 'string') return arg;
      if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
      try {
        const s = JSON.stringify(safeSerialize(arg, { maxDepth: 3, maxStringLength: 200 }));
        return s.length > 260 ? `${s.slice(0, 260)}...` : s;
      } catch {
        return String(arg);
      }
    })
    .join(' ');
}
