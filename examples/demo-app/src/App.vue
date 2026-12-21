<script setup lang="ts">
import { computed, getCurrentInstance, onMounted, ref, watch } from 'vue';
import type { LogBridgeClient } from '@logbridge/sdk-web';
import { fixedHubHttp, useDiagnostics } from './diagnostics';
import { errorCases } from './errorCases';
import { createTraceId } from './vendor/logbridge-web';

const token = ref((import.meta.env.DEV && localStorage.getItem('demo_token')) || 'jwt_init_2026');
const toastMsg = ref('');
const lastActionLog = ref('等待操作…');
const { dialog, address, error, state, client, hubHttp, connect, stop, openDiagnosis } = useDiagnostics(registerMethods, (message) => {
  lastActionLog.value = message;
  showToast(message);
});
const connected = computed(() => state.value === 'connected');
watch(connected, (online) => {
  if (online) {
    console.info('WebView Demo 初始化完成', { userId: 1024, route: currentRoute.value });
    bizLog('info', `LogBridge 已接入，当前购物进度：${stepTitle[step.value] || currentRoute.value}`, { step: step.value });
  }
});
const addressInput = ref<HTMLInputElement>();
const secure = location.protocol === 'https:';
const checkoutState = ref<'idle' | 'loading' | 'failed'>('idle');

// ---- 购物流程链路 ----
type Step = 'list' | 'detail' | 'cart' | 'confirm' | 'pay' | 'loading-pay' | 'done';
const routes: Record<Step, string> = {
  list: '/pages/home/index',
  detail: '/pages/goods/detail',
  cart: '/pages/cart/index',
  confirm: '/pages/order/confirm',
  pay: '/pages/pay/index',
  'loading-pay': '/pages/pay/index',
  done: '/pages/pay/result'
};
const goods = [
  { id: 'sku_1001', name: '无线降噪耳机 Pro', price: 199 },
  { id: 'sku_1002', name: '智能手表 S7', price: 1299 },
  { id: 'sku_1003', name: '便携充电宝 2万毫安', price: 89 }
];
const step = ref<Step>('list');
const currentGoods = ref(goods[0]);
const cart = ref<Array<{ id: string; name: string; price: number; qty: number }>>([]);
const flowTraceId = ref('');
const cartTotal = computed(() => cart.value.reduce((sum, item) => sum + item.price * item.qty, 0));
const currentRoute = computed(() => routes[step.value]);
// 宿主 App 的 WebView 里由 RN 注入采集器接管捕获，页面不再自连 Hub，与 foxhis.com 业务页一致。
const inRNWebView = Boolean((window as { ReactNativeWebView?: unknown }).ReactNativeWebView);

function bizLog(level: 'info' | 'warn' | 'error', message: string, payload?: Record<string, unknown>) {
  if (client.value) {
    client.value.log(level, message, {
      category: 'console',
      traceId: flowTraceId.value,
      payload: { route: currentRoute.value, ...payload }
    });
    return;
  }
  // 未接入 SDK 时降级为 console 输出，仍会被 RN 注入采集器（或浏览器控制台）捕获。
  const consoleFn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.info;
  consoleFn(`[购物流程] ${message} ${JSON.stringify({ traceId: flowTraceId.value, route: currentRoute.value, ...payload })}`);
}

function startFlow() {
  flowTraceId.value = createTraceId();
  step.value = 'list';
  cart.value = [];
  bizLog('info', '购物流程开始，进入商品列表', { flowTraceId: flowTraceId.value });
}

function openGoods(item: (typeof goods)[number]) {
  currentGoods.value = item;
  step.value = 'detail';
  console.log('浏览商品详情', { skuId: item.id, price: item.price });
  bizLog('info', `浏览商品 ${item.name}`, { skuId: item.id, price: item.price });
}

function addToCart(buyNow = false) {
  const item = currentGoods.value;
  const existed = cart.value.find(entry => entry.id === item.id);
  if (existed) existed.qty += 1;
  else cart.value.push({ id: item.id, name: item.name, price: item.price, qty: 1 });
  console.info('加入购物车', { skuId: item.id, qty: existed ? existed.qty + 1 : 1 });
  bizLog('info', `加入购物车 ${item.name} x1`, { skuId: item.id, cartSize: cart.value.length });
  step.value = buyNow ? 'confirm' : 'cart';
}

function changeQty(item: { id: string; qty: number }, delta: number) {
  item.qty += delta;
  if (item.qty <= 0) cart.value = cart.value.filter(entry => entry.id !== item.id);
  console.log('购物车数量调整', { skuId: item.id, qty: Math.max(0, item.qty) });
}

function goConfirm() {
  if (!cart.value.length) {
    console.warn('空购物车去结算被拦截', { cartSize: 0 });
    showToast('购物车是空的，先去逛逛吧');
    return;
  }
  step.value = 'confirm';
  console.warn('商品库存低于预警阈值', { skuId: cart.value[0].id, remain: 3 });
  bizLog('info', '进入订单确认页', { amount: cartTotal.value, itemCount: cart.value.length });
}

async function submitOrder() {
  const hub = hubHttp.value || fixedHubHttp;
  console.log('提交订单', { amount: cartTotal.value, itemCount: cart.value.length });
  bizLog('info', '提交订单 POST /orders/create', { amount: cartTotal.value });
  try {
    const res = await fetch(`${hub}/demo-backend/orders/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token.value}`,
        'x-trace-id': flowTraceId.value
      },
      body: JSON.stringify({
        itemId: cart.value[0]?.id ?? 'sku_1001',
        qty: cart.value.reduce((sum, item) => sum + item.qty, 0)
      })
    });
    const data = await res.json();
    bizLog('info', `下单成功 ${data.data?.orderId}，后端日志已按同一 TraceId 串联`, {
      orderId: data.data?.orderId,
      amount: data.data?.amount,
      backendTraceId: data.data?.traceId
    });
    step.value = 'pay';
  } catch (err) {
    bizLog('error', '下单请求失败', { reason: err instanceof Error ? err.message : String(err) });
    showToast('下单失败，请重试');
  }
}

function payOrder() {
  step.value = 'loading-pay';
  bizLog('info', '发起支付', { amount: cartTotal.value });
  window.setTimeout(() => {
    bizLog('info', '支付成功，交易关闭', { amount: cartTotal.value });
    step.value = 'done';
    showToast('支付成功');
    void fetchCharity();
  }, 800);
}

// ---- 公益接口：支付成功后请求「一言」公益语录 ----
const charity = ref<{ hitokoto: string; from: string; from_who?: string }>();
const charityLoading = ref(false);

async function fetchCharity() {
  const url = 'https://v1.hitokoto.cn/?c=d&encode=json';
  charityLoading.value = true;
  console.info('[公益请求] GET ' + url + ' 请求参数: { 分类: 文学 }');
  bizLog('info', '支付成功后发起公益语录请求 GET v1.hitokoto.cn', { api: 'hitokoto' });
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    const data = await res.json();
    charity.value = data;
    console.info('[公益请求] 返回数据 ' + res.status + ' ' + JSON.stringify(data));
    bizLog('info', `公益语录返回：${data.hitokoto}`, {
      status: res.status,
      from: data.from,
      author: data.from_who
    });
  } catch (err) {
    console.error('[公益请求] 失败 ' + (err instanceof Error ? err.message : String(err)));
    bizLog('error', '公益语录请求失败', { reason: err instanceof Error ? err.message : String(err) });
  } finally {
    charityLoading.value = false;
  }
}

// ---- 远程诊断 / RPC ----
function clearAddress() {
  address.value = '';
  error.value = '';
  addressInput.value?.focus();
}

function closeDiagnosis() {
  error.value = '';
  dialog.value?.close();
}

function disconnect() {
  stop();
  dialog.value?.close();
  lastActionLog.value = '远程诊断已结束';
  showToast(lastActionLog.value);
}

function loadCheckout() {
  checkoutState.value = 'loading';
  lastActionLog.value = '正在加载结算页组件…';
  // 用本地不存在的模块模拟 CDN 故障，不向第三方发请求。
  const script = document.createElement('script');
  script.type = 'module';
  script.src = '/mock-cdn/checkout-widget.min.js';
  script.onerror = () => {
    checkoutState.value = 'failed';
    lastActionLog.value = '结算页白屏，checkout-widget.min.js 加载失败';
    script.remove();
  };
  script.onload = () => {
    checkoutState.value = 'idle';
    lastActionLog.value = '模块加载成功，未复现故障';
    script.remove();
  };
  document.head.append(script);
}

function triggerError(scenario: typeof errorCases[number]) {
  lastActionLog.value = scenario.detail;
  scenario.run();
}

function showToast(msg: string) {
  toastMsg.value = msg;
  setTimeout(() => {
    if (toastMsg.value === msg) toastMsg.value = '';
  }, 2600);
}

// 模拟原生 App 注入的 JSBridge，并用 logbridge.traceObject 代理追踪
const rawNativeBridge = {
  async getDeviceInfo() {
    await new Promise((r) => setTimeout(r, 15));
    return { model: 'iPhone 15 Pro', os: 'iOS 18.1', battery: 92, network: 'WiFi' };
  },
  async getLocation(opts?: { highAccuracy?: boolean }) {
    await new Promise((r) => setTimeout(r, 28));
    return { lat: 31.2304, lng: 121.4737, city: '上海市', highAccuracy: Boolean(opts?.highAccuracy) };
  },
  shareWechat(payload: { title: string; url: string }) {
    return { shared: true, channel: 'wechat_session', ...payload };
  }
};

// 无 SDK 时（宿主 App 采集模式）用 console 本地追踪：入参、结果、耗时都会被宿主采集器捕获。
function localTraceBridge<T extends Record<string, (...args: never[]) => unknown>>(target: T): T {
  const traced = {} as T;
  for (const [method, fn] of Object.entries(target)) {
    traced[method as keyof T] = ((...args: unknown[]) => {
      const started = Date.now();
      console.info(`[JSBridge] ${method} 入参 ${JSON.stringify(args)}`);
      const result = fn(...(args as never[]));
      if (result instanceof Promise) {
        return result.then((value) => {
          console.info(`[JSBridge] ${method} 返回 ${JSON.stringify(value)} (${Date.now() - started}ms)`);
          return value;
        }, (err: unknown) => {
          console.error(`[JSBridge] ${method} 失败 (${Date.now() - started}ms)`, err);
          throw err;
        });
      }
      console.info(`[JSBridge] ${method} 返回 ${JSON.stringify(result)} (${Date.now() - started}ms)`);
      return result;
    }) as unknown as T[keyof T];
  }
  return traced;
}

const nativeBridge = computed(() => client.value?.traceObject(rawNativeBridge, 'NativeBridge') ?? localTraceBridge(rawNativeBridge));

onMounted(() => {
  if (import.meta.env.DEV) {
    localStorage.setItem('demo_token', token.value);
    localStorage.setItem('app_env', 'local-dev');
  }
  if (inRNWebView) {
    // 宿主采集器只能看到 window error / console；生产版 Vue 会静默吞掉组件错误，
    // 在这里把组件错误转成 console.error 交给宿主上报。
    const app = getCurrentInstance()!.appContext.app;
    app.config.errorHandler = (err, _instance, info) => {
      const detail = err instanceof Error ? err.stack || err.message : String(err);
      console.error(`[Vue Error] ${info} ${detail}`);
    };
  } else {
    connect();
  }
  startFlow();
});

function registerMethods(logbridge: LogBridgeClient) {
  // 注册业务侧可被 PC 后台远程调用的 RPC 方法
  if (import.meta.env.DEV) {
    logbridge.registerMethod({
      name: 'user.resetToken',
      group: '业务方法',
      description: '远程更新移动端 Token 并刷新登录态',
      sampleParams: { token: 'dev_jwt_9981', notify: true },
      handler: (params?: { token?: string; notify?: boolean }) => {
        const nextToken = params?.token || `jwt_${Math.random().toString(36).slice(2, 8)}`;
        token.value = nextToken;
        localStorage.setItem('demo_token', nextToken);
        lastActionLog.value = `收到后台 RPC：Token 已更新为 ${nextToken}`;
        if (params?.notify !== false) {
          showToast(`后台已重置 Token: ${nextToken}`);
        }
        return { success: true, token: nextToken, updatedAt: new Date().toISOString() };
      }
    });
  }

  logbridge.registerMethod({
    name: 'app.showToast',
    group: '业务方法',
    description: '从 PC 后台在手机页面上弹出 Toast 提示',
    sampleParams: { message: '来自 LogBridge 后台的远程调试提示！' },
    handler: (params?: { message?: string }) => {
      const msg = params?.message || 'Hello from LogBridge!';
      showToast(msg);
      lastActionLog.value = `收到后台 Toast 指令：${msg}`;
      return { displayed: true, message: msg };
    }
  });

  logbridge.registerMethod({
    name: 'bridge.callNative',
    group: '业务方法',
    description: '从 PC 后台远程触发原生 JSBridge 方法',
    sampleParams: { method: 'getLocation', highAccuracy: true },
    handler: async (params?: { method?: string; highAccuracy?: boolean }) => {
      const target = params?.method || 'getDeviceInfo';
      lastActionLog.value = `收到后台 RPC：调用 NativeBridge.${target}()`;
      if (target === 'getLocation') {
        return await nativeBridge.value.getLocation({ highAccuracy: params?.highAccuracy });
      }
      return await nativeBridge.value.getDeviceInfo();
    }
  });

  logbridge.registerMethod({
    name: 'router.getPages',
    group: '业务方法',
    description: '查看模拟移动端当前路由栈',
    sampleParams: {},
    handler: () => ({
      current: currentRoute.value,
      stack: ['/pages/home/index', '/pages/cart/index', currentRoute.value]
    })
  });
}

function emitConsoleLogs() {
  console.log('用户浏览商品详情', { skuId: 'SKU-8891', price: 199 });
  console.warn('商品库存低于预警阈值', { skuId: 'SKU-8891', remain: 3 });
  lastActionLog.value = connected.value ? '已发送 Console INFO / WARN 日志' : '仅输出到本地控制台';
}

function emitErrorLog() {
  console.error(new TypeError("Cannot read properties of undefined (reading 'token')"));
  lastActionLog.value = connected.value ? '已发送 Console ERROR 异常日志' : '仅输出到本地控制台';
}

async function callNativeBridge() {
  const info = await nativeBridge.value.getDeviceInfo();
  const loc = await nativeBridge.value.getLocation({ highAccuracy: true });
  lastActionLog.value = `JSBridge 调用成功: ${info.model} / ${loc.city}`;
  showToast(`原生定位：${loc.city}`);
}

async function requestAuthError() {
  const res = await fetch(`${hubHttp.value || fixedHubHttp}/demo-backend/auth/error`, {
    headers: { Authorization: `Bearer ${token.value}`, 'x-trace-id': flowTraceId.value }
  });
  const data = await res.json();
  lastActionLog.value = `模拟 401 报错 (TraceId: ${data.traceId})`;
  showToast('模拟接口 401 鉴权失败');
}

const stepTitle: Record<string, string> = {
  list: '商品列表',
  detail: '商品详情',
  cart: '购物车',
  confirm: '确认订单',
  pay: '收银台',
  done: '支付结果'
};
</script>

<template>
  <div class="min-h-screen flex items-center justify-center p-2 sm:p-6 bg-[#f0f2f5]">
    <div class="w-full max-w-[390px] bg-white rounded-2xl border border-[#e5e7eb] shadow-lg overflow-hidden relative">
      <!-- 模拟 Toast -->
      <div
        v-if="toastMsg"
        class="absolute top-14 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-lg bg-[#111827]/90 text-white text-[12px] shadow-md whitespace-nowrap"
      >
        {{ toastMsg }}
      </div>

      <!-- 模拟手机顶栏 -->
      <div class="bg-[#1677ff] text-white px-4 py-3.5">
        <div class="flex items-center justify-between">
          <div class="font-semibold text-[15px]">智慧商城 · 购物 Demo</div>
          <button
            type="button"
            aria-haspopup="dialog"
            :aria-label="connected ? '远程诊断，LogBridge 已接入' : state === 'connecting' ? '远程诊断，正在连接' : '远程诊断'"
            class="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-full bg-white/15 border border-white/30 hover:bg-white/25 cursor-pointer"
            @click="openDiagnosis()"
          >
            <span class="size-2 rounded-full" :class="connected ? 'bg-emerald-300' : state === 'connecting' ? 'bg-amber-300 animate-pulse' : 'bg-white/70'"></span>
            {{ connected ? 'LogBridge 已接入' : state === 'connecting' ? '连接中…' : '远程诊断' }}
            <span aria-hidden="true">›</span>
          </button>
        </div>
        <div class="text-[11.5px] text-white/80 mt-1">
          购物全链路日志上报验证：浏览 → 加购 → 下单 → 支付，含异常注入
        </div>
      </div>

      <dialog
        ref="dialog"
        aria-labelledby="diagnosis-title"
        class="m-auto w-[350px] max-w-[92vw] rounded-2xl p-5 shadow-xl backdrop:bg-slate-950/40 text-slate-800"
        @cancel.prevent="closeDiagnosis"
      >
        <form class="space-y-4 text-sm" @submit.prevent="connect()">
          <div>
            <h2 id="diagnosis-title" class="text-lg font-semibold">远程诊断</h2>
            <p class="mt-1 text-xs leading-5 text-slate-500">
              {{ connected ? 'LogBridge 已接入。断开后将停止上报日志和接收远程调用。' : '免配对接入：连上 Hub 后日志自动上报，并出现在监控台设备列表。' }}
            </p>
          </div>
          <div>
            <label for="hub-address" class="block mb-1.5 font-medium">Hub 地址</label>
            <div class="relative">
              <input
                id="hub-address"
                ref="addressInput"
                v-model="address"
                :readonly="state !== 'idle'"
                :placeholder="secure ? 'wss://hub.example.com/ws' : '192.168.1.10:9527'"
                class="w-full pl-3 py-2.5 rounded-lg border border-slate-300 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 text-base"
                :class="address && state === 'idle' ? 'pr-11' : 'pr-3'"
                autocomplete="off"
                autocapitalize="none"
                spellcheck="false"
                @input="error = ''"
              />
              <button
                v-if="address && state === 'idle'"
                type="button"
                aria-label="清空地址"
                title="清空地址"
                class="absolute inset-y-0 right-0 w-11 grid place-items-center rounded-lg text-slate-400 hover:text-slate-600 focus-visible:outline-blue-500 cursor-pointer"
                @mousedown.prevent
                @click="clearAddress"
              >
                <svg viewBox="0 0 20 20" class="size-5" aria-hidden="true">
                  <circle cx="10" cy="10" r="9" fill="currentColor" />
                  <path d="m7 7 6 6m0-6-6 6" stroke="white" stroke-width="1.7" stroke-linecap="round" />
                </svg>
              </button>
            </div>
            <p v-if="error" role="alert" class="mt-2 text-xs text-red-600">{{ error }}</p>
            <p v-else-if="state === 'connecting'" role="status" class="mt-2 text-xs text-blue-600">正在连接 Hub…</p>
            <p v-else-if="!connected" class="mt-2 text-xs text-slate-500">
              {{ secure ? '当前页面使用 HTTPS，请填写 WSS 地址。' : '可粘贴监控台的 WS 接入地址，或输入 IP 和端口。' }}
            </p>
          </div>
          <div class="flex gap-3">
            <button type="button" class="flex-1 rounded-lg border border-slate-200 py-2.5 cursor-pointer" @click="closeDiagnosis">
              {{ connected ? '返回' : '取消' }}
            </button>
            <button v-if="connected" type="button" class="flex-1 rounded-lg bg-red-50 text-red-600 py-2.5 cursor-pointer" @click="disconnect">断开连接</button>
            <button v-else type="submit" :disabled="state === 'connecting'" class="flex-1 rounded-lg bg-blue-600 text-white py-2.5 cursor-pointer disabled:opacity-60">
              {{ state === 'connecting' ? '连接中…' : '重新连接' }}
            </button>
          </div>
        </form>
      </dialog>

      <!-- 状态卡片 -->
      <div class="p-4 space-y-3 text-[13px]">
        <div class="p-3 rounded-lg bg-[#f8fafc] border border-[#e5e7eb] space-y-1.5 text-[12px]">
          <div class="flex justify-between">
            <span class="text-[#6b7280]">当前路由：</span>
            <span class="font-mono text-[#111827]">{{ currentRoute }}</span>
          </div>
          <div class="flex justify-between">
            <span class="text-[#6b7280]">流程 TraceId：</span>
            <span class="font-mono text-[#1677ff] font-medium">{{ flowTraceId || '—' }}</span>
          </div>
          <div class="flex justify-between">
            <span class="text-[#6b7280]">当前 Token：</span>
            <span class="font-mono text-[#1677ff] font-medium">{{ token }}</span>
          </div>
          <div aria-live="polite" class="pt-1.5 border-t border-[#e5e7eb] text-[#4b5563] break-all">
            最近动态：{{ lastActionLog }}
          </div>
        </div>

        <!-- 购物流程 -->
        <section class="border border-[#e5e7eb] rounded-lg overflow-hidden">
          <div class="bg-[#1677ff] text-white px-3 py-2 text-xs font-medium flex justify-between">
            <span>{{ stepTitle[step] || '支付中…' }}</span>
            <span class="font-mono">{{ currentRoute }}</span>
          </div>

          <div v-if="step === 'list'" class="divide-y divide-[#f0f0f0]">
            <button
              v-for="item in goods"
              :key="item.id"
              type="button"
              class="w-full flex items-center justify-between px-3 py-3 text-left hover:bg-[#f8fafc] cursor-pointer"
              @click="openGoods(item)"
            >
              <div>
                <div class="text-[13px] font-medium">{{ item.name }}</div>
                <div class="text-[11px] text-gray-400 font-mono">{{ item.id }}</div>
              </div>
              <div class="text-red-500 font-semibold">¥{{ item.price }}</div>
            </button>
          </div>

          <div v-else-if="step === 'detail'" class="p-3 space-y-3">
            <div class="text-lg font-semibold">{{ currentGoods.name }}</div>
            <div class="text-red-500 text-xl font-bold">¥{{ currentGoods.price }}</div>
            <div class="text-xs text-gray-500">模拟商品详情， skuId：{{ currentGoods.id }}</div>
            <div class="flex gap-2">
              <button type="button" class="flex-1 rounded-lg border border-[#1677ff] text-[#1677ff] py-2.5 text-sm cursor-pointer" @click="addToCart(false)">加入购物车</button>
              <button type="button" class="flex-1 rounded-lg bg-[#1677ff] text-white py-2.5 text-sm cursor-pointer" @click="addToCart(true)">立即购买</button>
            </div>
          </div>

          <div v-else-if="step === 'cart'" class="p-3 space-y-2">
            <div v-if="!cart.length" class="text-xs text-gray-400 text-center py-6">购物车是空的</div>
            <div v-for="item in cart" :key="item.id" class="flex items-center justify-between text-[13px]">
              <div class="flex-1">{{ item.name }} <span class="text-gray-400">x{{ item.qty }}</span></div>
              <div class="flex items-center gap-2">
                <button type="button" class="size-7 rounded border border-gray-200 cursor-pointer" @click="changeQty(item, -1)">−</button>
                <button type="button" class="size-7 rounded border border-gray-200 cursor-pointer" @click="changeQty(item, 1)">＋</button>
              </div>
            </div>
            <button type="button" class="w-full rounded-lg bg-[#1677ff] text-white py-2.5 text-sm cursor-pointer" @click="goConfirm">去结算（¥{{ cartTotal }}）</button>
          </div>

          <div v-else-if="step === 'confirm'" class="p-3 space-y-2 text-[13px]">
            <div v-for="item in cart" :key="item.id" class="flex justify-between">
              <span>{{ item.name }} x{{ item.qty }}</span><span>¥{{ item.price * item.qty }}</span>
            </div>
            <div class="flex justify-between border-t border-[#f0f0f0] pt-2 font-semibold">
              <span>合计</span><span class="text-red-500">¥{{ cartTotal }}</span>
            </div>
            <button type="button" class="w-full rounded-lg bg-red-500 text-white py-2.5 text-sm cursor-pointer" @click="submitOrder">提交订单（串联后端日志）</button>
          </div>

          <div v-else-if="step === 'pay'" class="p-6 space-y-3 text-center">
            <div class="text-2xl font-bold text-red-500">¥{{ cartTotal }}</div>
            <div class="text-xs text-gray-500">模拟收银台 · 支付方式：余额</div>
            <button type="button" class="w-full rounded-lg bg-[#1677ff] text-white py-2.5 text-sm cursor-pointer" @click="payOrder">确认支付</button>
          </div>

          <div v-else-if="step === 'loading-pay'" class="p-6 text-center text-sm text-gray-500">支付处理中…</div>

          <div v-else-if="step === 'done'" class="p-6 space-y-3 text-center">
            <div class="text-3xl">✅</div>
            <div class="text-sm font-medium">支付成功</div>
            <div class="text-[11px] text-gray-400 font-mono break-all">流程 TraceId：{{ flowTraceId }}</div>
            <div class="rounded-lg bg-[#f0fdf4] border border-[#bbf7d0] p-3 text-left space-y-1">
              <div class="text-[11px] text-emerald-600 font-medium">🌱 公益语录 · v1.hitokoto.cn</div>
              <div v-if="charityLoading" class="text-xs text-gray-400">请求中…</div>
              <template v-else-if="charity">
                <div class="text-[13px] text-slate-700 leading-relaxed">「{{ charity.hitokoto }}」</div>
                <div class="text-[11px] text-gray-400">—— {{ charity.from_who || '佚名' }}《{{ charity.from }}》</div>
              </template>
              <div v-else class="text-xs text-gray-400">未获取到语录</div>
              <button type="button" class="text-[11px] text-emerald-600 underline cursor-pointer" @click="fetchCharity">再抽一句</button>
            </div>
            <button type="button" class="w-full rounded-lg border border-[#1677ff] text-[#1677ff] py-2.5 text-sm cursor-pointer" @click="startFlow">再来一单（新 TraceId）</button>
          </div>
        </section>

        <button
          type="button"
          class="w-full py-2 px-3 rounded-lg border border-[#d3adf7] bg-[#f9f0ff] text-[#722ed1] text-[13px] font-medium cursor-pointer"
          @click="callNativeBridge"
        >调用原生 JSBridge（自动追踪）</button>

        <!-- 日志与异常模拟 -->
        <section class="border-t border-[#eee] pt-3">
          <h2 class="font-semibold text-[13px]">日志与异常模拟</h2>
          <p class="text-xs text-gray-500 mt-1 mb-2">在监控台筛选 ERROR，点击日志查看资源地址或堆栈；购物链路日志按流程 TraceId 串联。</p>
          <div class="grid grid-cols-2 gap-2 text-xs">
            <button type="button" class="rounded-lg border border-[#d9d9d9] py-2.5 hover:border-[#1677ff] hover:text-[#1677ff] cursor-pointer" @click="emitConsoleLogs">Console INFO / WARN</button>
            <button type="button" class="rounded-lg border border-[#ffd591] bg-[#fff7e6] text-[#d46b08] py-2.5 hover:bg-[#ffe7ba] cursor-pointer" @click="emitErrorLog">Console ERROR 堆栈</button>
            <button type="button" class="rounded-lg border border-[#ffccc7] bg-[#fff2f0] text-[#cf1322] py-2.5 hover:bg-[#ffccc7]/40 cursor-pointer" @click="requestAuthError">模拟 401 鉴权报错</button>
            <button
              type="button"
              class="rounded-lg border border-red-200 bg-red-50 text-red-700 py-2.5 hover:bg-red-100 cursor-pointer"
              :disabled="checkoutState === 'loading'"
              @click="loadCheckout"
            >CDN 失败 · 结算页白屏</button>
            <button
              v-for="scenario in errorCases"
              :key="scenario.label"
              type="button"
              class="rounded-lg border border-gray-200 py-2.5 hover:border-red-300 hover:text-red-700 cursor-pointer"
              @click="triggerError(scenario)"
            >{{ scenario.label }}</button>
          </div>
          <div v-if="checkoutState !== 'idle'" class="mt-2 border border-gray-200 rounded-lg overflow-hidden">
            <div class="bg-gray-50 px-3 py-2 flex justify-between text-xs">
              <span>结算页 · {{ checkoutState === 'loading' ? '加载中' : '组件加载失败' }}</span>
              <button v-if="checkoutState === 'failed'" class="text-blue-600 cursor-pointer" @click="checkoutState = 'idle'">收起白屏</button>
            </div>
            <div class="h-24 bg-white"></div>
          </div>
        </section>

        <div class="pt-2 text-[11.5px] text-[#6b7280] leading-relaxed bg-[#fafafa] p-3 rounded-lg border border-[#f0f0f0]">
          <template v-if="connected">页面加载后自动接入 LogBridge：Console、异常、网络请求与购物链路日志均已上报。可在监控台「App 远程方法调用」里调用 <span class="font-mono">app.showToast</span>。</template>
          <template v-else-if="inRNWebView">宿主 App 已开启诊断时由原生侧采集本页 Console、异常与网络日志；监控台里随宿主 App 查看。</template>
          <template v-else>正在连接 LogBridge Hub…连接后 Console、异常、网络与购物链路日志自动上报。</template>
        </div>
      </div>
    </div>
  </div>
</template>
