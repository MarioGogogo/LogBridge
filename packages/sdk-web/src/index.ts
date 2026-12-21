import {
  LogBridgeClient,
  createTraceId,
  type LogBridgeClientOptions
} from '@logbridge/sdk-core';

export interface WebLogBridgeOptions
  extends Omit<LogBridgeClientOptions, 'platform' | 'deviceName'> {
  deviceName?: string;
  hookNetwork?: boolean;
  hookErrors?: boolean;
  hookConsole?: boolean;
  registerBuiltins?: boolean;
  /** Allow executing JS expressions remotely (default false for safety) */
  allowEval?: boolean;
}

function detectWebDeviceName(): string {
  if (typeof navigator === 'undefined') return 'WebView Client';
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return 'iPhone WebView';
  if (/iPad/i.test(ua)) return 'iPad WebView';
  if (/Android/i.test(ua)) return 'Android WebView';
  if (/Mac OS X/i.test(ua)) return 'macOS WebView';
  if (/Windows/i.test(ua)) return 'Windows WebView';
  return 'Web Browser';
}

const MAX_JSON_PARSE_LENGTH = 200000;
const MAX_TEXT_FALLBACK_LENGTH = 8000;

function parseMaybeJson(text: string): unknown {
  const fullText = String(text || '');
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
      // fall through
    }
  }
  if (fullText.length > MAX_TEXT_FALLBACK_LENGTH) {
    return `${fullText.slice(0, MAX_TEXT_FALLBACK_LENGTH)}... [truncated ${fullText.length - MAX_TEXT_FALLBACK_LENGTH} chars]`;
  }
  return fullText;
}

// A diagnostic session may be stopped and started again without reloading the page.
class WebClient extends LogBridgeClient {
  readonly cleanups: Array<() => void> = [];

  override destroy() {
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    super.destroy();
  }
}

export function initWebLogBridge(options: WebLogBridgeOptions): LogBridgeClient {
  const client = new WebClient({
    ...options,
    platform: 'webview',
    deviceName: options.deviceName || detectWebDeviceName(),
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined
  });

  if (!client.options.enabled || typeof window === 'undefined') {
    return client;
  }

  // 1. Hook global runtime errors
  if (options.hookErrors !== false) {
    // Resource errors do not bubble. Observe them before the target's handler.
    const onError = (event: ErrorEvent) => {
      const target = event.target;
      if (target instanceof HTMLScriptElement || target instanceof HTMLLinkElement || target instanceof HTMLImageElement) {
        const source = target instanceof HTMLLinkElement ? target.href :
          target instanceof HTMLImageElement ? target.currentSrc || target.src : target.src;
        if (!source) return;
        // Avoid sending signed query strings or inline resource contents.
        const url = source.replace(/^(data|blob):.*/is, '$1:[omitted]').split(/[?#]/)[0];
        client.log('error', `资源加载失败 [${target.tagName}] ${url}`, {
          category: 'error',
          payload: { tag: target.tagName, url, page: location.pathname }
        });
        return;
      }
      if (!(event instanceof ErrorEvent)) return;
      const file = event.filename?.split(/[?#]/)[0];
      const position = file ? ` (${file}:${event.lineno}:${event.colno})` : '';
      client.logError(event.error ?? event.message, `Window Error${position}`);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      client.logError(event.reason, 'Unhandled Promise Rejection');
    };
    window.addEventListener('error', onError, true);
    window.addEventListener('unhandledrejection', onRejection);
    client.cleanups.push(() => {
      window.removeEventListener('error', onError, true);
      window.removeEventListener('unhandledrejection', onRejection);
    });
  }

  // 2. Hook console output
  if (options.hookConsole !== false) {
    hookConsole(client);
  }

  // 3. Hook fetch & XHR
  if (options.hookNetwork !== false) {
    hookFetch(client);
    hookXhr(client);
  }

  // 4. Built-in RPC methods for WebView debugging

  // 3. Built-in RPC methods for WebView debugging
  if (options.registerBuiltins !== false) {
    client.registerMethod({
      name: 'storage.getAll',
      group: '内置工具',
      description: '读取当前页面 localStorage / sessionStorage 与 Cookie',
      sampleParams: { scope: 'localStorage' },
      handler: (params?: { scope?: 'localStorage' | 'sessionStorage' | 'all' }) => {
        const scope = params?.scope || 'all';
        const readStore = (store: Storage) => {
          const out: Record<string, string | null> = {};
          for (let i = 0; i < store.length; i++) {
            const key = store.key(i);
            if (key) out[key] = store.getItem(key);
          }
          return out;
        };
        if (scope === 'localStorage') return readStore(window.localStorage);
        if (scope === 'sessionStorage') return readStore(window.sessionStorage);
        return {
          localStorage: readStore(window.localStorage),
          sessionStorage: readStore(window.sessionStorage),
          cookie: document.cookie
        };
      }
    });

    client.registerMethod({
      name: 'storage.set',
      group: '内置工具',
      description: '写入 localStorage 键值',
      sampleParams: { key: 'debug_flag', value: 'true' },
      handler: (params: { key: string; value: string }) => {
        if (!params?.key) throw new Error('Missing required param: key');
        window.localStorage.setItem(params.key, String(params.value ?? ''));
        return { ok: true, key: params.key, value: window.localStorage.getItem(params.key) };
      }
    });

    client.registerMethod({
      name: 'storage.clear',
      group: '内置工具',
      description: '清空当前域名 localStorage',
      sampleParams: {},
      handler: () => {
        const count = window.localStorage.length;
        window.localStorage.clear();
        return { cleared: count };
      }
    });

    client.registerMethod({
      name: 'page.getInfo',
      group: '内置工具',
      description: '获取当前 WebView URL、标题、视口尺寸与 UserAgent',
      sampleParams: {},
      handler: () => ({
        href: window.location.href,
        pathname: window.location.pathname,
        hash: window.location.hash,
        title: document.title,
        viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
        userAgent: navigator.userAgent
      })
    });

    client.registerMethod({
      name: 'page.reload',
      group: '内置工具',
      description: '远程刷新当前 WebView 页面',
      sampleParams: {},
      handler: () => {
        setTimeout(() => window.location.reload(), 150);
        return { reloading: true };
      }
    });

    if (options.allowEval) {
      client.registerMethod({
        name: 'debug.eval',
        group: '内置工具',
        description: '在当前 WebView 上下文执行调试表达式（仅开发模式）',
        sampleParams: { expression: 'document.title' },
        handler: (params: { expression: string }) => {
          if (!params?.expression) throw new Error('Missing expression');
          // eslint-disable-next-line no-new-func
          const fn = new Function(`return (${params.expression})`);
          return fn();
        }
      });
    }
  }

  return client;
}

const CONSOLE_LEVELS = [
  ['debug', 'debug'],
  ['log', 'info'],
  ['info', 'info'],
  ['warn', 'warn'],
  ['error', 'error']
] as const;

const MAX_CONSOLE_LENGTH = 2048;

function formatConsoleArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return arg.stack || `${arg.name}: ${arg.message}`;
  if (typeof arg === 'undefined') return 'undefined';
  try {
    return JSON.stringify(arg) ?? String(arg);
  } catch {
    return String(arg);
  }
}

function hookConsole(client: WebClient): void {
  const wrapped: Array<[keyof Console, (...args: unknown[]) => void, (...args: unknown[]) => void]> = [];
  for (const [method, level] of CONSOLE_LEVELS) {
    const original = console[method];
    if (typeof original !== 'function') continue;
    const wrapper = function (this: Console, ...args: unknown[]) {
      try {
        const text = args.slice(0, 8).map(formatConsoleArg).filter(Boolean).join(' ');
        if (text) {
          client.log(level, text.slice(0, MAX_CONSOLE_LENGTH), { category: 'console' });
        }
      } catch {
        // 日志采集失败不能影响业务输出。
      }
      return original.apply(this, args);
    };
    console[method] = wrapper;
    wrapped.push([method, wrapper, original]);
  }
  client.cleanups.push(() => {
    for (const [method, wrapper, original] of wrapped) {
      if (console[method] === wrapper) console[method] = original;
    }
  });
}

function hookFetch(client: WebClient): void {
  if (typeof window.fetch !== 'function') return;
  const original = window.fetch;
  const origFetch = original.bind(window);

  const wrappedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    // Skip logging internal LogBridge ingest/hub requests
    if (url.includes('/api/logs/ingest')) {
      return origFetch(input, init);
    }

    const method = (init?.method || (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET')).toUpperCase();
    const traceId = createTraceId();
    const headers = new Headers(init?.headers || (typeof input !== 'string' && !(input instanceof URL) ? input.headers : undefined));
    if (!headers.has('x-trace-id')) {
      headers.set('x-trace-id', traceId);
    }

    const startedAt = Date.now();
    const reqHeaders: Record<string, string> = {};
    headers.forEach((v, k) => {
      reqHeaders[k] = v;
    });

    let reqBody: unknown = undefined;
    if (typeof init?.body === 'string') {
      reqBody = parseMaybeJson(init.body);
    }

    try {
      const res = await origFetch(input, { ...init, headers });
      const durationMs = Date.now() - startedAt;
      let resBody: unknown = undefined;
      try {
        const cloned = res.clone();
        const text = await cloned.text();
        resBody = parseMaybeJson(text);
      } catch {
        // opaque response
      }

      const resHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        resHeaders[k] = v;
      });

      client.logNetwork(
        {
          method,
          url,
          status: res.status,
          durationMs,
          requestHeaders: reqHeaders,
          requestBody: reqBody,
          responseHeaders: resHeaders,
          responseBody: resBody
        },
        headers.get('x-trace-id') || traceId
      );
      return res;
    } catch (err) {
      client.logNetwork(
        {
          method,
          url,
          durationMs: Date.now() - startedAt,
          requestHeaders: reqHeaders,
          requestBody: reqBody,
          error: err instanceof Error ? err.message : String(err)
        },
        headers.get('x-trace-id') || traceId
      );
      throw err;
    }
  };
  window.fetch = wrappedFetch;
  client.cleanups.push(() => {
    if (window.fetch === wrappedFetch) window.fetch = original;
  });
}

function hookXhr(client: WebClient): void {
  if (typeof XMLHttpRequest === 'undefined') return;
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;

  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest & { __lb?: Record<string, any> },
    method: string,
    url: string | URL,
    ...rest: any[]
  ) {
    this.__lb = {
      method: method.toUpperCase(),
      url: String(url),
      traceId: createTraceId(),
      requestHeaders: {} as Record<string, string>
    };
    return (origOpen as any).apply(this, [method, url, ...rest]);
  };

  XMLHttpRequest.prototype.setRequestHeader = function (
    this: XMLHttpRequest & { __lb?: Record<string, any> },
    name: string,
    value: string
  ) {
    if (this.__lb) {
      this.__lb.requestHeaders[name.toLowerCase()] = value;
      if (name.toLowerCase() === 'x-trace-id') {
        this.__lb.traceId = value;
      }
    }
    return origSetHeader.call(this, name, value);
  };

  XMLHttpRequest.prototype.send = function (
    this: XMLHttpRequest & { __lb?: Record<string, any> },
    body?: Document | XMLHttpRequestBodyInit | null
  ) {
    const meta = this.__lb;
    if (meta && !meta.url.includes('/api/logs/ingest')) {
      meta.startedAt = Date.now();
      meta.requestBody = typeof body === 'string' ? parseMaybeJson(body) : undefined;
      if (!meta.requestHeaders['x-trace-id']) {
        try {
          origSetHeader.call(this, 'x-trace-id', meta.traceId);
          meta.requestHeaders['x-trace-id'] = meta.traceId;
        } catch {
          // ignore if XHR state invalid
        }
      }
      this.addEventListener('loadend', () => {
        const durationMs = Date.now() - (meta.startedAt || Date.now());
        let resBody: unknown = undefined;
        try {
          if (this.responseType === '' || this.responseType === 'text') {
            resBody = parseMaybeJson(String(this.responseText || ''));
          }
        } catch {
          // ignore
        }
        client.logNetwork(
          {
            method: meta.method,
            url: meta.url,
            status: this.status,
            durationMs,
            requestHeaders: meta.requestHeaders,
            requestBody: meta.requestBody,
            responseBody: resBody,
            error: this.status === 0 ? 'Network Error / Aborted' : undefined
          },
          meta.traceId
        );
      });
    }
    return origSend.call(this, body);
  };
  const xhr = XMLHttpRequest.prototype;
  const { open, send, setRequestHeader } = xhr;
  client.cleanups.push(() => {
    if (xhr.open === open) xhr.open = origOpen;
    if (xhr.send === send) xhr.send = origSend;
    if (xhr.setRequestHeader === setRequestHeader) xhr.setRequestHeader = origSetHeader;
  });
}

/**
 * Vue 3 plugin helper: captures Vue component errors and injects $logbridge
 */
export function createVueLogBridgePlugin(client: LogBridgeClient) {
  return {
    install(app: { config: { errorHandler?: any; globalProperties: Record<string, any> } }) {
      const prevHandler = app.config.errorHandler;
      app.config.errorHandler = (err: unknown, instance: unknown, info: string) => {
        client.logError(err, `Vue Error (${info})`);
        if (typeof prevHandler === 'function') {
          prevHandler(err, instance, info);
        }
      };
      app.config.globalProperties.$logbridge = client;
    }
  };
}

export * from '@logbridge/sdk-core';
