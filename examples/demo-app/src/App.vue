<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { logbridge } from './main';

const hubHttp = `http://${window.location.hostname || '127.0.0.1'}:9527`;

const token = ref(localStorage.getItem('demo_token') || 'jwt_init_2026');
const currentRoute = ref('/pages/order/confirm');
const toastMsg = ref('');
const lastActionLog = ref('等待操作或接收后台 RPC 指令...');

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

const nativeBridge = logbridge.traceObject(rawNativeBridge, 'NativeBridge');

onMounted(() => {
  localStorage.setItem('demo_token', token.value);
  localStorage.setItem('app_env', 'local-dev');

  // 注册业务侧可被 PC 后台远程调用的 RPC 方法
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
        return await nativeBridge.getLocation({ highAccuracy: params?.highAccuracy });
      }
      return await nativeBridge.getDeviceInfo();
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

  console.info('WebView Demo 初始化完成', { userId: 1024, route: currentRoute.value });
});

function emitConsoleLogs() {
  console.log('用户浏览商品详情', { skuId: 'SKU-8891', price: 199 });
  console.warn('商品库存低于预警阈值', { skuId: 'SKU-8891', remain: 3 });
  lastActionLog.value = '已发送 Console INFO / WARN 日志';
}

function emitErrorLog() {
  console.error(new TypeError("Cannot read properties of undefined (reading 'token')"));
  lastActionLog.value = '已发送 Console ERROR 异常日志';
}

async function callNativeBridge() {
  const info = await nativeBridge.getDeviceInfo();
  const loc = await nativeBridge.getLocation({ highAccuracy: true });
  lastActionLog.value = `JSBridge 调用成功: ${info.model} / ${loc.city}`;
  showToast(`原生定位：${loc.city}`);
}

async function requestCreateOrder() {
  const res = await fetch(`${hubHttp}/demo-backend/orders/create`, {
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
  const res = await fetch(`${hubHttp}/demo-backend/auth/error`, {
    headers: { Authorization: `Bearer ${token.value}` }
  });
  const data = await res.json();
  lastActionLog.value = `模拟 401 报错 (TraceId: ${data.traceId})`;
  showToast('模拟接口 401 鉴权失败');
}
</script>

<template>
  <div class="min-h-screen flex items-center justify-center p-6 bg-[#f0f2f5]">
    <div class="w-[390px] bg-white rounded-2xl border border-[#e5e7eb] shadow-lg overflow-hidden relative">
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
          <span class="text-[11px] px-2 py-0.5 rounded-full bg-white/20">LogBridge 已接入</span>
        </div>
        <div class="text-[11.5px] text-white/80 mt-1">
          用于验证实时日志、前后端 TraceId 联动与远程 RPC 调用
        </div>
      </div>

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
          <div class="pt-1.5 border-t border-[#e5e7eb] text-[#4b5563]">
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

        <div class="pt-2 text-[11.5px] text-[#6b7280] leading-relaxed bg-[#fafafa] p-3 rounded-lg border border-[#f0f0f0]">
          提示：打开 PC 监控后台（默认 <span class="font-mono text-[#1677ff]">http://localhost:9527</span> 或
          <span class="font-mono text-[#1677ff]">http://localhost:5173</span>），在右侧「App 远程方法调用」中尝试调用
          <span class="font-mono">user.resetToken</span> 或 <span class="font-mono">app.showToast</span>，观察本页面实时变化！
        </div>
      </div>
    </div>
  </div>
</template>
