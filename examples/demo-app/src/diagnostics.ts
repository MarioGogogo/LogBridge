import { getCurrentInstance, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { createVueLogBridgePlugin, initWebLogBridge, type LogBridgeClient } from '@logbridge/sdk-web';

const secure = location.protocol === 'https:';
const protocol = secure ? 'wss' : 'ws';

function parseEndpoint(input: string) {
  const value = input.trim();
  const full = value.includes('://');
  if (!value || /[\s\\?#@]/.test(value) || (!full && value.startsWith('/'))) {
    throw new Error('请输入主机和端口，或完整的 WebSocket 地址。');
  }
  let url: URL;
  try {
    url = new URL(full ? value : `${protocol}://${value}`);
  } catch {
    throw new Error('地址格式有误，请检查主机和端口。');
  }
  if (url.protocol === 'http:') url.protocol = 'ws:';
  if (url.protocol === 'https:') url.protocol = 'wss:';
  if (!['ws:', 'wss:'].includes(url.protocol)) throw new Error('仅支持 WS、WSS、HTTP 或 HTTPS 地址。');
  if (secure && url.protocol !== 'wss:') throw new Error('HTTPS 页面请使用 wss:// 安全连接。');
  if (!full && !/:\d+$/.test(value.split('/')[0])) url.port = '9527';
  if (url.pathname === '/') url.pathname = '/ws';
  return url.href;
}

export function useDiagnostics(register: (client: LogBridgeClient) => void, notify: (message: string) => void) {
  const app = getCurrentInstance()!.appContext.app;
  const dialog = ref<HTMLDialogElement>();
  const address = ref('');
  const error = ref('');
  const state = ref<'idle' | 'connecting' | 'connected'>('idle');
  const client = shallowRef<LogBridgeClient>();
  const hubHttp = ref('');
  let timeout: number | undefined;
  let restoreVue: (() => void) | undefined;

  function stop() {
    window.clearTimeout(timeout);
    const previous = client.value;
    client.value = undefined;
    state.value = 'idle';
    hubHttp.value = '';
    restoreVue?.();
    restoreVue = undefined;
    previous?.destroy();
  }

  function fail(message: string) {
    stop();
    error.value = message;
    if (!dialog.value?.open) notify(message);
  }

  function connect(automatic = false) {
    if (client.value) return;
    error.value = '';
    let serverUrl: string;
    try {
      serverUrl = parseEndpoint(address.value);
    } catch (err) {
      error.value = (err as Error).message;
      return;
    }
    address.value = serverUrl;
    state.value = 'connecting';
    const session = initWebLogBridge({
      serverUrl,
      deviceName: 'iPhone 15 Pro (Vue WebView Demo)',
      appName: '电商混合 App',
      appVersion: '3.4.2',
      os: 'iOS 18.1',
      allowEval: import.meta.env.DEV,
      registerBuiltins: import.meta.env.DEV,
      waitForWelcome: true,
      onConnectionChange(status) {
        if (client.value !== session) return;
        if (status === 'connected') {
          window.clearTimeout(timeout);
          state.value = 'connected';
          hubHttp.value = new URL(serverUrl.replace(/^ws/, 'http')).origin;
          dialog.value?.close();
          notify('LogBridge 已接入');
        } else if (status === 'connecting' && automatic) {
          state.value = 'connecting';
          hubHttp.value = '';
        } else {
          fail(state.value === 'connected' ? 'LogBridge 连接已断开' : '连接失败，请检查 Hub 地址和网络。');
        }
      }
    });
    client.value = session;
    const { errorHandler, globalProperties } = app.config;
    createVueLogBridgePlugin(session).install(app);
    restoreVue = () => {
      app.config.errorHandler = errorHandler;
      delete globalProperties.$logbridge;
    };
    register(session);
    if (!automatic) {
      timeout = window.setTimeout(() => fail('连接超时，未收到 Hub 确认，请检查地址。'), 10000);
    }
  }

  onMounted(() => {
    if (import.meta.env.DEV) {
      address.value = `${protocol}://${location.hostname || '127.0.0.1'}:9527/ws`;
      connect(true);
    }
  });
  onBeforeUnmount(stop);
  return { dialog, address, error, state, client, hubHttp, connect, stop };
}
