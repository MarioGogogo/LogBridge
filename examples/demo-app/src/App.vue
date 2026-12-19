<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { LogBridgeClient } from '@logbridge/sdk-web';
import { useDiagnostics } from './diagnostics';
import { errorCases } from './errorCases';

const token = ref((import.meta.env.DEV && localStorage.getItem('demo_token')) || 'jwt_init_2026');
const currentRoute = ref('/pages/order/confirm');
const toastMsg = ref('');
const lastActionLog = ref('等待操作…');
const { dialog, address, error, state, client, hubHttp, connect, stop, manual, code, remaining, openDiagnosis, switchMode } = useDiagnostics(registerMethods, (message) => {
  lastActionLog.value = message;
  showToast(message);
});
const connected = computed(() => state.value === 'connected');
watch(connected, (online) => {
  if (online) console.info('WebView Demo 初始化完成', { userId: 1024, route: currentRoute.value });
});
const addressInput = ref<HTMLInputElement>();
const secure = location.protocol === 'https:';
const checkoutState = ref<'idle' | 'loading' | 'failed'>('idle');

function clearAddress() {
  address.value = '';
  error.value = '';
  addressInput.value?.focus();
}

function closeDiagnosis() {
  if (!connected.value) stop();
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

const nativeBridge = computed(() => client.value?.traceObject(rawNativeBridge, 'NativeBridge') ?? rawNativeBridge);

onMounted(() => {
  if (import.meta.env.DEV) {
    localStorage.setItem('demo_token', token.value);
    localStorage.setItem('app_env', 'local-dev');
  }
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

async function requestCreateOrder() {
  if (!hubHttp.value) return openDiagnosis();
  const res = await fetch(`${hubHttp.value}/demo-backend/orders/create`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.value}`
    },
    body: JSON.stringify({ itemId: 'sku_1001', qty: 2 })
  });
  const data = await res.json();
  lastActionLog.value = `下单成功: ${data.data?.orderId} (TraceId: ${data.data?.traceId})`;
  showToast(`订单创建成功 ${data.data?.orderId}`);
}

async function requestAuthError() {
  if (!hubHttp.value) return openDiagnosis();
  const res = await fetch(`${hubHttp.value}/demo-backend/auth/error`, {
    headers: { Authorization: `Bearer ${token.value}` }
  });
  const data = await res.json();
  lastActionLog.value = `模拟 401 报错 (TraceId: ${data.traceId})`;
  showToast('模拟接口 401 鉴权失败');
}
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
          <div class="font-semibold text-[15px]">Vue WebView 模拟客户端</div>
          <button
            type="button"
            aria-haspopup="dialog"
            :aria-label="connected ? '远程诊断，LogBridge 已接入' : state === 'connecting' ? '远程诊断，正在连接' : '远程诊断'"
            class="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-full bg-white/15 border border-white/30 hover:bg-white/25 cursor-pointer"
            @click="openDiagnosis()"
          >
            <span class="size-2 rounded-full" :class="connected ? 'bg-emerald-300' : state === 'connecting' ? 'bg-amber-300 animate-pulse' : 'bg-white/70'"></span>
            {{ connected ? 'LogBridge 已接入' : code ? '等待配对' : state === 'connecting' ? '连接中…' : '远程诊断' }}
            <span aria-hidden="true">›</span>
          </button>
        </div>
        <div class="text-[11.5px] text-white/80 mt-1">
          用于验证实时日志、前后端 TraceId 联动与远程 RPC 调用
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
              {{ connected ? 'LogBridge 已接入。结束诊断后将停止上报日志和接收远程调用。' : '仅连接可信的 LogBridge。接入后将上报日志和请求详情，并允许对方调用 Demo 方法。' }}
            </p>
          </div>
          <div v-if="!connected" class="flex rounded-lg bg-slate-100 p-1 text-xs">
            <button v-for="(label, i) in ['配对码连接', '手动连接']" :key="label" type="button"
              class="flex-1 rounded-md py-2 cursor-pointer" :aria-pressed="manual === Boolean(i)"
              :class="manual === Boolean(i) ? 'bg-white text-blue-600 font-medium shadow-sm' : 'text-slate-500'"
              @click="manual !== Boolean(i) && switchMode()">{{ label }}</button>
          </div>
          <div v-if="!manual && !connected" class="text-center space-y-3">
            <p class="text-slate-600">在监控台点击「添加设备」，输入配对码</p>
            <div class="flex justify-center gap-2 font-mono text-3xl font-semibold text-blue-600" role="status">
              <span v-for="(digit, i) in (code || '····')" :key="i" class="grid place-items-center w-12 h-15 rounded-xl bg-blue-50 border border-blue-100">{{ digit }}</span>
            </div>
            <p v-if="error" role="alert" class="text-xs text-red-600">{{ error }}</p>
            <p v-else class="text-xs text-slate-500">{{ code ? '等待配对 · ' + remaining + ' 秒后过期' : '正在连接 Hub…' }}</p>
          </div>
          <div v-if="manual">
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
                autofocus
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
            <p v-else-if="state === 'connecting'" role="status" class="mt-2 text-xs text-blue-600">正在等待 Hub 确认…</p>
            <p v-else-if="!connected" class="mt-2 text-xs text-slate-500">
              {{ secure ? '当前页面使用 HTTPS，请填写 WSS 地址。' : '可粘贴监控台的 WS 接入地址，或输入 IP 和端口。' }}
            </p>
          </div>
          <div class="flex gap-3">
            <button type="button" class="flex-1 rounded-lg border border-slate-200 py-2.5 cursor-pointer" @click="closeDiagnosis">
              {{ connected ? '返回' : '取消' }}
            </button>
            <button v-if="connected" type="button" class="flex-1 rounded-lg bg-red-50 text-red-600 py-2.5 cursor-pointer" @click="disconnect">断开连接</button>
            <button v-else-if="!manual" type="submit" :disabled="!code && !error"
              class="flex-1 rounded-lg bg-blue-600 text-white py-2.5 cursor-pointer disabled:opacity-60">重新生成</button>
            <button v-else type="submit" :disabled="state === 'connecting'" class="flex-1 rounded-lg bg-blue-600 text-white py-2.5 cursor-pointer disabled:opacity-60">
              {{ state === 'connecting' ? '连接中…' : '连接 LogBridge' }}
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
            <span class="text-[#6b7280]">当前 Token：</span>
            <span class="font-mono text-[#1677ff] font-medium">{{ token }}</span>
          </div>
          <div aria-live="polite" class="pt-1.5 border-t border-[#e5e7eb] text-[#4b5563] break-all">
            最近动态：{{ lastActionLog }}
          </div>
        </div>

        <div class="grid grid-cols-1 gap-2.5 pt-1">
          <button
            @click="emitConsoleLogs"
            class="w-full py-2.5 px-3 rounded-lg border border-[#d9d9d9] bg-white hover:border-[#1677ff] hover:text-[#1677ff] font-medium cursor-pointer transition"
          >
            1. 发送 Console INFO / WARN 日志
          </button>

          <button
            @click="callNativeBridge"
            class="w-full py-2.5 px-3 rounded-lg border border-[#d3adf7] bg-[#f9f0ff] text-[#722ed1] hover:bg-[#efdbff] font-medium cursor-pointer transition"
          >
            2. 调用原生 JSBridge (自动追踪)
          </button>

          <button
            @click="requestCreateOrder"
            class="w-full py-2.5 px-3 rounded-lg bg-[#1677ff] hover:bg-[#0958d9] text-white font-medium cursor-pointer transition shadow-sm"
          >
            3. 发起业务请求 POST /orders/create (串联后端日志)
          </button>

          <button
            @click="requestAuthError"
            class="w-full py-2.5 px-3 rounded-lg border border-[#ffccc7] bg-[#fff2f0] text-[#cf1322] hover:bg-[#ffccc7]/40 font-medium cursor-pointer transition"
          >
            4. 模拟 401 鉴权报错 (前后端异常联动)
          </button>

          <button
            @click="emitErrorLog"
            class="w-full py-2.5 px-3 rounded-lg border border-[#ffd591] bg-[#fff7e6] text-[#d46b08] hover:bg-[#ffe7ba] font-medium cursor-pointer transition"
          >
            5. 抛出前端 Console Error 堆栈
          </button>
        </div>

        <section class="border-t border-[#eee] pt-3">
          <h2 class="font-semibold">前端异常模拟</h2>
          <p class="text-xs text-gray-500 mt-1 mb-2">在控制台筛选 ERROR，点击日志查看资源地址或堆栈。</p>
          <div class="grid grid-cols-2 gap-2 text-xs">
            <button
              class="rounded-lg border border-red-200 bg-red-50 text-red-700 py-2.5 hover:bg-red-100 cursor-pointer"
              :disabled="checkoutState === 'loading'"
              @click="loadCheckout"
            >CDN 失败 · 结算页白屏</button>
            <button
              v-for="scenario in errorCases"
              :key="scenario.label"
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
          <template v-if="connected">在监控台「App 远程方法调用」中尝试调用 <span class="font-mono">app.showToast</span>。点击右上角接入状态可结束诊断。</template>
          <template v-else>点击右上角「远程诊断」连接监控台。未接入时，日志只在本地显示。</template>
        </div>
      </div>
    </div>
  </div>
</template>
