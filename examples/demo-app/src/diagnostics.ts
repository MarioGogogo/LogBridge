import { getCurrentInstance, onBeforeUnmount, ref, shallowRef } from 'vue';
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
  const fixedHub = import.meta.env.VITE_LOGBRIDGE_URL || 'ws://localhost:9527/ws';
  const address = ref(fixedHub);
  const manual = ref(false);
  const code = ref('');
  const remaining = ref(0);
  let countdown: number | undefined;

  function clearCode() {
    window.clearInterval(countdown);
    code.value = '';
    remaining.value = 0;
  }

  function openDiagnosis() {
    dialog.value?.showModal();
    if (!client.value && !manual.value) connect();
  }

  function switchMode() {
    stop();
    error.value = '';
    manual.value = !manual.value;
    if (!manual.value) connect();
  }
  const error = ref('');
  const state = ref<'idle' | 'connecting' | 'connected'>('idle');
  const client = shallowRef<LogBridgeClient>();
  const hubHttp = ref('');
  let timeout: number | undefined;
  let restoreVue: (() => void) | undefined;

  function stop() {
    clearCode();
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
      serverUrl = parseEndpoint(manual.value ? address.value : fixedHub);
    } catch (err) {
      error.value = (err as Error).message;
      return;
    }
    if (manual.value) address.value = serverUrl;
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
      onPairingCode: manual.value ? undefined : (value, ttl) => {
        if (client.value !== session) return;
        window.clearTimeout(timeout);
        clearCode();
        code.value = value;
        remaining.value = ttl;
        const deadline = Date.now() + ttl * 1000;
        if (!dialog.value?.open) dialog.value?.showModal();
        countdown = window.setInterval(() => {
          remaining.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
          if (!remaining.value) fail('配对码已过期，请重新生成。');
        }, 500);
      },
      onConnectionChange(status) {
        if (client.value !== session) return;
        if (status === 'connected') {
          window.clearTimeout(timeout);
          timeout = undefined;
          clearCode();
          state.value = 'connected';
          hubHttp.value = new URL(serverUrl.replace(/^ws/, 'http')).origin;
          dialog.value?.close();
          notify('LogBridge 已接入');
        } else if (status === 'connecting' && !manual.value && !code.value) {
          state.value = 'connecting';
          hubHttp.value = '';
          timeout ??= window.setTimeout(() => fail('重连超时，请重新配对。'), 20000);
        } else {
          if (code.value && remaining.value <= 1) return fail('配对码已过期，请重新生成。');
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
  return { dialog, address, error, state, client, hubHttp, connect, stop, manual, code, remaining, openDiagnosis, switchMode };
}
