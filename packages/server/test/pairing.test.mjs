import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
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
  let transport;
  let receiveCode;
  const codeReady = new Promise(resolve => { receiveCode = resolve; });
  const client = new LogBridgeClient({
    serverUrl: url, platform: 'webview', deviceName: 'Test', hookConsole: false,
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
  transport.terminate();
  assert.equal((await next('devices:sync')).devices[0].online, false);
  assert.equal((await next('devices:sync')).devices[0].online, true);
  client.destroy();
  await next('devices:sync');
  const waiting = new WebSocket(url);
  await once(waiting, 'open');
  waiting.send(JSON.stringify({ type: 'client:hello', payload: { clientId: 'cancel', pairing: {} } }));
  const cancelled = JSON.parse((await once(waiting, 'message'))[0]).payload.code;
  waiting.close();
  await once(waiting, 'close');
  assert.ok((await claim(cancelled)).error);
});
