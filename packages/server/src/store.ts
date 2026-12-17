import type {
  ClientDeviceInfo,
  HubStats,
  LogEntry,
  RpcHistoryRecord,
  RpcMethodDescriptor
} from '@logbridge/protocol';

export class HubStore {
  public readonly bufferCapacity: number;
  private logs: LogEntry[] = [];
  private devices = new Map<string, ClientDeviceInfo>();
  private rpcHistory: RpcHistoryRecord[] = [];
  private totalLogsReceived = 0;

  constructor(bufferCapacity = 20000) {
    this.bufferCapacity = bufferCapacity;
  }

  public upsertDevice(
    info: Omit<ClientDeviceInfo, 'connectedAt' | 'lastSeenAt' | 'online'>,
    online = true
  ): ClientDeviceInfo {
    const existing = this.devices.get(info.clientId);
    const now = Date.now();
    const record: ClientDeviceInfo = {
      ...info,
      connectedAt: existing?.connectedAt ?? now,
      lastSeenAt: now,
      online
    };
    this.devices.set(info.clientId, record);
    return record;
  }

  public updateDeviceMethods(clientId: string, methods: RpcMethodDescriptor[]): ClientDeviceInfo | null {
    const dev = this.devices.get(clientId);
    if (!dev) return null;
    dev.methods = methods;
    dev.lastSeenAt = Date.now();
    return dev;
  }

  public markDeviceOffline(clientId: string): ClientDeviceInfo | null {
    const dev = this.devices.get(clientId);
    if (!dev) return null;
    dev.online = false;
    dev.lastSeenAt = Date.now();
    return dev;
  }

  public touchDevice(clientId: string): void {
    const dev = this.devices.get(clientId);
    if (dev) {
      dev.lastSeenAt = Date.now();
    }
  }

  public removeDevice(clientId: string): boolean {
    return this.devices.delete(clientId);
  }

  public clearOfflineDevices(): string[] {
    const removed: string[] = [];
    for (const [id, dev] of this.devices.entries()) {
      if (!dev.online && dev.platform !== 'backend') {
        this.devices.delete(id);
        removed.push(id);
      }
    }
    return removed;
  }

  public findMatchingDevices(criteria: {
    platform: string;
    appName: string;
    deviceName: string;
    excludeClientId?: string;
  }): ClientDeviceInfo[] {
    const matched: ClientDeviceInfo[] = [];
    for (const dev of this.devices.values()) {
      if (criteria.excludeClientId && dev.clientId === criteria.excludeClientId) continue;
      if (
        dev.platform === criteria.platform &&
        dev.appName === criteria.appName &&
        dev.deviceName === criteria.deviceName
      ) {
        matched.push(dev);
      }
    }
    return matched;
  }

  public getDevice(clientId: string): ClientDeviceInfo | undefined {
    return this.devices.get(clientId);
  }

  public getDevices(): ClientDeviceInfo[] {
    return Array.from(this.devices.values()).sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return b.lastSeenAt - a.lastSeenAt;
    });
  }

  public appendLogs(entries: LogEntry[]): LogEntry[] {
    if (entries.length === 0) return [];
    for (const entry of entries) {
      this.logs.push(entry);
      this.totalLogsReceived++;
    }
    if (this.logs.length > this.bufferCapacity) {
      this.logs.splice(0, this.logs.length - this.bufferCapacity);
    }
    return entries;
  }

  public getLogs(limit = 500): LogEntry[] {
    if (this.logs.length <= limit) return [...this.logs];
    return this.logs.slice(this.logs.length - limit);
  }

  public getAllLogs(): LogEntry[] {
    return [...this.logs];
  }

  public clearLogs(): void {
    this.logs = [];
  }

  public recordRpc(record: RpcHistoryRecord): RpcHistoryRecord {
    this.rpcHistory.unshift(record);
    if (this.rpcHistory.length > 200) {
      this.rpcHistory.length = 200;
    }
    return record;
  }

  public getRpcHistory(limit = 50): RpcHistoryRecord[] {
    return this.rpcHistory.slice(0, limit);
  }

  public getStats(): HubStats {
    const allDevices = Array.from(this.devices.values());
    const onlineApps = allDevices.filter((d) => d.online && d.platform !== 'backend').length;
    const onlineBackends = allDevices.filter((d) => d.online && d.platform === 'backend').length;
    const errorCount = this.logs.filter((l) => l.level === 'error').length;
    const rpcTotal = this.rpcHistory.length;
    const rpcSuccessCount = this.rpcHistory.filter((r) => r.ok).length;
    const avgRpcDurationMs =
      rpcTotal > 0
        ? Math.round(this.rpcHistory.reduce((acc, r) => acc + r.durationMs, 0) / rpcTotal)
        : 0;

    return {
      onlineApps,
      onlineBackends,
      totalLogs: this.totalLogsReceived,
      bufferCapacity: this.bufferCapacity,
      errorCount,
      rpcTotal,
      rpcSuccessCount,
      avgRpcDurationMs
    };
  }
}
