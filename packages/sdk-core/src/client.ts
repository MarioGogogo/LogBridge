import type {
  BridgePayload,
  ClientToHubMessage,
  HubToClientMessage,
  LogCategory,
  LogEntry,
  LogLevel,
  NetworkPayload,
  PlatformType,
  RpcMethodDescriptor,
  RpcRequestPayload
} from '@logbridge/protocol';
import { createId } from './id.js';
import { formatArgsPreview, safeSerialize } from './serializer.js';

export interface SocketLike {
  send(data: string): void;
  close(): void;
  onOpen(cb: () => void): void;
  onMessage(cb: (data: string) => void): void;
  onClose(cb: (code?: number) => void): void;
  onError(cb: (err: unknown) => void): void;
}

export type SocketFactory = (url: string) => SocketLike;

export interface RpcMethodRegistration extends RpcMethodDescriptor {
  handler: (params: any) => unknown | Promise<unknown>;
}

export interface LogBridgeClientOptions {
  /** Hub WebSocket URL, e.g. ws://192.168.1.10:9527/ws */
  serverUrl: string;
  clientId?: string;
  deviceName: string;
  appName?: string;
  platform: PlatformType;
  os?: string;
  appVersion?: string;
  userAgent?: string;
  /** Disable in production builds */
  enabled?: boolean;
  /** Auto hook global console.* */
  hookConsole?: boolean;
  /** Opt in only for trusted diagnostics. JSON bodies may contain credentials. */
  fullNetworkPayload?: boolean;
  /** Max buffered offline logs */
  maxQueueSize?: number;
  /** Flush batch interval in ms */
  flushIntervalMs?: number;
  /** Custom transport factory (required for UniApp, optional on Web/RN) */
  socketFactory?: SocketFactory;
  /** Wait for a matching hub:welcome before sending logs, accepting RPC or reporting connected. */
  waitForWelcome?: boolean;
  /** Opt into pairing. The code lifetime is in seconds. */
  onNativeGrant?: (token: string, ttlMs: number) => void;
  onPairingCode?: (code: string, ttl: number) => void;
  /** Transport ready, waiting to reconnect, or permanently stopped. */
  onConnectionChange?: (state: 'connected' | 'connecting' | 'stopped') => void;
}

export function createStandardSocketFactory(): SocketFactory {
  return (url: string): SocketLike => {
    const ws = new WebSocket(url);
    return {
      send: (data: string) => ws.send(data),
      close: () => ws.close(),
      onOpen: (cb) => {
        ws.onopen = () => cb();
      },
      onMessage: (cb) => {
        ws.onmessage = (evt) => {
          const text = typeof evt.data === 'string' ? evt.data : String(evt.data);
          cb(text);
        };
      },
      onClose: (cb) => {
        ws.onclose = (evt) => cb(typeof evt?.code === 'number' ? evt.code : undefined);
      },
      onError: (cb) => {
        ws.onerror = (err) => cb(err);
      }
    };
  };
}

export class LogBridgeClient {
  public readonly clientId: string;
  public readonly options: Required<
    Pick<
      LogBridgeClientOptions,
      'serverUrl' | 'deviceName' | 'appName' | 'platform' | 'enabled' | 'maxQueueSize' | 'flushIntervalMs'
    >
  > &
    LogBridgeClientOptions;

  private socket: SocketLike | null = null;
  private pairingToken?: string;
  private isConnected = false;
  private isDestroyed = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;

  private logQueue: LogEntry[] = [];
  private methods = new Map<string, RpcMethodRegistration>();
  private originalConsole: Partial<Record<'debug' | 'log' | 'info' | 'warn' | 'error', (...args: unknown[]) => void>> = {};
  private consoleHooked = false;
  private readonly autoClientId: boolean;

  constructor(options: LogBridgeClientOptions) {
    this.autoClientId = !options.clientId;
    this.clientId = options.clientId || createId(options.platform);
    this.options = {
      ...options,
      appName: options.appName || 'App',
      enabled: options.enabled ?? true,
      maxQueueSize: options.maxQueueSize ?? 500,
      flushIntervalMs: options.flushIntervalMs ?? 120
    };

    if (this.options.enabled) {
      if (options.hookConsole !== false) {
        this.installConsoleHook();
      }
      this.startFlushLoop();
      this.connect();
    }
  }

  public get connected(): boolean {
    return this.isConnected;
  }

  public connect(): void {
    if (!this.options.enabled || this.isDestroyed) return;
    if (this.socket) return;

    const separator = this.options.serverUrl.includes('?') ? '&' : '?';
    const fullUrl = `${this.options.serverUrl}${separator}role=client&clientId=${encodeURIComponent(this.clientId)}`;
    const factory = this.options.socketFactory || createStandardSocketFactory();

    let sock: SocketLike;
    try {
      sock = factory(fullUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.socket = sock;

    sock.onOpen(() => {
      if (this.socket !== sock || this.isDestroyed) return;
      this.sendMessage({
        type: 'client:hello',
        payload: {
          clientId: this.clientId,
          autoClientId: this.autoClientId,
          pairing: this.options.onPairingCode ? { token: this.pairingToken } : undefined,
          deviceName: this.options.deviceName,
          appName: this.options.appName,
          platform: this.options.platform,
          os: this.options.os,
          appVersion: this.options.appVersion,
          userAgent: this.options.userAgent,
          methods: this.getMethodDescriptors()
        }
      });
      if (!this.options.waitForWelcome && !this.options.onPairingCode) this.markConnected();
    });

    sock.onMessage((raw) => {
      if (this.socket !== sock || this.isDestroyed) return;
      try {
        const msg = JSON.parse(raw) as HubToClientMessage;
        this.handleHubMessage(msg);
      } catch {
        // ignore malformed server frame
      }
    });

    sock.onClose((code) => {
      if (this.socket !== sock) return;
      if (code === 4000) {
        // Replaced by a newer session on the server — do not reconnect
        this.destroy();
        return;
      }
      this.cleanupSocket();
      this.scheduleReconnect();
      this.notifyConnectionChange('connecting');
    });

    sock.onError(() => {
      // onClose will trigger reconnect
    });
  }

  public destroy(): void {
    if (this.isDestroyed) return;
    if (this.pairingToken) this.sendMessage({ type: 'pair:end' });
    this.pairingToken = undefined;
    this.isDestroyed = true;
    this.uninstallConsoleHook();
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.cleanupSocket();
    this.notifyConnectionChange('stopped');
  }

  private notifyConnectionChange(state: 'connected' | 'connecting' | 'stopped'): void {
    try {
      this.options.onConnectionChange?.(state);
    } catch {
      // A UI listener must not interrupt transport cleanup or reconnection.
    }
  }

  public registerMethod(reg: RpcMethodRegistration): () => void {
    this.methods.set(reg.name, reg);
    this.syncMethodsToHub();
    return () => this.unregisterMethod(reg.name);
  }

  public unregisterMethod(name: string): void {
    if (this.methods.delete(name)) {
      this.syncMethodsToHub();
    }
  }

  public getMethodDescriptors(): RpcMethodDescriptor[] {
    return Array.from(this.methods.values()).map(({ handler: _handler, ...desc }) => desc);
  }

  public log(
    level: LogLevel,
    message: string,
    extra?: {
      category?: LogCategory;
      args?: unknown[];
      payload?: unknown;
      stack?: string;
      traceId?: string;
    }
  ): void {
    if (!this.options.enabled) return;
    if (this.options.onPairingCode && !this.pairingToken) return;
    const payloadSerializeOpts =
      extra?.category === 'network'
        ? { maxDepth: 16, maxArrayLength: 500, maxKeys: 200, maxStringLength: 16000 }
        : undefined;
    let payload: unknown;
    if (extra?.payload !== undefined) {
      if (this.options.fullNetworkPayload && extra.category === 'network') {
        try {
          // Snapshot JSON before the caller can mutate it. Fall back for cycles and BigInt.
          payload = JSON.parse(JSON.stringify(extra.payload));
        } catch {
          payload = safeSerialize(extra.payload, payloadSerializeOpts);
        }
      } else {
        payload = safeSerialize(extra.payload, payloadSerializeOpts);
      }
    }
    const entry: LogEntry = {
      id: createId('log'),
      ts: Date.now(),
      clientId: this.clientId,
      deviceName: this.options.deviceName,
      platform: this.options.platform,
      level,
      category: extra?.category || 'console',
      message,
      args: extra?.args ? (safeSerialize(extra.args) as unknown[]) : undefined,
      payload,
      stack: extra?.stack,
      traceId: extra?.traceId
    };

    this.logQueue.push(entry);
    if (this.logQueue.length > this.options.maxQueueSize) {
      this.logQueue.splice(0, this.logQueue.length - this.options.maxQueueSize);
    }
    if (this.logQueue.length >= 20) {
      this.flush();
    }
  }

  public logNetwork(network: NetworkPayload, traceId?: string): void {
    const isErr = Boolean(network.error) || (typeof network.status === 'number' && network.status >= 400);
    const isSlow = typeof network.durationMs === 'number' && network.durationMs >= 1000;
    const level: LogLevel = isErr ? 'error' : isSlow ? 'warn' : 'info';
    const statusLabel = network.error ? `ERR: ${network.error}` : `${network.status ?? 0}`;
    const durationLabel = network.durationMs !== undefined ? ` (${network.durationMs}ms)` : '';
    const label = network.rpcMethod ? `${network.url} [${network.rpcMethod}]` : network.url;
    this.log(level, `${network.method.toUpperCase()} ${label} ${statusLabel}${durationLabel}`, {
      category: 'network',
      payload: network,
      traceId
    });
  }

  public logBridge(bridge: BridgePayload, traceId?: string): void {
    const level: LogLevel = bridge.error ? 'error' : 'info';
    const duration = bridge.durationMs !== undefined ? ` 耗时 ${bridge.durationMs}ms` : '';
    const status = bridge.error ? ` 失败: ${bridge.error}` : ' OK';
    this.log(level, `${bridge.namespace}.${bridge.method}()${duration}${status}`, {
      category: 'bridge',
      payload: bridge,
      traceId
    });
  }

  public logError(err: unknown, contextMessage?: string): void {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    const msg = contextMessage ? `${contextMessage}: ${errorObj.message}` : `${errorObj.name}: ${errorObj.message}`;
    this.log('error', msg, {
      category: 'error',
      stack: errorObj.stack,
      payload: safeSerialize(errorObj)
    });
  }

  /**
   * Wrap a JSBridge or App service object so every method invocation is automatically
   * captured with args, return value, async duration, and error into the JSBridge channel.
   */
  public traceObject<T extends Record<string, any>>(target: T, namespace = 'JSBridge'): T {
    const self = this;
    const wrapFn = (fn: (...a: unknown[]) => unknown, methodName: string, owner: unknown) => {
      return function (this: unknown, ...args: unknown[]) {
        const startedAt = Date.now();
        try {
          const ret = fn.apply(this || owner, args);
          if (ret && typeof (ret as Promise<unknown>).then === 'function') {
            return (ret as Promise<unknown>).then(
              (resolved) => {
                self.logBridge({
                  namespace,
                  method: methodName,
                  args: safeSerialize(args) as unknown[],
                  result: safeSerialize(resolved),
                  durationMs: Date.now() - startedAt
                });
                return resolved;
              },
              (err) => {
                self.logBridge({
                  namespace,
                  method: methodName,
                  args: safeSerialize(args) as unknown[],
                  error: err instanceof Error ? err.message : String(err),
                  durationMs: Date.now() - startedAt
                });
                throw err;
              }
            );
          }
          self.logBridge({
            namespace,
            method: methodName,
            args: safeSerialize(args) as unknown[],
            result: safeSerialize(ret),
            durationMs: Date.now() - startedAt
          });
          return ret;
        } catch (err) {
          self.logBridge({
            namespace,
            method: methodName,
            args: safeSerialize(args) as unknown[],
            error: err instanceof Error ? err.message : String(err),
            durationMs: Date.now() - startedAt
          });
          throw err;
        }
      };
    };

    if (typeof Proxy !== 'function') {
      const wrapped: Record<string, any> = {};
      for (const key of Object.keys(target)) {
        const val = target[key];
        wrapped[key] = typeof val === 'function' ? wrapFn(val, key, target) : val;
      }
      return wrapped as T;
    }

    return new Proxy(target, {
      get(obj, prop, receiver) {
        const value = Reflect.get(obj, prop, receiver);
        if (typeof value !== 'function') return value;
        return wrapFn(value as (...a: unknown[]) => unknown, String(prop), obj);
      }
    });
  }

  public installConsoleHook(): void {
    if (this.consoleHooked || typeof console === 'undefined') return;
    const levels: Array<{ method: 'debug' | 'log' | 'info' | 'warn' | 'error'; level: LogLevel }> = [
      { method: 'debug', level: 'debug' },
      { method: 'log', level: 'info' },
      { method: 'info', level: 'info' },
      { method: 'warn', level: 'warn' },
      { method: 'error', level: 'error' }
    ];

    for (const { method, level } of levels) {
      const orig = console[method] as ((...args: unknown[]) => void) | undefined;
      if (typeof orig !== 'function') continue;
      const boundOrig = orig.bind(console);
      this.originalConsole[method] = boundOrig;
      (console as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => {
        boundOrig(...args);
        const firstErr = args.find((a) => a instanceof Error) as Error | undefined;
        this.log(level, formatArgsPreview(args), {
          category: 'console',
          args,
          stack: firstErr?.stack
        });
      };
    }
    this.consoleHooked = true;
  }

  public uninstallConsoleHook(): void {
    if (!this.consoleHooked || typeof console === 'undefined') return;
    if (this.originalConsole.debug) console.debug = this.originalConsole.debug;
    if (this.originalConsole.log) console.log = this.originalConsole.log;
    if (this.originalConsole.info) console.info = this.originalConsole.info;
    if (this.originalConsole.warn) console.warn = this.originalConsole.warn;
    if (this.originalConsole.error) console.error = this.originalConsole.error;
    this.originalConsole = {};
    this.consoleHooked = false;
  }

  public flush(): void {
    if (!this.isConnected || this.logQueue.length === 0) return;
    const batch = this.logQueue.splice(0, 50);
    this.sendMessage({
      type: 'log:batch',
      payload: { entries: batch }
    });
  }

  private async handleHubMessage(msg: HubToClientMessage): Promise<void> {
    if (msg.type === 'hub:replaced') {
      this.destroy();
      return;
    }
    if (!this.isConnected) {
      if (msg.type === 'pair:code') {
        this.pairingToken = undefined;
        this.logQueue = [];
        this.options.onPairingCode?.(msg.payload.code, msg.payload.ttl);
        return;
      }
      if (msg.type === 'hub:welcome' && msg.payload?.clientId === this.clientId) {
        if (this.options.onPairingCode && !msg.payload.pairingToken) return;
        this.pairingToken = msg.payload.pairingToken;
        const grant = msg.payload.nativeGrant;
        if (this.options.onPairingCode && this.pairingToken && grant) {
          try { this.options.onNativeGrant?.(grant.token, grant.ttlMs); } catch { /* Optional native SDK */ }
        }
        this.markConnected();
        this.syncMethodsToHub();
      }
      return;
    }
    if (msg.type === 'rpc:request') {
      await this.executeRpc(msg.payload);
    }
  }

  private markConnected(): void {
    this.isConnected = true;
    this.reconnectAttempts = 0;
    this.startHeartbeat();
    this.flush();
    this.notifyConnectionChange('connected');
  }

  private async executeRpc(req: RpcRequestPayload): Promise<void> {
    const startedAt = Date.now();
    const reg = this.methods.get(req.method);
    if (!reg) {
      this.sendMessage({
        type: 'rpc:response',
        payload: {
          callId: req.callId,
          clientId: this.clientId,
          method: req.method,
          ok: false,
          error: `Method "${req.method}" is not registered on client "${this.options.deviceName}"`,
          durationMs: Date.now() - startedAt,
          ts: Date.now()
        }
      });
      return;
    }

    try {
      const result = await reg.handler(req.params);
      const durationMs = Date.now() - startedAt;
      this.sendMessage({
        type: 'rpc:response',
        payload: {
          callId: req.callId,
          clientId: this.clientId,
          method: req.method,
          ok: true,
          result: safeSerialize(result),
          durationMs,
          ts: Date.now()
        }
      });
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      const errMsg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      this.sendMessage({
        type: 'rpc:response',
        payload: {
          callId: req.callId,
          clientId: this.clientId,
          method: req.method,
          ok: false,
          error: errMsg,
          durationMs,
          ts: Date.now()
        }
      });
    }
  }

  private syncMethodsToHub(): void {
    if (!this.isConnected) return;
    this.sendMessage({
      type: 'client:methods',
      payload: {
        clientId: this.clientId,
        methods: this.getMethodDescriptors()
      }
    });
  }

  private sendMessage(msg: ClientToHubMessage): void {
    if (!this.socket || (!this.isConnected && msg.type !== 'client:hello')) return;
    try {
      this.socket.send(JSON.stringify(msg));
    } catch {
      // ignore send errors, close handler will reconnect
    }
  }

  private startFlushLoop(): void {
    if (this.flushTimer) return;
    this.flushTimer = setInterval(() => {
      this.flush();
    }, this.options.flushIntervalMs);
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      this.sendMessage({ type: 'ping', ts: Date.now() });
    }, 15000);
  }

  private cleanupSocket(): void {
    this.isConnected = false;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.socket) {
      try {
        const socket = this.socket;
        this.socket = null;
        socket.close();
      } catch {
        // ignore
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.isDestroyed || this.reconnectTimer) return;
    const delay = Math.min(1000 * Math.pow(1.6, this.reconnectAttempts), 10000);
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }
}
