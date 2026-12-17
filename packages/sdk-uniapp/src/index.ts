import {
  LogBridgeClient,
  createTraceId,
  type LogBridgeClientOptions,
  type SocketFactory,
  type SocketLike
} from '@logbridge/sdk-core';

export interface UniLike {
  connectSocket(opts: { url: string }): {
    send(opts: { data: string }): void;
    close(opts?: { code?: number; reason?: string }): void;
    onOpen(cb: () => void): void;
    onMessage(cb: (res: { data: string | ArrayBuffer }) => void): void;
    onClose(cb: () => void): void;
    onError(cb: (err: unknown) => void): void;
  };
  addInterceptor?(api: string, interceptor: Record<string, any>): void;
  getSystemInfoSync?(): Record<string, any>;
  getStorageInfoSync?(): { keys: string[]; currentSize?: number; limitSize?: number };
  getStorageSync?(key: string): unknown;
  setStorageSync?(key: string, data: unknown): void;
  clearStorageSync?(): void;
  navigateTo?(opts: { url: string }): void;
}

export interface UniAppLogBridgeOptions
  extends Omit<LogBridgeClientOptions, 'platform' | 'deviceName' | 'socketFactory'> {
  /** Pass global `uni` object if not on globalThis */
  uniInstance?: UniLike;
  deviceName?: string;
  hookUniRequest?: boolean;
  registerBuiltins?: boolean;
}

export function createUniSocketFactory(uniObj: UniLike): SocketFactory {
  return (url: string): SocketLike => {
    const task = uniObj.connectSocket({ url });
    return {
      send: (data: string) => task.send({ data }),
      close: () => task.close(),
      onOpen: (cb) => task.onOpen(() => cb()),
      onMessage: (cb) =>
        task.onMessage((res) => {
          const text = typeof res.data === 'string' ? res.data : String(res.data);
          cb(text);
        }),
      onClose: (cb) => task.onClose(() => cb()),
      onError: (cb) => task.onError((err) => cb(err))
    };
  };
}

export function initUniAppLogBridge(options: UniAppLogBridgeOptions): LogBridgeClient {
  const uniObj: UniLike | undefined = options.uniInstance || (globalThis as any).uni;
  const sysInfo = uniObj?.getSystemInfoSync ? uniObj.getSystemInfoSync() : {};

  const deviceName =
    options.deviceName ||
    [sysInfo.brand, sysInfo.model, sysInfo.uniPlatform || 'UniApp'].filter(Boolean).join(' ') ||
    'UniApp Device';

  const client = new LogBridgeClient({
    ...options,
    platform: 'uniapp',
    deviceName,
    os: sysInfo.system || sysInfo.platform,
    appVersion: sysInfo.appVersion,
    socketFactory: uniObj?.connectSocket ? createUniSocketFactory(uniObj) : undefined
  });

  if (!client.options.enabled || !uniObj) {
    return client;
  }

  // Hook uni.request via official uni.addInterceptor
  if (options.hookUniRequest !== false && typeof uniObj.addInterceptor === 'function') {
    uniObj.addInterceptor('request', {
      invoke(args: Record<string, any>) {
        const traceId = createTraceId();
        args.header = args.header || {};
        if (!args.header['x-trace-id']) {
          args.header['x-trace-id'] = traceId;
        }
        const startedAt = Date.now();
        const origSuccess = args.success;
        const origFail = args.fail;

        args.success = (res: any) => {
          client.logNetwork(
            {
              method: (args.method || 'GET').toUpperCase(),
              url: args.url,
              status: res.statusCode,
              durationMs: Date.now() - startedAt,
              requestHeaders: args.header,
              requestBody: args.data,
              responseHeaders: res.header,
              responseBody: res.data
            },
            args.header['x-trace-id']
          );
          if (typeof origSuccess === 'function') origSuccess(res);
        };

        args.fail = (err: any) => {
          client.logNetwork(
            {
              method: (args.method || 'GET').toUpperCase(),
              url: args.url,
              durationMs: Date.now() - startedAt,
              requestHeaders: args.header,
              requestBody: args.data,
              error: err?.errMsg || String(err)
            },
            args.header['x-trace-id']
          );
          if (typeof origFail === 'function') origFail(err);
        };
      }
    });
  }

  // Built-in UniApp RPC methods
  if (options.registerBuiltins !== false) {
    client.registerMethod({
      name: 'uni.getSystemInfo',
      group: 'UniApp 内置',
      description: '获取 uni.getSystemInfoSync 设备与运行环境信息',
      sampleParams: {},
      handler: () => (uniObj.getSystemInfoSync ? uniObj.getSystemInfoSync() : {})
    });

    client.registerMethod({
      name: 'uni.getStorageAll',
      group: 'UniApp 内置',
      description: '读取全部 UniApp 本地缓存键值',
      sampleParams: {},
      handler: () => {
        if (!uniObj.getStorageInfoSync || !uniObj.getStorageSync) return {};
        const info = uniObj.getStorageInfoSync();
        const data: Record<string, unknown> = {};
        for (const key of info.keys || []) {
          data[key] = uniObj.getStorageSync(key);
        }
        return { info, data };
      }
    });

    client.registerMethod({
      name: 'uni.setStorage',
      group: 'UniApp 内置',
      description: '写入 UniApp 本地缓存',
      sampleParams: { key: 'token', value: 'dev_token_123' },
      handler: (params: { key: string; value: unknown }) => {
        if (!params?.key) throw new Error('Missing key');
        uniObj.setStorageSync?.(params.key, params.value);
        return { ok: true, key: params.key };
      }
    });

    client.registerMethod({
      name: 'uni.clearStorage',
      group: 'UniApp 内置',
      description: '清空 UniApp 本地缓存',
      sampleParams: {},
      handler: () => {
        uniObj.clearStorageSync?.();
        return { cleared: true };
      }
    });

    client.registerMethod({
      name: 'uni.getPages',
      group: 'UniApp 内置',
      description: '获取当前 UniApp 页面路由栈（getCurrentPages）',
      sampleParams: {},
      handler: () => {
        const getPages = (globalThis as any).getCurrentPages;
        if (typeof getPages !== 'function') return { stack: [] };
        const pages = getPages() as Array<{ route?: string; options?: unknown }>;
        return {
          count: pages.length,
          stack: pages.map((p) => ({ route: p.route, options: p.options }))
        };
      }
    });

    client.registerMethod({
      name: 'uni.navigateTo',
      group: 'UniApp 内置',
      description: '远程触发页面跳转',
      sampleParams: { url: '/pages/index/index' },
      handler: (params: { url: string }) => {
        if (!params?.url) throw new Error('Missing url');
        uniObj.navigateTo?.({ url: params.url });
        return { navigatedTo: params.url };
      }
    });
  }

  return client;
}

export * from '@logbridge/sdk-core';
