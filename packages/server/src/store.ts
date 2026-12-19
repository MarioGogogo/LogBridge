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
  private totals = new Map<string, number>();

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

  public clearOfflineDevices(visible = (_id: string) => true): string[] {
    const removed: string[] = [];
    for (const [id, dev] of this.devices.entries()) {
      if (visible(id) && !dev.online && dev.platform !== 'backend') {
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
      this.totals.set(entry.clientId, (this.totals.get(entry.clientId) ?? 0) + 1);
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

  public clearLogs(visible = (_id: string) => true): void {
    this.logs = this.logs.filter(l => !visible(l.clientId));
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

  public view(visible: (id: string) => boolean): HubStore {
    const scoped = new HubStore(this.bufferCapacity);
    scoped.devices = new Map([...this.devices].filter(([id]) => visible(id)));
    scoped.logs = this.logs.filter(l => visible(l.clientId));
    scoped.rpcHistory = this.rpcHistory.filter(r => visible(r.clientId));
    scoped.totals = new Map([...this.totals].filter(([id]) => visible(id)));
    return scoped;
  }

  public getStats(visible = (_id: string) => true): HubStats {
    const history = this.rpcHistory.filter(r => visible(r.clientId));
    const allDevices = Array.from(this.devices.values()).filter(d => visible(d.clientId));
    const onlineApps = allDevices.filter((d) => d.online && d.platform !== 'backend').length;
    const onlineBackends = allDevices.filter((d) => d.online && d.platform === 'backend').length;
    const errorCount = this.logs.filter((l) => l.level === 'error' && visible(l.clientId)).length;
    const rpcTotal = history.length;
    const rpcSuccessCount = history.filter((r) => r.ok).length;
    const avgRpcDurationMs =
      rpcTotal > 0
        ? Math.round(history.reduce((acc, r) => acc + r.durationMs, 0) / rpcTotal)
        : 0;

    return {
      onlineApps,
      onlineBackends,
      totalLogs: Array.from(this.totals).reduce((sum, [id, n]) => visible(id) ? sum + n : sum, 0),
      bufferCapacity: this.bufferCapacity,
      errorCount,
      rpcTotal,
      rpcSuccessCount,
      avgRpcDurationMs
    };
  }
}
