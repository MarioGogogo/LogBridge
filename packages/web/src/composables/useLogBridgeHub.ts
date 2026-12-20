import { onMounted, onUnmounted, ref } from 'vue';
import type {
  ClientDeviceInfo,
  DashboardToHubMessage,
  HubStats,
  HubToDashboardMessage,
  LogEntry,
  RpcHistoryRecord
} from '@logbridge/protocol';

const DEFAULT_STATS: HubStats = {
  onlineApps: 0,
  onlineBackends: 0,
  totalLogs: 0,
  bufferCapacity: 20000,
  errorCount: 0,
  rpcTotal: 0,
  rpcSuccessCount: 0,
  avgRpcDurationMs: 0
};

export function useLogBridgeHub() {
  const key = 'logbridge.dashboard';
  const owner = sessionStorage.getItem(key) || Array.from(crypto.getRandomValues(new Uint8Array(32)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  sessionStorage.setItem(key, owner);
  const headers = { Authorization: 'Bearer ' + owner };
  const pairError = ref('');
  const pairing = ref(false);
  const pairedId = ref('');
  let pairTimer: number | undefined;

  function finishPairing(error = '') {
    window.clearTimeout(pairTimer);
    pairing.value = false;
    pairError.value = error;
  }

  function claim(code: string) {
    if (pairing.value || !/^\d{4}$/.test(code)) return;
    if (ws?.readyState !== WebSocket.OPEN) return finishPairing('监控台已离线，请等待重连。');
    pairing.value = true;
    pairError.value = '';
    pairedId.value = '';
    ws.send(JSON.stringify({ type: 'pair:claim', payload: { code } } satisfies DashboardToHubMessage));
    pairTimer = window.setTimeout(() => finishPairing('配对超时，请重试。'), 10000);
  }

  const wsConnected = ref(false);
  const devices = ref<ClientDeviceInfo[]>([]);
  const logs = ref<LogEntry[]>([]);
  const rpcHistory = ref<RpcHistoryRecord[]>([]);
  const stats = ref<HubStats>({ ...DEFAULT_STATS });
  const serverInfo = ref<{ port: number; lanIps: string[] }>({ port: 9527, lanIps: [] });
  const latestRpcResult = ref<RpcHistoryRecord | null>(null);
  const rpcPendingMap = ref<Record<string, boolean>>({});

  let ws: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;

  function getWsUrl(): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws?role=dashboard`;
  }

  function connect() {
    if (destroyed) return;
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }

    ws = new WebSocket(getWsUrl(), 'dashboard-' + owner);

    ws.onopen = () => {
      wsConnected.value = true;
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(String(evt.data)) as HubToDashboardMessage;
        handleMessage(msg);
      } catch {
        // ignore
      }
    };

    ws.onclose = () => {
      if (pairing.value) finishPairing('连接中断，请稍后重试。');
      wsConnected.value = false;
      ws = null;
      if (!destroyed) {
        reconnectTimer = setTimeout(connect, 2000);
      }
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  function handleMessage(msg: HubToDashboardMessage) {
    if (msg.type === 'pair:result') {
      if ('error' in msg.payload) finishPairing(msg.payload.error);
      else {
        finishPairing();
        pairedId.value = msg.payload.clientId;
      }
      return;
    }
    if (msg.type === 'dashboard:init') {
      devices.value = msg.payload.devices;
      logs.value = [...msg.payload.logs].reverse();
      rpcHistory.value = msg.payload.rpcHistory;
      stats.value = msg.payload.stats;
      serverInfo.value = msg.payload.serverInfo;
      if (msg.payload.rpcHistory.length > 0 && !latestRpcResult.value) {
        latestRpcResult.value = msg.payload.rpcHistory[0];
      }
      return;
    }

    if (msg.type === 'device:update') {
      const incoming = msg.payload;
      const idx = devices.value.findIndex((d) => d.clientId === incoming.clientId);
      if (idx >= 0) {
        devices.value[idx] = incoming;
      } else {
        devices.value.unshift(incoming);
      }
      devices.value = [...devices.value].sort((a, b) => {
        if (a.online !== b.online) return a.online ? -1 : 1;
        return b.lastSeenAt - a.lastSeenAt;
      });
      return;
    }

    if (msg.type === 'devices:sync') {
      devices.value = msg.payload.devices;
      stats.value = msg.payload.stats;
      return;
    }

    if (msg.type === 'log:push') {
      const incomingDesc = [...msg.payload.entries].reverse();
      logs.value = [...incomingDesc, ...logs.value].slice(0, 5000);
      stats.value = msg.payload.stats;
      return;
    }

    if (msg.type === 'logs:cleared') {
      void fetchTrace('');
      const keep = new Set(msg.payload.keepClientIds);
      logs.value = logs.value.filter(entry => keep.has(entry.clientId));
      stats.value = msg.payload.stats;
      return;
    }

    if (msg.type === 'rpc:result') {
      const record = msg.payload.record;
      delete rpcPendingMap.value[record.callId];
      latestRpcResult.value = record;
      rpcHistory.value = [record, ...rpcHistory.value.filter((r) => r.callId !== record.callId)].slice(0, 100);
      stats.value = msg.payload.stats;
    }
  }

  function invokeRpc(targetClientId: string, method: string, params: unknown): string | null {
    if (!ws || ws.readyState !== WebSocket.OPEN) return null;
    const callId = `call-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    rpcPendingMap.value[callId] = true;
    const req: DashboardToHubMessage = {
      type: 'rpc:request',
      payload: {
        callId,
        targetClientId,
        method,
        params,
        timeoutMs: 15000
      }
    };
    ws.send(JSON.stringify(req));
    return callId;
  }

  async function clearLogs() {
    await fetch('/api/logs', { method: 'DELETE', headers });
  }

  async function clearOfflineDevices() {
    await fetch('/api/devices/offline', { method: 'DELETE', headers });
  }

  let traceGeneration = 0;
  const traceHistory = ref<LogEntry[]>([]);
  async function fetchTrace(traceId: string) {
    const generation = ++traceGeneration;
    traceHistory.value = [];
    if (!traceId) return;
    try {
      const response = await fetch('/api/logs/export?traceId=' + encodeURIComponent(traceId), { headers, cache: 'no-store' });
      if (!response.ok) return;
      const data: LogEntry[] = await response.json();
      if (generation === traceGeneration) traceHistory.value = data.filter(row => row.traceId === traceId);
    } catch {
      // The WebSocket cache remains usable when the history request is offline.
    }
  }

  async function exportLogs() {
    const response = await fetch('/api/logs/export', { headers });
    if (!response.ok) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await response.blob());
    link.download = 'logbridge-export-' + Date.now() + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  onMounted(() => {
    connect();
  });

  onUnmounted(() => {
    destroyed = true;
    window.clearTimeout(pairTimer);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    ws?.close();
  });

  return {
    fetchTrace, traceHistory, owner, claim, pairing, pairedId, pairError,
    wsConnected,
    devices,
    logs,
    rpcHistory,
    stats,
    serverInfo,
    latestRpcResult,
    rpcPendingMap,
    invokeRpc,
    clearLogs,
    clearOfflineDevices,
    exportLogs
  };
}
