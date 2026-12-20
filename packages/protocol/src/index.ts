export type PlatformType = 'webview' | 'uniapp' | 'rn' | 'backend' | 'other';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogCategory = 'native' | 'console' | 'network' | 'bridge' | 'error' | 'backend' | 'rpc';

export interface RpcParamSchema {
  key: string;
  type: 'string' | 'number' | 'boolean' | 'object' | 'array' | 'any';
  required?: boolean;
  description?: string;
  defaultValue?: unknown;
}

export interface RpcMethodDescriptor {
  name: string;
  group?: string;
  description?: string;
  params?: RpcParamSchema[];
  sampleParams?: Record<string, unknown>;
}

export interface ClientDeviceInfo {
  clientId: string;
  deviceName: string;
  appName: string;
  platform: PlatformType;
  os?: string;
  appVersion?: string;
  userAgent?: string;
  connectedAt: number;
  lastSeenAt: number;
  online: boolean;
  methods: RpcMethodDescriptor[];
}

export interface NetworkPayload {
  rpcMethod?: string;
  method: string;
  url: string;
  status?: number;
  durationMs?: number;
  requestHeaders?: Record<string, string>;
  requestBody?: unknown;
  responseHeaders?: Record<string, string>;
  responseBody?: unknown;
  error?: string;
}

export interface BridgePayload {
  namespace: string;
  method: string;
  args?: unknown[];
  result?: unknown;
  error?: string;
  durationMs?: number;
}

export interface LogEntry {
  id: string;
  ts: number;
  clientId: string;
  deviceName: string;
  platform: PlatformType;
  level: LogLevel;
  category: LogCategory;
  message: string;
  args?: unknown[];
  payload?: unknown;
  stack?: string;
  traceId?: string;
  service?: string;
}

export interface RpcRequestPayload {
  callId: string;
  targetClientId: string;
  method: string;
  params?: unknown;
  timeoutMs?: number;
}

export interface RpcResponsePayload {
  callId: string;
  clientId: string;
  method: string;
  ok: boolean;
  result?: unknown;
  error?: string;
  durationMs: number;
  ts: number;
}

export interface RpcHistoryRecord extends RpcResponsePayload {
  deviceName: string;
  params?: unknown;
}

export interface HubStats {
  onlineApps: number;
  onlineBackends: number;
  totalLogs: number;
  bufferCapacity: number;
  errorCount: number;
  rpcTotal: number;
  rpcSuccessCount: number;
  avgRpcDurationMs: number;
}

// Client -> Hub messages
export type ClientToHubMessage =
  | { type: 'pair:end' }
  | {
      type: 'client:hello';
      payload: Omit<ClientDeviceInfo, 'connectedAt' | 'lastSeenAt' | 'online'> & {
        /** True when clientId was auto-generated rather than explicitly configured */
        autoClientId?: boolean;
        pairing?: { token?: string };
      };
    }
  | {
      type: 'client:methods';
      payload: {
        clientId: string;
        methods: RpcMethodDescriptor[];
      };
    }
  | {
      type: 'log:batch';
      payload: {
        entries: LogEntry[];
      };
    }
  | {
      type: 'rpc:response';
      payload: RpcResponsePayload;
    }
  | {
      type: 'ping';
      ts: number;
    };

// Hub -> Client messages
export type HubToClientMessage =
  | { type: 'pair:code'; payload: { code: string; ttl: number } }
  | {
      type: 'hub:welcome';
      payload: {
        clientId: string;
        serverTime: number;
        pairingToken?: string;
        nativeGrant?: { token: string; ttlMs: number };
      };
    }
  | {
      type: 'hub:replaced';
      payload: {
        reason?: string;
      };
    }
  | {
      type: 'rpc:request';
      payload: RpcRequestPayload;
    }
  | {
      type: 'pong';
      ts: number;
    };

// Hub -> Dashboard messages
export type HubToDashboardMessage =
  | { type: 'pair:result'; payload: { clientId: string } | { error: string } }
  | {
      type: 'dashboard:init';
      payload: {
        devices: ClientDeviceInfo[];
        logs: LogEntry[];
        rpcHistory: RpcHistoryRecord[];
        stats: HubStats;
        serverInfo: {
          port: number;
          lanIps: string[];
        };
      };
    }
  | {
      type: 'device:update';
      payload: ClientDeviceInfo;
    }
  | {
      type: 'devices:sync';
      payload: {
        devices: ClientDeviceInfo[];
        stats: HubStats;
      };
    }
  | {
      type: 'log:push';
      payload: {
        entries: LogEntry[];
        stats: HubStats;
      };
    }
  | {
      type: 'logs:cleared';
      payload: {
        keepClientIds?: string[];
        stats: HubStats;
      };
    }
  | {
      type: 'rpc:result';
      payload: {
        record: RpcHistoryRecord;
        stats: HubStats;
      };
    }
  | {
      type: 'pong';
      ts: number;
    };

// Dashboard -> Hub messages
export type DashboardToHubMessage =
  | { type: 'pair:claim'; payload: { code: string } }
  | {
      type: 'rpc:request';
      payload: RpcRequestPayload;
    }
  | {
      type: 'ping';
      ts: number;
    };

/** Native reports may also be delivered as scoped log entries. */
export interface NativeReport {
  schemaVersion: 1;
  eventId: string;
  sessionId: string;
  bundleRunId?: string;
  platform: 'rn';
  os: 'android' | 'ios';
  name: string;
  ts: number;
  receivedAt: number;
  replay?: boolean;
  app?: { version?: string; build?: string };
  bundle?: { source?: string; version?: string };
  details?: {
    module?: string;
    method?: string;
    code?: string | number;
    threadId?: number;
    traceId?: string;
    stack?: string;
    outcome?: string;
    reason?: string;
  };
}
