import {
  LogBridgeClient,
  createTraceId,
  type LogBridgeClientOptions
} from '@logbridge/sdk-core';

export interface AsyncStorageLike {
  getAllKeys(): Promise<readonly string[]>;
  multiGet(keys: readonly string[]): Promise<readonly [string, string | null][]>;
  setItem(key: string, value: string): Promise<void>;
  clear(): Promise<void>;
}

export interface RNLogBridgeOptions
  extends Omit<LogBridgeClientOptions, 'platform' | 'deviceName'> {
  deviceName?: string;
  hookNetwork?: boolean;
  hookErrors?: boolean;
  registerBuiltins?: boolean;
  /** Optional AsyncStorage instance (from react-native or @react-native-async-storage/async-storage) */
  asyncStorage?: AsyncStorageLike;
}

declare const global: any;

function getRootGlobal(): Record<string, any> {
  if (typeof global !== 'undefined') return global as any;
  if (typeof window !== 'undefined') return window as any;
  if (typeof globalThis !== 'undefined') return globalThis as any;
  return {};
}

const MAX_JSON_PARSE_LENGTH = 200000;
const MAX_TEXT_FALLBACK_LENGTH = 8000;

function safeParseJsonOrText(raw: string): unknown {
  const fullText = String(raw || '');
  const trimmed = fullText.trim();
  if (!trimmed) return '';
  if (
    trimmed.length <= MAX_JSON_PARSE_LENGTH &&
    ((trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']')))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      // fall through to text preview
    }
  }
  if (fullText.length > MAX_TEXT_FALLBACK_LENGTH) {
    return `${fullText.slice(0, MAX_TEXT_FALLBACK_LENGTH)}... [truncated ${fullText.length - MAX_TEXT_FALLBACK_LENGTH} chars]`;
  }
  return fullText;
}

interface RNBridgeGlobalState {
  client: LogBridgeClient | null;
  clientId?: string;
  hooksInstalled: {
    errors: boolean;
    fetch: boolean;
    xhr: boolean;
  };
}

function getRNState(rootGlobal: Record<string, any>): RNBridgeGlobalState {
  if (!rootGlobal.__logbridgeRNState) {
    rootGlobal.__logbridgeRNState = {
      client: null,
      clientId: undefined,
      hooksInstalled: {
        errors: false,
        fetch: false,
        xhr: false
      }
    } satisfies RNBridgeGlobalState;
  }
  return rootGlobal.__logbridgeRNState as RNBridgeGlobalState;
}

export function initRNLogBridge(options: RNLogBridgeOptions): LogBridgeClient {
  const rootGlobal = getRootGlobal();
  const state = getRNState(rootGlobal);

  // Clean up any previous client instance in the same JS runtime (Fast Refresh / HMR / re-init)
  if (state.client) {
    try {
      state.client.destroy();
    } catch {
      // ignore cleanup error
    }
    state.client = null;
  }

  // The Hub retains paired IDs for log ownership. Only direct connections
  // share a cached ID. Reconnects reuse the existing client and its token.
  const resolvedClientId = options.clientId || (options.onPairingCode ? undefined : state.clientId);
  const client = new LogBridgeClient({
    ...options,
    clientId: resolvedClientId,
    platform: 'rn',
    deviceName: options.deviceName || 'React Native Device'
  });

  if (!options.onPairingCode) state.clientId = client.clientId;
  state.client = client.options.enabled ? client : null;

  if (!client.options.enabled) {
    return client;
  }

  // 1. Hook React Native global ErrorUtils (install once, dispatch to active state.client)
  if (options.hookErrors !== false && !state.hooksInstalled.errors) {
    const errorUtils = rootGlobal.ErrorUtils;
    if (errorUtils && typeof errorUtils.getGlobalHandler === 'function') {
      const prevHandler = errorUtils.getGlobalHandler();
      errorUtils.setGlobalHandler((err: unknown, isFatal?: boolean) => {
        if (state.client && state.client.options.enabled) {
          state.client.logError(err, isFatal ? 'RN Fatal Error' : 'RN Global Error');
        }
        if (typeof prevHandler === 'function') {
          prevHandler(err, isFatal);
        }
      });
      state.hooksInstalled.errors = true;
    }
  }

  // 2. Hook global.fetch & XMLHttpRequest (supports both fetch and axios without duplicates, RN 0.58+ safe)
  if (options.hookNetwork !== false) {
    if (typeof rootGlobal.__lbInsideFetchSync !== 'number') {
      rootGlobal.__lbInsideFetchSync = 0;
    }

    if (!state.hooksInstalled.fetch && typeof rootGlobal.fetch === 'function') {
      const origFetch = rootGlobal.fetch.bind(rootGlobal);
      rootGlobal.fetch = (input: any, init?: RequestInit): Promise<Response> => {
        const activeClient = state.client;
        if (!activeClient || !activeClient.options.enabled) {
          return origFetch(input, init);
        }
        const url = typeof input === 'string' ? input : input && input.url ? String(input.url) : String(input);
        if (url.indexOf('/api/logs/ingest') !== -1) {
          return origFetch(input, init);
        }
        const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
        const traceId = createTraceId();

        let nextHeaders: any = (init && init.headers) || {};
        let resolvedTraceId = traceId;
        if (typeof Headers === 'function') {
          const h = new Headers(init && init.headers);
          if (!h.has('x-trace-id')) {
            h.set('x-trace-id', traceId);
          } else {
            resolvedTraceId = h.get('x-trace-id') || traceId;
          }
          nextHeaders = h;
        } else if (nextHeaders && typeof nextHeaders === 'object') {
          nextHeaders = { ...nextHeaders };
          if (!nextHeaders['x-trace-id'] && !nextHeaders['X-Trace-Id']) {
            nextHeaders['x-trace-id'] = traceId;
          } else {
            resolvedTraceId = nextHeaders['x-trace-id'] || nextHeaders['X-Trace-Id'];
          }
        }

        const startedAt = Date.now();
        let fetchPromise: Promise<Response>;
        rootGlobal.__lbInsideFetchSync++;
        try {
          fetchPromise = origFetch(input, { ...(init || {}), headers: nextHeaders });
        } finally {
          rootGlobal.__lbInsideFetchSync--;
        }

        return fetchPromise.then(
          (res) => {
            const durationMs = Date.now() - startedAt;
            const report = (responseBody?: unknown) => {
              const currentClient = state.client;
              if (currentClient && currentClient.options.enabled) {
                currentClient.logNetwork(
                  {
                    method,
                    url,
                    status: res.status,
                    durationMs,
                    requestBody: init && typeof init.body === 'string' ? safeParseJsonOrText(init.body) : undefined,
                    responseBody
                  },
                  resolvedTraceId
                );
              }
              return res;
            };
            try {
              if (typeof res.clone === 'function') {
                return res
                  .clone()
                  .text()
                  .then((text) => report(safeParseJsonOrText(text)))
                  .catch(() => report(undefined));
              }
            } catch {
              // fallback without body clone
            }
            return report(undefined);
          },
          (err) => {
            const currentClient = state.client;
            if (currentClient && currentClient.options.enabled) {
              currentClient.logNetwork(
                {
                  method,
                  url,
                  durationMs: Date.now() - startedAt,
                  error: err instanceof Error ? err.message : String(err)
                },
                resolvedTraceId
              );
            }
            throw err;
          }
        );
      };
      state.hooksInstalled.fetch = true;
    }

    const XHR = rootGlobal.XMLHttpRequest || (typeof XMLHttpRequest !== 'undefined' ? XMLHttpRequest : null);
    if (!state.hooksInstalled.xhr && XHR && XHR.prototype) {
      const origOpen = XHR.prototype.open;
      const origSend = XHR.prototype.send;
      const origSetHeader = XHR.prototype.setRequestHeader;

      XHR.prototype.open = function (
        this: XMLHttpRequest & { __lb?: Record<string, any>; __lbSkip?: boolean },
        method: string,
        url: string | URL,
        ...rest: any[]
      ) {
        if (rootGlobal.__lbInsideFetchSync > 0 || !state.client || !state.client.options.enabled) {
          this.__lbSkip = true;
        } else {
          this.__lbSkip = false;
          this.__lb = {
            method: String(method || 'GET').toUpperCase(),
            url: String(url),
            traceId: createTraceId(),
            requestHeaders: {} as Record<string, string>
          };
        }
        return (origOpen as any).apply(this, [method, url, ...rest]);
      };

      XHR.prototype.setRequestHeader = function (
        this: XMLHttpRequest & { __lb?: Record<string, any>; __lbSkip?: boolean },
        name: string,
        value: string
      ) {
        if (!this.__lbSkip && this.__lb) {
          const lower = String(name).toLowerCase();
          this.__lb.requestHeaders[lower] = String(value);
          if (lower === 'x-trace-id') {
            this.__lb.traceId = String(value);
          }
        }
        return origSetHeader.call(this, name, value);
      };

      XHR.prototype.send = function (
        this: XMLHttpRequest & { __lb?: Record<string, any>; __lbSkip?: boolean },
        body?: Document | XMLHttpRequestBodyInit | null
      ) {
        const meta = this.__lbSkip ? undefined : this.__lb;
        const handledByAxios =
          meta && rootGlobal.__lbAxiosTraces && typeof rootGlobal.__lbAxiosTraces.has === 'function'
            ? rootGlobal.__lbAxiosTraces.has(meta.traceId)
            : false;

        if (meta && !handledByAxios && meta.url.indexOf('/api/logs/ingest') === -1) {
          meta.startedAt = Date.now();
          if (typeof body === 'string') {
            meta.requestBody = safeParseJsonOrText(body);
          }
          if (!meta.requestHeaders['x-trace-id']) {
            try {
              origSetHeader.call(this, 'x-trace-id', meta.traceId);
              meta.requestHeaders['x-trace-id'] = meta.traceId;
            } catch {
              // ignore
            }
          }
          let reported = false;
          const onDone = () => {
            if (reported) return;
            reported = true;
            const currentClient = state.client;
            if (!currentClient || !currentClient.options.enabled) return;
            const durationMs = Date.now() - (meta.startedAt || Date.now());
            let responseBody: unknown = undefined;
            try {
              if (!this.responseType || this.responseType === 'text') {
                responseBody = safeParseJsonOrText(String(this.responseText || ''));
              }
            } catch {
              // ignore
            }
            currentClient.logNetwork(
              {
                method: meta.method,
                url: meta.url,
                status: this.status,
                durationMs,
                requestHeaders: meta.requestHeaders,
                requestBody: meta.requestBody,
                responseBody,
                error: this.status === 0 ? 'Network Error / Aborted' : undefined
              },
              meta.traceId
            );
          };
          if (typeof this.addEventListener === 'function') {
            this.addEventListener('readystatechange', () => {
              if (this.readyState === 4) onDone();
            });
            this.addEventListener('loadend', onDone);
          } else {
            const prev = this.onreadystatechange;
            this.onreadystatechange = function (ev) {
              if (this.readyState === 4) onDone();
              if (typeof prev === 'function') prev.call(this, ev);
            };
          }
        }
        return origSend.call(this, body);
      };
      state.hooksInstalled.xhr = true;
    }
  }

  // 3. Built-in RN RPC methods
  if (options.registerBuiltins !== false) {
    client.registerMethod({
      name: 'rn.getRuntimeInfo',
      group: 'RN 内置',
      description: '查看当前 React Native 运行时环境信息（Hermes / DEV 状态）',
      sampleParams: {},
      handler: () => ({
        isHermes: Boolean(rootGlobal.HermesInternal),
        isDev: Boolean(rootGlobal.__DEV__),
        deviceName: client.options.deviceName,
        os: client.options.os || 'unknown'
      })
    });

    if (options.asyncStorage) {
      const storage = options.asyncStorage;
      client.registerMethod({
        name: 'rn.getStorageAll',
        group: 'RN 内置',
        description: '读取 AsyncStorage 全部键值',
        sampleParams: {},
        handler: async () => {
          const keys = await storage.getAllKeys();
          const pairs = await storage.multiGet(keys);
          const result: Record<string, string | null> = {};
          for (let i = 0; i < pairs.length; i++) {
            result[pairs[i][0]] = pairs[i][1];
          }
          return result;
        }
      });

      client.registerMethod({
        name: 'rn.setStorage',
        group: 'RN 内置',
        description: '写入 AsyncStorage 键值',
        sampleParams: { key: 'debug_env', value: 'staging' },
        handler: async (params: { key: string; value: string }) => {
          if (!params || !params.key) throw new Error('Missing key');
          await storage.setItem(params.key, String(params.value !== undefined ? params.value : ''));
          return { ok: true };
        }
      });

      client.registerMethod({
        name: 'rn.clearStorage',
        group: 'RN 内置',
        description: '清空 AsyncStorage',
        sampleParams: {},
        handler: async () => {
          await storage.clear();
          return { cleared: true };
        }
      });
    }
  }

  return client;
}

export * from '@logbridge/sdk-core';
