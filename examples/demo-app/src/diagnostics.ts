import { getCurrentInstance, onBeforeUnmount, ref, shallowRef } from 'vue';
import { createVueLogBridgePlugin, initWebLogBridge } from './vendor/logbridge-web';
import type { LogBridgeClient } from '@logbridge/sdk-web';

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

// 宿主 App 的 WebView 里由 RN 注入采集器接管，页面仍需直连 Hub 后端接口时用这个地址。
export const fixedHubHttp = new URL(
  (import.meta.env.VITE_LOGBRIDGE_URL || 'wss://logs.byteyou.top/ws').replace(/^ws/, 'http'),
).origin;

export function useDiagnostics(register: (client: LogBridgeClient) => void, notify: (message: string) => void) {
  const app = getCurrentInstance()!.appContext.app;
  const dialog = ref<HTMLDialogElement>();
  // WebView 里跑在手机上，默认连线上 Hub；本地调试用 VITE_LOGBRIDGE_URL 覆盖。
  const fixedHub = import.meta.env.VITE_LOGBRIDGE_URL || 'wss://logs.byteyou.top/ws';
  const address = ref(fixedHub);

  function openDiagnosis() {
    dialog.value?.showModal();
    if (!client.value) connect();
  }

  function switchMode() {
    stop();
    error.value = '';
    connect();
  }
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

  function connect() {
    if (state.value === 'connected') return;
    stop();
    error.value = '';
    let serverUrl: string;
    try {
      serverUrl = parseEndpoint(address.value || fixedHub);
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
      // 不传 onPairingCode：免配对接入，连上 Hub 即上报日志并出现在监控台设备列表。
      onConnectionChange(status) {
        if (client.value !== session) return;
        if (status === 'connected') {
          window.clearTimeout(timeout);
          timeout = undefined;
          state.value = 'connected';
          hubHttp.value = new URL(serverUrl.replace(/^ws/, 'http')).origin;
          error.value = '';
          notify('LogBridge 已接入');
        } else if (status === 'connecting') {
          state.value = 'connecting';
          hubHttp.value = '';
          timeout ??= window.setTimeout(() => fail('连接超时，请检查 Hub 地址和网络。'), 20000);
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
    timeout = window.setTimeout(() => fail('连接超时，请检查 Hub 地址和网络。'), 10000);
  }

  onBeforeUnmount(stop);
  return { dialog, address, error, state, client, hubHttp, connect, stop, manual: ref(false), openDiagnosis, switchMode };
}
