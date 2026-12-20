import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { receiveNative } from '../dist/nativeEvents.js';

test('native reports require authorization, persist once and acknowledge retries', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'logbridge-test-'));
  const token = randomUUID();
  const server = createServer(async (req, res) => {
    const result = await receiveNative(req, dir, token);
    res.writeHead(result.status).end(JSON.stringify(result));
  });
  t.after(async () => {
    server.close();
    await rm(dir, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const event = { schemaVersion: 1, eventId: randomUUID(), sessionId: randomUUID(),
    platform: 'rn', os: 'android', ts: Date.now(), name: 'JVM_UNCAUGHT' };
  const send = (value, bearer = token) => fetch('http://127.0.0.1:' + server.address().port, {
    method: 'POST', headers: { authorization: 'Bearer ' + bearer }, body: JSON.stringify(value)
  });
  assert.equal((await send(event, 'wrong')).status, 401);
  assert.equal((await send({ ...event, eventId: '../bad' })).status, 400);
  assert.equal((await send('z'.repeat(65536))).status, 413);
  const replies = await Promise.all([send(event), send(event)]);
  for (const r of replies) assert.equal((await r.json()).ack, event.eventId);
  assert.deepEqual(await readdir(dir), [event.eventId + '.json']);
  assert.deepEqual(JSON.parse(await readFile(join(dir, event.eventId + '.json'))), event);
});
