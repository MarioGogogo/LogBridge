import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  ClientToHubMessage,
  DashboardToHubMessage,
  HubToClientMessage,
  HubToDashboardMessage,
  LogEntry,
  LogLevel,
  RpcHistoryRecord,
  RpcRequestPayload,
  RpcResponsePayload
} from '@logbridge/protocol';
import { NativeHistory } from './nativeHistory.js';
import { readNative, receiveNative } from './nativeEvents.js';
import { Pairing } from './pairing.js';
import { HubStore } from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getLanIps(): string[] {
  const interfaces = os.networkInterfaces();
  const ips: string[] = [];
  for (const list of Object.values(interfaces)) {
    if (!list) continue;
    for (const iface of list) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push(iface.address);
      }
    }
  }
  return ips;
}

function readJsonBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-trace-id'
  });
  res.end(JSON.stringify(data));
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

interface PendingRpc {
  request: RpcRequestPayload;
  timer: ReturnType<typeof setTimeout>;
  resolve?: (record: RpcHistoryRecord) => void;
}

interface ClientConnMeta {
  ws: WebSocket;
  clientId: string;
  remoteAddress: string;
  autoClientId: boolean;
  lastSeenAt: number;
}

const AUTO_CLIENT_ID_RE = /^(rn|webview|uniapp|other)-[a-z0-9]+-[a-z0-9]{4,}$/;
const HEARTBEAT_SWEEP_MS = 15000;
const CLIENT_TIMEOUT_MS = 40000;

function normalizeRemoteAddr(addr?: string): string {
  if (!addr) return 'unknown';
  const clean = addr.replace(/^::ffff:/, '');
  return clean === '::1' ? '127.0.0.1' : clean;
}

function isAutoClientId(clientId: string, flag?: boolean): boolean {
  return flag === true || AUTO_CLIENT_ID_RE.test(clientId);
}

export function startHubServer(options?: { port?: number; host?: string }) {
  const port = options?.port ?? Number(process.env.LOGBRIDGE_PORT || 9527);
  const host = options?.host ?? process.env.LOGBRIDGE_HOST ?? '0.0.0.0';
  const lanIps = getLanIps();

  const store = new HubStore(20000);
  const clientConns = new Map<string, ClientConnMeta>();
  const deviceRemoteAddr = new Map<string, string>();
  const pairing = new Pairing();
  const nativeHistory = new NativeHistory();
  const dashboardSockets = new Map<WebSocket, string>();
  const pendingRpcs = new Map<string, PendingRpc>();

  type Update =
    | { type: 'devices:sync' }
    | { type: 'logs:cleared'; cleared: (id: string) => boolean }
    | { type: 'log:push'; payload: { entries: LogEntry[] } }
    | { type: 'rpc:result'; payload: { record: RpcHistoryRecord } }
    | Extract<HubToDashboardMessage, { type: 'device:update' }>;

  function broadcastToDashboards(msg: Update): void {
    for (const [ws, owner] of dashboardSockets) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const visible = (id: string) => pairing.visible(id, owner);
      const send = (message: HubToDashboardMessage) => ws.send(JSON.stringify(message));
      switch (msg.type) {
        case 'device:update':
          if (visible(msg.payload.clientId)) send(msg);
          break;
        case 'devices:sync': {
          const devices = store.getDevices().filter(d => visible(d.clientId));
          send({ type: msg.type, payload: { devices, stats: store.getStats(visible) } });
          break;
        }
        case 'log:push': {
          const entries = msg.payload.entries.filter(entry => visible(entry.clientId));
          if (entries.length) send({ type: msg.type, payload: { entries, stats: store.getStats(visible) } });
          break;
        }
        case 'rpc:result': {
          const { record } = msg.payload;
          if (visible(record.clientId)) send({ type: msg.type, payload: { record, stats: store.getStats(visible) } });
          break;
        }
        case 'logs:cleared': {
          const keepClientIds = pairing.ownedIds(owner).filter(id => !msg.cleared(id));
          send({ type: msg.type, payload: { keepClientIds, stats: store.getStats(visible) } });
          break;
        }
      }
    }
  }

  function broadcastDevicesSync(): void {
    broadcastToDashboards({ type: 'devices:sync' });
  }

  function replaceAndCloseSocket(targetWs: WebSocket, reason: string): void {
    try {
      if (targetWs.readyState === WebSocket.OPEN) {
        targetWs.send(
          JSON.stringify({
            type: 'hub:replaced',
            payload: { reason }
          } satisfies HubToClientMessage)
        );
        targetWs.close(4000, reason);
      } else if (targetWs.readyState === WebSocket.CONNECTING) {
        targetWs.terminate();
      }
    } catch {
      try {
        targetWs.terminate();
      } catch {
        // ignore
      }
    }
  }

  function sendToClient(clientId: string, msg: HubToClientMessage): boolean {
    const conn = clientConns.get(clientId);
    if (!conn || conn.ws.readyState !== WebSocket.OPEN) return false;
    conn.ws.send(JSON.stringify(msg));
    return true;
  }

  function ingestBackendLogs(rawItems: Array<Record<string, any>>): LogEntry[] {
    const now = Date.now();
    const entries: LogEntry[] = [];
    for (const item of rawItems) {
      const service = String(item.service || 'backend-service');
      const clientId = `backend-${service}`;
      const dev = store.upsertDevice(
        {
          clientId,
          deviceName: service,
          appName: service,
          platform: 'backend',
          os: 'Server',
          methods: []
        },
        true
      );
      broadcastToDashboards({ type: 'device:update', payload: dev });

      const rawLevel = String(item.level || 'info').toLowerCase();
      const level: LogLevel =
        rawLevel === 'error' || rawLevel === 'fatal'
          ? 'error'
          : rawLevel === 'warn' || rawLevel === 'warning'
            ? 'warn'
            : rawLevel === 'debug'
              ? 'debug'
              : 'info';

      entries.push({
        id: item.id || `be-${now}-${Math.random().toString(36).slice(2, 7)}`,
        ts: typeof item.ts === 'number' ? item.ts : now,
        clientId,
        deviceName: service,
        platform: 'backend',
        level,
        category: 'backend',
        service,
        message: String(item.message || ''),
        payload: item.payload,
        stack: item.stack,
        traceId: item.traceId ? String(item.traceId) : undefined
      });
    }

    const appended = store.appendLogs(entries);
    if (appended.length > 0) {
      broadcastToDashboards({
        type: 'log:push',
        payload: { entries: appended }
      });
    }
    return appended;
  }

  function dispatchRpcRequest(req: RpcRequestPayload): Promise<RpcHistoryRecord> {
    return new Promise((resolve) => {
      const targetDev = store.getDevice(req.targetClientId);
      const sent = sendToClient(req.targetClientId, {
        type: 'rpc:request',
        payload: req
      });

      if (!sent) {
        const failedRecord = store.recordRpc({
          callId: req.callId,
          clientId: req.targetClientId,
          deviceName: targetDev?.deviceName || req.targetClientId,
          method: req.method,
          params: req.params,
          ok: false,
          error: '目标设备当前离线或未连接，无法执行远程方法调用',
          durationMs: 0,
          ts: Date.now()
        });
        broadcastToDashboards({
          type: 'rpc:result',
          payload: { record: failedRecord }
        });
        resolve(failedRecord);
        return;
      }

      const timeoutMs = req.timeoutMs ?? 15000;
      const timer = setTimeout(() => {
        pendingRpcs.delete(req.callId);
        const timeoutRecord = store.recordRpc({
          callId: req.callId,
          clientId: req.targetClientId,
          deviceName: targetDev?.deviceName || req.targetClientId,
          method: req.method,
          params: req.params,
          ok: false,
          error: `远程方法执行超时 (${timeoutMs}ms)`,
          durationMs: timeoutMs,
          ts: Date.now()
        });
        broadcastToDashboards({
          type: 'rpc:result',
          payload: { record: timeoutRecord }
        });
        resolve(timeoutRecord);
      }, timeoutMs);

      pendingRpcs.set(req.callId, { request: req, timer, resolve });
    });
  }

  function handleRpcResponse(res: RpcResponsePayload): void {
    const pending = pendingRpcs.get(res.callId);
    if (pending) {
      clearTimeout(pending.timer);
      pendingRpcs.delete(res.callId);
    }
    const dev = store.getDevice(res.clientId);
    const record: RpcHistoryRecord = store.recordRpc({
      ...res,
      deviceName: dev?.deviceName || res.clientId,
      params: pending?.request.params
    });

    // Also emit a clean audit log entry for the RPC invocation
    const auditLog: LogEntry = {
      id: `rpc-${res.callId}`,
      ts: res.ts,
      clientId: res.clientId,
      deviceName: record.deviceName,
      platform: dev?.platform || 'other',
      level: res.ok ? 'info' : 'error',
      category: 'rpc',
      message: `[RPC] ${res.method}() ${res.ok ? `成功 · ${res.durationMs}ms` : `失败: ${res.error}`}`,
      payload: {
        method: res.method,
        params: record.params,
        ok: res.ok,
        result: res.result,
        error: res.error,
        durationMs: res.durationMs
      }
    };
    const appended = store.appendLogs([auditLog]);

    broadcastToDashboards({
      type: 'log:push',
      payload: { entries: appended }
    });
    broadcastToDashboards({
      type: 'rpc:result',
      payload: { record }
    });

    pending?.resolve?.(record);
  }

  // Locate built web UI dist folder for standalone serving
  const webDistDir = path.resolve(__dirname, '../../web/dist');

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://localhost:${port}`);
    const pathname = urlObj.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-trace-id'
      });
      res.end();
      return;
    }

    if (pathname === '/api/native/paired' && req.method === 'POST') {
      const token = req.headers.authorization?.match(/^Bearer (np_[a-f0-9]{64})$/)?.[1] ?? '';
      const grant = pairing.native(token);
      if (!grant) return sendJson(res, 401, { ok: false });
      const { status, event } = await readNative(req);
      if (!event) return sendJson(res, status, { ok: false });
      const device = store.getDevice(grant.id);
      if (!device || pairing.native(token) !== grant) return sendJson(res, 401, { ok: false });
      if (!grant.seen.has(event.eventId)) {
        const d = event.details;
        const error = ['JVM_UNCAUGHT', 'NATIVE_EXCEPTION', 'JS_FATAL'].includes(event.name);
        const message = [event.replay === true ? '[补报]' : '', event.name,
          [d?.module, d?.method].filter(Boolean).join('.'), d?.code ?? d?.outcome].filter(Boolean).join(' ');
        const entry: LogEntry = {
          id: 'native-' + event.eventId, clientId: grant.id, deviceName: device.deviceName,
          platform: 'rn', ts: event.ts, category: 'native', level: error ? 'error' : 'info',
          message, payload: { ...event, receivedAt: Date.now() },
          stack: typeof d?.stack === 'string' ? d.stack : undefined,
          traceId: typeof d?.traceId === 'string' ? d.traceId : undefined
        };
        grant.seen.add(event.eventId);
        if (grant.seen.size > store.bufferCapacity) grant.seen.delete(grant.seen.values().next().value!);
        broadcastToDashboards({ type: 'log:push', payload: { entries: store.appendLogs([entry]) } });
      }
      return sendJson(res, 200, { ok: true, ack: event.eventId });
    }

    if (pathname === '/api/native/events' && req.method === 'GET') {
      res.setHeader('Cache-Control', 'private, no-store');
      const dir = process.env.LOGBRIDGE_NATIVE_DIR;
      const key = process.env.LOGBRIDGE_NATIVE_READ_TOKEN;
      if (!dir || !key || !/^[a-zA-Z0-9_-]{16,128}$/.test(key) || key === process.env.LOGBRIDGE_NATIVE_TOKEN) {
        return sendJson(res, 503, { error: '请设置报告目录和独立的原生报告读取令牌' });
      }
      if (req.headers.authorization !== 'Bearer ' + key) {
        return sendJson(res, 401, { error: '读取令牌无效' });
      }
      try {
        const page = await nativeHistory.page(dir, urlObj.searchParams.get('before'), urlObj.searchParams.get('latest'));
        return sendJson(res, 200, page);
      } catch {
        return sendJson(res, 503, { error: '原生报告目录读取失败' });
      }
    }

    const owner = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const visible = (id: string) => pairing.visible(id, owner);
    const view = pathname.startsWith('/api/') && req.method === 'GET' ? store.view(visible) : store;
    if (pathname === '/api/native/paired' && req.method === 'GET') {
      res.setHeader('Cache-Control', 'private, no-store');
      if (!owner) return sendJson(res, 401, { error: '缺少配对会话' });
      const ids = new Set(pairing.ownedIds(owner));
      const target = urlObj.searchParams.get('clientId');
      const rows = view.getAllLogs().filter(row => ids.has(row.clientId) && (!target || target === row.clientId)
        && row.category === 'native' && row.id.startsWith('native-')).reverse();
      const before = urlObj.searchParams.get('before');
      const start = before ? rows.findIndex(row => row.id === 'native-' + before) + 1 : 0;
      const page = rows.slice(start, start + 60);
      return sendJson(res, 200, { events: page.map(row => row.payload),
        next: rows.length > start + 60 ? page.at(-1)?.id.slice(7) : null });
    }
    if (pathname === '/api/native/events' && req.method === 'POST') {
      const result = await receiveNative(req, process.env.LOGBRIDGE_NATIVE_DIR, process.env.LOGBRIDGE_NATIVE_TOKEN);
      return sendJson(res, result.status, { ok: result.status === 200, ack: result.ack });
    }

    // REST APIs
    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, port, lanIps, stats: view.getStats() });
    }

    if (pathname === '/api/state' && req.method === 'GET') {
      return sendJson(res, 200, {
        devices: view.getDevices(),
        logs: view.getLogs(500),
        rpcHistory: view.getRpcHistory(50),
        stats: view.getStats(),
        serverInfo: { port, lanIps }
      });
    }

    if (pathname === '/api/logs/export' && req.method === 'GET') {
      const trace = urlObj.searchParams.get('traceId');
      const logs = view.getAllLogs();
      const payload = JSON.stringify(trace ? logs.filter(row => row.traceId === trace) : logs, null, 2);
      res.setHeader('Cache-Control', 'private, no-store');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="logbridge-export-${Date.now()}.json"`,
        'Access-Control-Allow-Origin': '*'
      });
      res.end(payload);
      return;
    }

    if (pathname === '/api/logs' && req.method === 'DELETE') {
      store.clearLogs(visible);
      broadcastToDashboards({ type: 'logs:cleared', cleared: visible });
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/devices/offline' && req.method === 'DELETE') {
      const removedIds = store.clearOfflineDevices(visible);
      for (const id of removedIds) {
        pairing.revoke(id);
        deviceRemoteAddr.delete(id);
      }
      broadcastDevicesSync();
      return sendJson(res, 200, { ok: true, removed: removedIds.length });
    }

    if (pathname === '/api/logs/ingest' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const list = Array.isArray(body) ? body : Array.isArray(body.entries) ? body.entries : [body];
        const inserted = ingestBackendLogs(list);
        return sendJson(res, 200, { ok: true, ingested: inserted.length });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON' });
      }
    }

    if (pathname === '/api/rpc/invoke' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (!body.targetClientId || !body.method) {
          return sendJson(res, 400, { ok: false, error: 'targetClientId and method are required' });
        }
        if (!visible(body.targetClientId)) return sendJson(res, 403, { error: 'Forbidden' });
        const record = await dispatchRpcRequest({
          callId: body.callId || `call-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          targetClientId: body.targetClientId,
          method: body.method,
          params: body.params,
          timeoutMs: body.timeoutMs
        });
        return sendJson(res, 200, { ok: true, record });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON' });
      }
    }

    // Built-in Demo Business Backend Endpoints (demonstrates real x-trace-id full-link logging!)
    if (pathname === '/demo-backend/orders/create' && req.method === 'POST') {
      const traceId = String(req.headers['x-trace-id'] || `tr-${Math.random().toString(16).slice(2, 10)}`);
      const body = await readJsonBody(req).catch(() => ({}));
      const orderId = `ORD-${Math.floor(10000 + Math.random() * 90000)}`;

      ingestBackendLogs([
        {
          service: 'order-api-server',
          level: 'info',
          traceId,
          message: `[OrderController] 收到下单请求 itemId=${body.itemId || 'sku_1001'} qty=${body.qty || 1}`,
          payload: { route: pathname, body, traceId }
        },
        {
          service: 'order-api-server',
          level: 'info',
          traceId,
          message: `[OrderService] 库存校验通过，已生成订单 ${orderId}（DB 耗时 18ms）`,
          payload: { orderId, dbLatencyMs: 18, status: 'CREATED', traceId }
        }
      ]);

      return sendJson(res, 200, {
        code: 0,
        message: '下单成功',
        data: { orderId, traceId, amount: (Number(body.qty) || 1) * 89 }
      });
    }

    if (pathname === '/demo-backend/auth/error' && req.method === 'GET') {
      const traceId = String(req.headers['x-trace-id'] || `tr-${Math.random().toString(16).slice(2, 10)}`);
      ingestBackendLogs([
        {
          service: 'order-api-server',
          level: 'error',
          traceId,
          message: `[AuthMiddleware] JWT 签名校验失败，拒绝访问 ${pathname}`,
          payload: { status: 401, reason: 'TOKEN_EXPIRED', traceId }
        }
      ]);
      return sendJson(res, 401, {
        code: 40101,
        message: '登录态已失效，请重新获取 Token',
        traceId
      });
    }

    // Serve built Web UI static files when present
    if (fs.existsSync(webDistDir)) {
      const relPath = pathname === '/' ? '/index.html' : pathname;
      let filePath = path.join(webDistDir, relPath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(webDistDir, 'index.html');
      }
      if (fs.existsSync(filePath)) {
        const ext = path.extname(filePath);
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }
    }

    sendJson(res, 404, { ok: false, error: 'Not Found' });
  });

  // WebSocket Gateway (/ws?role=client|dashboard)
  const wss = new WebSocketServer({ server, path: '/ws' });

  // Periodically probe connected app clients and evict half-open/dead sockets
  const heartbeatSweepTimer = setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const [clientId, conn] of Array.from(clientConns.entries())) {
      if (conn.ws.readyState !== WebSocket.OPEN) {
        clientConns.delete(clientId);
        store.markDeviceOffline(clientId);
        changed = true;
        continue;
      }
      if (now - conn.lastSeenAt > CLIENT_TIMEOUT_MS) {
        clientConns.delete(clientId);
        store.markDeviceOffline(clientId);
        changed = true;
        try {
          conn.ws.terminate();
        } catch {
          // ignore
        }
        continue;
      }
      try {
        conn.ws.ping();
      } catch {
        // ignore
      }
    }
    if (changed) {
      broadcastDevicesSync();
    }
  }, HEARTBEAT_SWEEP_MS);
  heartbeatSweepTimer.unref?.();

  server.on('close', () => {
    clearInterval(heartbeatSweepTimer);
  });

  wss.on('connection', (ws, req) => {
    const urlObj = new URL(req.url || '/ws', `http://localhost:${port}`);
    const role = urlObj.searchParams.get('role') || 'client';
    let boundClientId = '';
    const remoteAddress = normalizeRemoteAddr(req.socket?.remoteAddress);

    if (role === 'dashboard') {
      const owner = ws.protocol.match(/^dashboard-([a-f0-9]{64})$/)?.[1] ?? '';
      const visible = (id: string) => pairing.visible(id, owner);
      dashboardSockets.set(ws, owner);
      const view = store.view(visible);
      const initMsg: HubToDashboardMessage = {
        type: 'dashboard:init',
        payload: {
          devices: view.getDevices(),
          logs: view.getLogs(500),
          rpcHistory: view.getRpcHistory(50),
          stats: view.getStats(),
          serverInfo: { port, lanIps }
        }
      };
      ws.send(JSON.stringify(initMsg));

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as DashboardToHubMessage;
          if (msg.type === 'ping') {
            ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          } else if (msg.type === 'pair:claim' && owner) {
            const payload = pairing.claim(msg.payload.code, owner, remoteAddress);
            ws.send(JSON.stringify({ type: 'pair:result', payload } satisfies HubToDashboardMessage));
          } else if (msg.type === 'rpc:request' && visible(msg.payload.targetClientId)) {
            void dispatchRpcRequest(msg.payload);
          }
        } catch {
          // ignore invalid frame
        }
      });

      ws.on('close', () => {
        dashboardSockets.delete(ws);
      });
      return;
    }

    // App / SDK client connection
    ws.on('pong', () => {
      const conn = boundClientId ? clientConns.get(boundClientId) : undefined;
      if (conn && conn.ws === ws) {
        conn.lastSeenAt = Date.now();
        store.touchDevice(boundClientId);
      }
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as ClientToHubMessage;
        if (boundClientId) {
          const conn = clientConns.get(boundClientId);
          if (conn && conn.ws === ws) {
            conn.lastSeenAt = Date.now();
            store.touchDevice(boundClientId);
          }
        }

        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          return;
        }
        if (msg.type === 'client:hello') {
          if (boundClientId || typeof msg.payload.clientId !== 'string' || !msg.payload.clientId) return;
          const { autoClientId: autoFlag, pairing: request, ...devicePayload } = msg.payload;
          boundClientId = devicePayload.clientId;
          const incomingAuto = isAutoClientId(boundClientId, autoFlag);

          const activate = (pairingToken?: string) => {
            // 1. Replace any existing socket sharing the exact same clientId
            const prevSameId = clientConns.get(boundClientId);
            if (prevSameId && prevSameId.ws !== ws) {
              clientConns.delete(boundClientId);
              replaceAndCloseSocket(prevSameId.ws, 'Replaced by reconnected session');
            }

            // 2. Deduplicate previous auto-generated sessions from the same device & IP
            if (!pairingToken && devicePayload.platform !== 'backend') {
              const candidates = store.findMatchingDevices({
                platform: devicePayload.platform,
                appName: devicePayload.appName,
                deviceName: devicePayload.deviceName,
                excludeClientId: boundClientId
              });
              for (const oldDev of candidates) {
                if (!pairing.visible(oldDev.clientId)) continue;
                const oldAddr = deviceRemoteAddr.get(oldDev.clientId);
                if (oldAddr && oldAddr !== remoteAddress) continue;
                const oldConn = clientConns.get(oldDev.clientId);
                const oldIsAuto = isAutoClientId(oldDev.clientId, oldConn?.autoClientId);
                if (!incomingAuto || !oldIsAuto) continue;

                const replaceOnlineSession =
                  devicePayload.platform === 'rn' || devicePayload.platform === 'uniapp';
                if (!oldDev.online || replaceOnlineSession) {
                  if (oldConn && oldConn.ws !== ws) {
                    clientConns.delete(oldDev.clientId);
                    replaceAndCloseSocket(oldConn.ws, 'Replaced by newer session from same device');
                  }
                  deviceRemoteAddr.delete(oldDev.clientId);
                  store.removeDevice(oldDev.clientId);
                }
              }
            }

            clientConns.set(boundClientId, {
              ws,
              clientId: boundClientId,
              remoteAddress,
              autoClientId: incomingAuto,
              lastSeenAt: Date.now()
            });
            deviceRemoteAddr.set(boundClientId, remoteAddress);

            store.upsertDevice(devicePayload, true);
            ws.send(
              JSON.stringify({
                type: 'hub:welcome',
                payload: { clientId: boundClientId, serverTime: Date.now(), pairingToken,
                  nativeGrant: pairingToken && devicePayload.platform === 'rn' ? pairing.issueNative(boundClientId) : undefined }
              } satisfies HubToClientMessage)
            );
            broadcastDevicesSync();
          };
          const token = pairing.resume(boundClientId, request?.token);
          if (token) activate(token);
          else if (!pairing.visible(boundClientId)) ws.close(4000, 'Invalid session');
          else if (request) {
            if (store.getDevice(boundClientId)) return ws.close(4000, 'Duplicate device');
            pairing.offer(ws, boundClientId, activate);
          } else activate();
          return;
        }
        if (clientConns.get(boundClientId)?.ws !== ws) return;
        if (msg.type === 'pair:end') {
          pairing.revoke(boundClientId);
          ws.close(1000, 'Disconnected');
          return;
        }
        if (msg.type === 'client:methods') {
          const dev = store.updateDeviceMethods(boundClientId, msg.payload.methods);
          if (dev) {
            broadcastToDashboards({ type: 'device:update', payload: dev });
          }
          return;
        }
        if (msg.type === 'log:batch') {
          const appended = store.appendLogs(msg.payload.entries.filter(entry => entry.clientId === boundClientId && entry.category !== 'native'));
          if (appended.length > 0) {
            broadcastToDashboards({
              type: 'log:push',
              payload: { entries: appended }
            });
          }
          return;
        }
        if (msg.type === 'rpc:response') {
          if (msg.payload.clientId === boundClientId && pendingRpcs.get(msg.payload.callId)?.request.targetClientId === boundClientId) {
            handleRpcResponse(msg.payload);
          }
        }
      } catch {
        // ignore invalid JSON frame
      }
    });

    ws.on('close', () => {
      const conn = boundClientId ? clientConns.get(boundClientId) : undefined;
      if (boundClientId && conn && conn.ws === ws) {
        clientConns.delete(boundClientId);
        if (!pairing.visible(boundClientId)) {
          setTimeout(() => {
            if (!clientConns.has(boundClientId)) pairing.revoke(boundClientId, true);
          }, 30000).unref();
        }
        const dev = store.markDeviceOffline(boundClientId);
        if (dev) {
          broadcastDevicesSync();
        }
      }
    });
  });

  server.listen(port, host, () => {
    console.log('\n======================================================');
    console.log('  LogBridge Hub Server 已启动');
    console.log(`  本机控制台 / API : http://localhost:${port}`);
    console.log(`  本机 WebSocket  : ws://localhost:${port}/ws`);
    for (const ip of lanIps) {
      console.log(`  局域网真机接入  : ws://${ip}:${port}/ws`);
    }
    console.log(`  Android USB 调试: adb reverse tcp:${port} tcp:${port}`);
    console.log('======================================================\n');
  });

  return { server, wss, store };
}

startHubServer();
