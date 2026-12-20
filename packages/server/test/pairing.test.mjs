import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { LogBridgeClient } from '../../sdk-core/dist/index.js';

// Build server and sdk-core before running node --test packages/server/test/pairing.test.mjs.
test('one-time pairing, scoped logs and RPC, reconnect and cancellation', { timeout: 10000 }, async t => {
  const port = process.env.TEST_PORT || '19527';
  const base = 'http://127.0.0.1:' + port;
  const url = base.replace('http:', 'ws:') + '/ws';
  const hub = spawn(process.execPath, ['dist/index.js'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, LOGBRIDGE_HOST: '127.0.0.1', LOGBRIDGE_PORT: port }
  });
  t.after(() => hub.kill());
  await Promise.race([once(hub.stdout, 'data'), once(hub, 'exit').then(() => assert.fail('Hub failed to start'))]);
  const owner = randomBytes(32).toString('hex');
  const headers = { Authorization: 'Bearer ' + owner };
  const dashboard = new WebSocket(url + '?role=dashboard', 'dashboard-' + owner);
  t.after(() => dashboard.terminate());
  const next = type => new Promise(resolve => {
    function receive(raw) {
      const msg = JSON.parse(raw.toString());
      if (msg.type !== type) return;
      dashboard.off('message', receive);
      resolve(msg.payload);
    }
    dashboard.on('message', receive);
  });
  const claim = code => {
    dashboard.send(JSON.stringify({ type: 'pair:claim', payload: { code } }));
    return next('pair:result');
  };
  await next('dashboard:init');
  let grant;
  let transport;
  let receiveCode;
  const codeReady = new Promise(resolve => { receiveCode = resolve; });
  const client = new LogBridgeClient({
    serverUrl: url, platform: 'rn', onNativeGrant: (token, ttlMs) => { grant = { token, ttlMs }; }, deviceName: 'Test', hookConsole: false,
    onPairingCode: receiveCode,
    socketFactory(endpoint) {
      const ws = transport = new WebSocket(endpoint);
      return {
        send: data => ws.send(data), close: () => ws.close(),
        onOpen: fn => ws.on('open', fn), onClose: fn => ws.on('close', fn),
        onError: fn => ws.on('error', fn), onMessage: fn => ws.on('message', raw => fn(raw.toString()))
      };
    }
  });
  t.after(() => client.destroy());
  client.registerMethod({ name: 'echo', handler: data => data });
  const code = await codeReady;
  assert.match(code, /^\d{4}$/);
  assert.equal(client.connected, false);
  client.log('info', 'before');
  const state = async headers => (await fetch(base + '/api/state', { headers })).json();
  assert.deepEqual((await state(headers)).devices, []);
  assert.ok((await claim('bad')).error);
  assert.equal((await claim(code)).clientId, client.clientId);
  assert.ok((await claim(code)).error);
  const pushed = next('log:push');
  client.log('info', 'after');
  assert.deepEqual((await pushed).entries.map(l => l.message), ['after']);
  assert.equal((await state(headers)).devices.length, 1);
  assert.deepEqual((await state()).devices, []);
  assert.deepEqual((await state()).logs, []);
  const invoke = headers => fetch(base + '/api/rpc/invoke', {
    method: 'POST', headers, body: JSON.stringify({ targetClientId: client.clientId, method: 'echo', params: 'ok' })
  });
  assert.equal((await invoke()).status, 403);
  assert.equal((await (await invoke(headers)).json()).record.result, 'ok');
  assert.deepEqual((await state()).rpcHistory, []);
  await fetch(base + '/api/logs', { method: 'DELETE' });
  assert.equal((await state(headers)).logs[0].message, 'after');
  assert.match(grant.token, /^np_[a-f0-9]{64}$/);
  assert.ok(grant.ttlMs > 0 && grant.ttlMs <= 1800000);
  const endpoint = base + '/api/native/paired';
  const native = { schemaVersion: 1, eventId: randomUUID(), sessionId: randomUUID(), name: 'JVM_UNCAUGHT',
    ts: Date.now() - 60000, platform: 'rn', os: 'android', replay: true, clientId: 'spoof',
    details: { traceId: 'tr-abcd', stack: 'Example.kt:44', code: 'E_UNCAUGHT' } };
  const post = (token = grant.token) => fetch(endpoint, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(native)
  });
  assert.equal((await post(owner)).status, 401);
  const firstToken = grant.token;
  transport.terminate();
  assert.equal((await next('devices:sync')).devices[0].online, false);
  const back = next('devices:sync');
  const replay = next('log:push');
  assert.equal((await (await post()).json()).ack, native.eventId);
  const entry = (await replay).entries[0];
  assert.equal(entry.clientId, client.clientId);
  assert.equal(entry.level, 'error');
  assert.equal(entry.traceId, native.details.traceId);
  assert.equal(entry.stack, native.details.stack);
  assert.equal(entry.ts, native.ts);
  assert.match(entry.message, /补报/);
  assert.equal((await post()).status, 200);
  assert.equal((await fetch(endpoint)).status, 401);
  const other = { Authorization: 'Bearer ' + randomBytes(32).toString('hex') };
  assert.deepEqual((await (await fetch(endpoint, { headers: other })).json()).events, []);
  assert.deepEqual((await state(other)).logs, []);
  const reports = (await (await fetch(endpoint, { headers })).json()).events;
  const history = base + '/api/logs/export?traceId=tr-abcd';
  assert.deepEqual((await (await fetch(history, { headers })).json()).map(row => row.id), [entry.id]);
  assert.deepEqual(await (await fetch(history, { headers: other })).json(), []);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].eventId, native.eventId);
  assert.equal((await back).devices[0].online, true);
  assert.equal(grant.token, firstToken);
  client.destroy();
  await next('devices:sync');
  assert.equal((await post()).status, 401);
  const waiting = new WebSocket(url);
  await once(waiting, 'open');
  waiting.send(JSON.stringify({ type: 'client:hello', payload: { clientId: 'cancel', pairing: {} } }));
  const cancelled = JSON.parse((await once(waiting, 'message'))[0]).payload.code;
  waiting.close();
  await once(waiting, 'close');
  assert.ok((await claim(cancelled)).error);
});
