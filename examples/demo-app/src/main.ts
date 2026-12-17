import { createApp } from 'vue';
import App from './App.vue';
import './style.css';
import { initWebLogBridge, createVueLogBridgePlugin } from '@logbridge/sdk-web';

const hubHost = window.location.hostname || '127.0.0.1';

export const logbridge = initWebLogBridge({
  serverUrl: `ws://${hubHost}:9527/ws`,
  deviceName: 'iPhone 15 Pro (Vue WebView Demo)',
  appName: '电商混合 App',
  appVersion: '3.4.2',
  os: 'iOS 18.1',
  allowEval: true
});

const app = createApp(App);
app.use(createVueLogBridgePlugin(logbridge));
app.mount('#app');
