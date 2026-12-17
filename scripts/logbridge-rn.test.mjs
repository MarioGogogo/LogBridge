import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('RN standalone SDK initializes on legacy JSC and reports WebSocket transitions', async () => {
  const code = readFileSync(new URL('../dist-sdks/logbridge-rn.js', import.meta.url), 'utf8');
  // Shadow Object only in this module so the test never modifies the host runtime.
  const legacy = 'const Object = globalThis.Object.create(globalThis.Object); Object.getOwnPropertyDescriptors = undefined;\n';
  const { initRNLogBridge } = await import('data:text/javascript;base64,' + Buffer.from(legacy + code).toString('base64'));
  const states = [];
  const sockets = [];
  const client = initRNLogBridge({
    serverUrl: 'wss://example.invalid/ws',
    hookConsole: false,
    hookNetwork: false,
    hookErrors: false,
    registerBuiltins: false,
    onConnectionChange: (state) => states.push(state),
    socketFactory() {
      const socket = {
        onOpen(cb) { this.open = cb; },
        onClose(cb) { this.disconnect = cb; },
        onMessage() {},
        onError() {},
        send() {},
        close() { this.disconnect(1000); }
      };
      sockets.push(socket);
      return socket;
    }
  });
  try {
    assert.equal(client.connected, false);
    sockets[0].open();
    assert.equal(client.connected, true);
    sockets[0].disconnect(1006);
    assert.equal(client.connected, false);
    client.connect();
    sockets[0].open();
    assert.equal(client.connected, false);
    sockets[1].open();
    sockets[1].disconnect(4000);
    client.destroy();
    assert.deepEqual(states, ['connected', 'connecting', 'connected', 'stopped']);
  } finally {
    client.destroy();
  }
});
