import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

test('Hub isolates reports from paired logs, accepts retries and reopens its history', { timeout: 15000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'native-history-'));
  const write = randomUUID();
  const read = randomUUID();
  const port = process.env.NATIVE_TEST_PORT || '29528';
  const base = 'http://127.0.0.1:' + port;
  let hub;
  async function start() {
    hub = spawn(process.execPath, ['dist/index.js'], {
      cwd: new URL('../', import.meta.url),
      env: { ...process.env, LOGBRIDGE_HOST: '127.0.0.1', LOGBRIDGE_PORT: port,
        LOGBRIDGE_NATIVE_DIR: dir, LOGBRIDGE_NATIVE_TOKEN: write, LOGBRIDGE_NATIVE_READ_TOKEN: read }
    });
    await Promise.race([once(hub.stdout, 'data'), once(hub, 'exit').then(() => assert.fail('Hub failed to start'))]);
  }
  t.after(async () => {
    hub?.kill();
    await rm(dir, { recursive: true, force: true });
  });
  const request = (key, event, query = '') => fetch(base + '/api/native/events' + query, {
    method: event ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + key },
    body: event ? JSON.stringify(event) : undefined
  });
  await start();
  const sessionId = randomUUID();
  const event = { schemaVersion: 1, sessionId, eventId: randomUUID(), name: 'JVM_UNCAUGHT',
    os: 'android', platform: 'rn', ts: Date.now() - 60000, details: { stack: 'Example.java:24', code: 'E_UNCAUGHT' } };
  assert.equal((await request(write)).status, 401);
  assert.equal((await request('', undefined)).status, 401);
  assert.equal((await request(read, event)).status, 401);
  assert.deepEqual((await (await request(read)).json()).events, []);
  const probe = { ...event, name: 'NATIVE_TEST', eventId: randomUUID(), details: { traceId: 'tr-abc', outcome: 'ok' } };
  assert.equal((await request(write, probe)).status, 200);
  for (let n = 0; n < 2; n++) assert.equal((await (await request(write, event)).json()).ack, event.eventId);
  const result = await request(read);
  assert.match(result.headers.get('cache-control'), /no-store/);
  const { events } = await result.json();
  assert.equal(events.length, 2);
  assert.equal(events.find(row => row.eventId === event.eventId).details.stack, event.details.stack);
  assert.ok((await (await request(read, undefined, '?latest=' + events[0].eventId)).json()).unchanged);
  assert.equal((await (await fetch(base + '/api/state')).json()).logs.length, 0);
  hub.kill();
  await once(hub, 'exit');
  await start();
  assert.equal((await (await request(read)).json()).events.length, 2);
  for (let n = 0; n < 60; n++) {
    assert.equal((await request(write, { ...probe, eventId: randomUUID() })).status, 200);
  }
  const page = await (await request(read)).json();
  const more = await (await request(read, undefined, '?before=' + page.next)).json();
  assert.equal(new Set([...page.events, ...more.events].map(row => row.eventId)).size, 62);
});
