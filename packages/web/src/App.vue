<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ClientDeviceInfo, LogEntry } from '@logbridge/protocol';
import { useLogBridgeHub } from './composables/useLogBridgeHub';
import RpcPanel from './components/RpcPanel.vue';
import LogDetailCard from './components/LogDetailCard.vue';

type NavTab = 'logs' | 'network' | 'bridge' | 'backend' | 'rpc';

const {
  wsConnected,
  devices,
  logs,
  rpcHistory,
  stats,
  serverInfo,
  latestRpcResult,
  rpcPendingMap,
  invokeRpc,
  clearLogs,
  clearOfflineDevices,
  exportLogs
} = useLogBridgeHub();

const activeMenu = ref<NavTab>('logs');
const filterClientId = ref('');
const filterLevel = ref('');
const filterKeyword = ref('');
const activeTraceId = ref('');
const selectedEntry = ref<LogEntry | null>(null);
const pageSize = ref(20);
const currentPage = ref(1);
const rpcHighlight = ref(false);
const copiedWs = ref(false);
const rpcPanelRef = ref<InstanceType<typeof RpcPanel> | null>(null);

const menuLabels: Record<NavTab, string> = {
  logs: '实时日志查询',
  network: '网络请求抓包',
  bridge: 'JSBridge 追踪',
  backend: '后端服务日志',
  rpc: 'RPC 调用审计'
};

const appDevices = computed(() => devices.value.filter((d) => d.platform !== 'backend'));
const offlineAppCount = computed(() => appDevices.value.filter((d) => !d.online).length);
const backendDevices = computed(() => devices.value.filter((d) => d.platform === 'backend'));

const platformBreakdown = computed(() => {
  const online = appDevices.value.filter((d) => d.online);
  const wv = online.filter((d) => d.platform === 'webview').length;
  const uni = online.filter((d) => d.platform === 'uniapp').length;
  const rn = online.filter((d) => d.platform === 'rn').length;
  return `WebView ${wv} · UniApp ${uni} · RN ${rn}`;
});

const rpcSuccessRate = computed(() => {
  if (stats.value.rpcTotal === 0) return '100%';
  return `${((stats.value.rpcSuccessCount / stats.value.rpcTotal) * 100).toFixed(1)}%`;
});

const pendingRpcCount = computed(() => Object.keys(rpcPendingMap.value).length);

const primaryLanWs = computed(() => {
  const ip = serverInfo.value.lanIps[0] || '127.0.0.1';
  return `ws://${ip}:${serverInfo.value.port}/ws`;
});

const filteredLogs = computed(() => {
  const kw = filterKeyword.value.trim().toLowerCase();
  return logs.value.filter((item) => {
    if (activeMenu.value === 'network' && item.category !== 'network') return false;
    if (activeMenu.value === 'bridge' && item.category !== 'bridge') return false;
    if (activeMenu.value === 'backend' && item.category !== 'backend') return false;
    if (activeMenu.value === 'rpc' && item.category !== 'rpc') return false;
    if (activeTraceId.value && item.traceId !== activeTraceId.value) return false;
    if (filterClientId.value && item.clientId !== filterClientId.value) return false;
    if (filterLevel.value && item.level !== filterLevel.value) return false;
    if (kw) {
      const hay = `${item.message} ${item.deviceName} ${item.traceId || ''} ${item.category}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
});

const totalPages = computed(() => Math.max(1, Math.ceil(filteredLogs.value.length / pageSize.value)));

const pagedLogs = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value;
  return filteredLogs.value.slice(start, start + pageSize.value);
});

const selectedLogIndex = computed(() => {
  if (!selectedEntry.value) return -1;
  return filteredLogs.value.findIndex((item) => item.id === selectedEntry.value?.id);
});

function selectPrevLog() {
  if (selectedLogIndex.value > 0) {
    selectedEntry.value = filteredLogs.value[selectedLogIndex.value - 1];
  }
}

function selectNextLog() {
  if (selectedLogIndex.value >= 0 && selectedLogIndex.value < filteredLogs.value.length - 1) {
    selectedEntry.value = filteredLogs.value[selectedLogIndex.value + 1];
  }
}

watch([activeMenu, filterClientId, filterLevel, filterKeyword, activeTraceId, pageSize], () => {
  currentPage.value = 1;
});

watch(devices, (list) => {
  if (filterClientId.value && !list.some((d) => d.clientId === filterClientId.value)) {
    filterClientId.value = '';
  }
});

function switchMenu(tab: NavTab) {
  activeMenu.value = tab;
}

function resetFilters() {
  filterClientId.value = '';
  filterLevel.value = '';
  filterKeyword.value = '';
  activeTraceId.value = '';
  currentPage.value = 1;
}

function focusDevice(dev: ClientDeviceInfo) {
  filterClientId.value = filterClientId.value === dev.clientId ? '' : dev.clientId;
  if (dev.platform !== 'backend') {
    rpcPanelRef.value?.selectDevice(dev.clientId);
  }
}

function focusRpcPanel() {
  rpcHighlight.value = true;
  setTimeout(() => {
    rpcHighlight.value = false;
  }, 800);
}

function handleInvokeRpc(payload: { clientId: string; method: string; params: unknown }) {
  invokeRpc(payload.clientId, payload.method, payload.params);
}

function trackTrace(traceId: string) {
  activeMenu.value = 'logs';
  activeTraceId.value = traceId;
}

async function copyWsUrl() {
  try {
    await navigator.clipboard.writeText(primaryLanWs.value);
    copiedWs.value = true;
    setTimeout(() => (copiedWs.value = false), 1500);
  } catch {
    // ignore
  }
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${d.toTimeString().slice(0, 8)}.${ms}`;
}

function platformTag(platform: string) {
  const map: Record<string, { label: string; cls: string }> = {
    webview: { label: 'WebView', cls: 'bg-[#e6f4ff] text-[#1677ff]' },
    uniapp: { label: 'UniApp', cls: 'bg-[#f6ffed] text-[#389e0d]' },
    rn: { label: 'RN', cls: 'bg-[#f9f0ff] text-[#722ed1]' },
    backend: { label: '后端', cls: 'bg-[#e6fffb] text-[#08979c]' }
  };
  return map[platform] || { label: platform, cls: 'bg-[#f5f5f5] text-[#595959]' };
}

function levelTag(entry: LogEntry) {
  if (entry.category === 'bridge') {
    return { label: 'BRIDGE', cls: 'bg-[#f9f0ff] border-[#d3adf7] text-[#722ed1]' };
  }
  if (entry.category === 'backend' && entry.level !== 'error' && entry.level !== 'warn') {
    return { label: '后端', cls: 'bg-[#e6fffb] border-[#87e8de] text-[#08979c]' };
  }
  if (entry.category === 'rpc' && entry.level !== 'error') {
    return { label: 'RPC', cls: 'bg-[#f0f5ff] border-[#adc6ff] text-[#2f54eb]' };
  }
  const map: Record<string, { label: string; cls: string }> = {
    debug: { label: 'DEBUG', cls: 'bg-[#fafafa] border-[#d9d9d9] text-[#595959]' },
    info: { label: 'INFO', cls: 'bg-[#e6f4ff] border-[#91caff] text-[#1677ff]' },
    warn: { label: 'WARN', cls: 'bg-[#fff7e6] border-[#ffd591] text-[#fa8c16]' },
    error: { label: 'ERROR', cls: 'bg-[#fff2f0] border-[#ffccc7] text-[#ff4d4f]' }
  };
  return map[entry.level] || map.info;
}

function categoryLabel(cat: string): string {
  const map: Record<string, string> = {
    console: 'Console',
    network: '网络请求',
    bridge: 'JSBridge',
    error: '运行异常',
    backend: '后端服务',
    rpc: 'RPC 调用'
  };
  return map[cat] || cat;
}
</script>

<template>
  <div class="h-screen overflow-hidden flex bg-[#f0f2f5] text-[13px]">
    <!-- 左侧经典企业后台导航栏（亮色） -->
    <aside class="w-[224px] shrink-0 h-full bg-white border-r border-[#e5e7eb] flex flex-col justify-between">
      <div class="overflow-y-auto">
        <!-- Logo 区 -->
        <div class="h-[52px] px-4 flex items-center gap-2.5 border-b border-[#f0f0f0]">
          <div
            class="w-7 h-7 rounded bg-[#1677ff] flex items-center justify-center text-white font-bold text-xs shadow-sm"
          >
            LB
          </div>
          <div class="leading-tight">
            <div class="text-[14px] font-semibold text-[#111827] tracking-tight">LogBridge 监控台</div>
            <div class="text-[11px] text-[#6b7280]">跨端日志与远程调试</div>
          </div>
        </div>

        <!-- 导航菜单 -->
        <nav class="py-2 text-[13px] text-[#374151]">
          <div class="px-4 py-1.5 text-[11px] font-medium text-[#9ca3af] tracking-wider">监控中心</div>
          <button
            v-for="tab in (['logs', 'network', 'bridge', 'backend', 'rpc'] as NavTab[])"
            :key="tab"
            type="button"
            @click="switchMenu(tab)"
            class="w-full px-4 py-2.5 flex items-center justify-between text-left transition cursor-pointer"
            :class="
              activeMenu === tab
                ? 'bg-[#e6f4ff] text-[#1677ff] font-medium border-r-[3px] border-[#1677ff]'
                : 'hover:bg-[#f5f7fa] hover:text-[#1677ff]'
            "
          >
            <span>{{ menuLabels[tab] }}</span>
            <span
              v-if="tab === 'rpc'"
              class="text-[10.5px] px-1.5 py-0.5 rounded bg-[#f0f5ff] text-[#2f54eb]"
            >
              RPC
            </span>
          </button>

          <!-- 在线 App 设备 -->
          <div class="mt-4 px-4 py-1.5 text-[11px] font-medium text-[#9ca3af] flex items-center justify-between">
            <span>App 客户端 ({{ appDevices.length }})</span>
            <div class="flex items-center gap-2">
              <button
                v-if="offlineAppCount > 0"
                type="button"
                @click="clearOfflineDevices"
                class="text-[10.5px] text-[#6b7280] hover:text-[#1677ff] transition cursor-pointer"
                title="移除已离线客户端"
              >
                清理离线
              </button>
              <span
                class="w-2 h-2 rounded-full"
                :class="stats.onlineApps > 0 ? 'bg-[#52c41a]' : 'bg-[#d9d9d9]'"
              ></span>
            </div>
          </div>
          <div class="px-3 space-y-1.5">
            <div
              v-if="appDevices.length === 0"
              class="px-2.5 py-3 rounded border border-dashed border-[#d9d9d9] text-[11.5px] text-[#9ca3af] text-center"
            >
              等待 UniApp / RN / WebView 接入
            </div>
            <div
              v-for="dev in appDevices"
              :key="dev.clientId"
              @click="focusDevice(dev)"
              class="cursor-pointer px-2.5 py-2 rounded border transition"
              :class="
                filterClientId === dev.clientId
                  ? 'border-[#1677ff] bg-[#e6f4ff]/60'
                  : 'border-[#f0f0f0] bg-[#fafafa] hover:border-[#91caff]'
              "
            >
              <div class="flex items-center justify-between gap-1">
                <span class="font-medium text-[#111827] text-[12px] flex items-center gap-1.5 truncate">
                  <span
                    class="w-1.5 h-1.5 rounded-full shrink-0"
                    :class="dev.online ? 'bg-[#52c41a]' : 'bg-[#bfbfbf]'"
                  ></span>
                  <span class="truncate">{{ dev.deviceName }}</span>
                </span>
                <span
                  class="text-[10px] px-1.5 py-0.5 rounded shrink-0"
                  :class="platformTag(dev.platform).cls"
                >
                  {{ platformTag(dev.platform).label }}
                </span>
              </div>
              <div class="text-[11px] text-[#6b7280] mt-0.5 pl-3 truncate">
                {{ dev.appName }} · {{ dev.methods.length }} 个方法
              </div>
            </div>
          </div>

          <!-- 后端服务 -->
          <div class="mt-4 px-4 py-1.5 text-[11px] font-medium text-[#9ca3af] flex items-center justify-between">
            <span>后端服务 ({{ backendDevices.length }})</span>
          </div>
          <div class="px-3 space-y-1.5">
            <div
              v-if="backendDevices.length === 0"
              class="px-2.5 py-2.5 rounded border border-dashed border-[#d9d9d9] text-[11.5px] text-[#9ca3af] text-center"
            >
              可通过 HTTP / CLI 管道接入
            </div>
            <div
              v-for="dev in backendDevices"
              :key="dev.clientId"
              @click="focusDevice(dev)"
              class="cursor-pointer px-2.5 py-2 rounded border transition"
              :class="
                filterClientId === dev.clientId
                  ? 'border-[#1677ff] bg-[#e6f4ff]/60'
                  : 'border-[#f0f0f0] bg-[#fafafa] hover:border-[#91caff]'
              "
            >
              <div class="flex items-center justify-between gap-1">
                <span class="font-medium text-[#111827] text-[12px] flex items-center gap-1.5 truncate">
                  <span class="w-1.5 h-1.5 rounded-full bg-[#13c2c2] shrink-0"></span>
                  <span class="truncate">{{ dev.deviceName }}</span>
                </span>
                <span class="text-[10px] px-1.5 py-0.5 rounded bg-[#e6fffb] text-[#08979c]">后端</span>
              </div>
            </div>
          </div>
        </nav>
      </div>

      <!-- 底部连接地址 -->
      <div class="p-3 border-t border-[#f0f0f0] bg-[#fafafa] text-[11px] text-[#6b7280]">
        <div class="flex items-center justify-between mb-1">
          <span>真机 WS 接入地址</span>
          <button
            type="button"
            @click="copyWsUrl"
            class="text-[#1677ff] hover:underline cursor-pointer"
          >
            {{ copiedWs ? '已复制' : '复制' }}
          </button>
        </div>
        <div class="mono text-[#374151] bg-white border border-[#e5e7eb] rounded px-2 py-1 text-[11px] truncate">
          {{ primaryLanWs }}
        </div>
      </div>
    </aside>

    <!-- 右侧主体区 -->
    <div class="flex-1 h-full flex flex-col min-w-0 overflow-hidden">
      <!-- 顶部导航栏 + 面包屑 -->
      <header class="h-[52px] bg-white border-b border-[#e5e7eb] px-5 flex items-center justify-between shrink-0">
        <div class="flex items-center gap-2.5">
          <span class="text-[#6b7280]">监控中心</span>
          <span class="text-[#d1d5db]">/</span>
          <span class="font-medium text-[#111827]">{{ menuLabels[activeMenu] }}</span>
        </div>

        <div class="flex items-center gap-3">
          <span
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[12px]"
            :class="
              wsConnected
                ? 'bg-[#f6ffed] border-[#b7eb8f] text-[#389e0d]'
                : 'bg-[#fff2f0] border-[#ffccc7] text-[#cf1322]'
            "
          >
            <span
              class="w-2 h-2 rounded-full"
              :class="wsConnected ? 'bg-[#52c41a]' : 'bg-[#ff4d4f]'"
            ></span>
            {{ wsConnected ? `Hub 已连接 · ${stats.onlineApps} 台 App · ${stats.onlineBackends} 个后端` : 'Hub 断开重连中...' }}
          </span>

          <button
            type="button"
            @click="focusRpcPanel"
            class="px-3 py-1.5 rounded bg-[#1677ff] hover:bg-[#0958d9] text-white text-[12px] font-medium flex items-center gap-1.5 transition cursor-pointer shadow-sm"
          >
            App 远程方法调用
          </button>

          <div class="h-4 w-[1px] bg-[#e5e7eb]"></div>
          <div class="flex items-center gap-2 text-[#374151]">
            <div class="w-7 h-7 rounded-full bg-[#e6f4ff] text-[#1677ff] font-semibold flex items-center justify-center text-[12px]">
              管
            </div>
            <span class="text-[12px]">开发管理员</span>
          </div>
        </div>
      </header>

      <!-- 经典多页签栏 -->
      <div class="h-[36px] bg-white border-b border-[#e5e7eb] px-5 flex items-center gap-2 text-[12px] shrink-0">
        <button
          v-for="tab in (['logs', 'network', 'bridge', 'backend', 'rpc'] as NavTab[])"
          :key="tab"
          type="button"
          @click="switchMenu(tab)"
          class="px-2.5 py-1 rounded border cursor-pointer transition flex items-center gap-1.5"
          :class="
            activeMenu === tab
              ? 'bg-[#e6f4ff] border-[#91caff] text-[#1677ff] font-medium'
              : 'bg-white border-[#e5e7eb] text-[#6b7280] hover:border-[#91caff] hover:text-[#1677ff]'
          "
        >
          <span v-if="activeMenu === tab" class="w-1.5 h-1.5 rounded-full bg-[#1677ff]"></span>
          <span>{{ menuLabels[tab] }}</span>
        </button>
      </div>

      <!-- 主内容画布 -->
      <main class="p-4 flex-1 flex gap-4 min-w-0 min-h-0 overflow-hidden">
        <!-- 左侧主工作区 -->
        <div class="flex-1 flex flex-col gap-3.5 min-w-0 min-h-0 overflow-hidden">
          <!-- 1. 顶部 4 张核心统计卡片 -->
          <div class="grid grid-cols-4 gap-3.5 shrink-0">
            <div class="ant-card p-3.5">
              <div class="flex items-center justify-between text-[#6b7280] text-[12px]">
                <span>在线调试设备</span>
                <span class="px-1.5 py-0.5 rounded bg-[#f6ffed] text-[#52c41a] text-[11px]">在线</span>
              </div>
              <div class="mt-1.5 flex items-baseline gap-1.5">
                <span class="text-[22px] font-semibold text-[#111827] tabular-nums">{{ stats.onlineApps }}</span>
                <span class="text-[12px] text-[#6b7280]">台</span>
              </div>
              <div class="mt-1 text-[11px] text-[#9ca3af]">{{ platformBreakdown }}</div>
            </div>

            <div class="ant-card p-3.5">
              <div class="flex items-center justify-between text-[#6b7280] text-[12px]">
                <span>累计采集日志</span>
                <span class="px-1.5 py-0.5 rounded bg-[#e6f4ff] text-[#1677ff] text-[11px]">实时</span>
              </div>
              <div class="mt-1.5 flex items-baseline gap-1.5">
                <span class="text-[22px] font-semibold text-[#111827] tabular-nums">
                  {{ stats.totalLogs.toLocaleString() }}
                </span>
                <span class="text-[12px] text-[#6b7280]">条</span>
              </div>
              <div class="mt-1 text-[11px] text-[#9ca3af]">
                当前缓存 {{ logs.length }} / {{ stats.bufferCapacity.toLocaleString() }}
              </div>
            </div>

            <div class="ant-card p-3.5">
              <div class="flex items-center justify-between text-[#6b7280] text-[12px]">
                <span>异常报错 (ERROR)</span>
                <span class="px-1.5 py-0.5 rounded bg-[#fff2f0] text-[#ff4d4f] text-[11px]">告警</span>
              </div>
              <div class="mt-1.5 flex items-baseline gap-1.5">
                <span
                  class="text-[22px] font-semibold tabular-nums"
                  :class="stats.errorCount > 0 ? 'text-[#ff4d4f]' : 'text-[#111827]'"
                >
                  {{ stats.errorCount }}
                </span>
                <span class="text-[12px] text-[#6b7280]">条</span>
              </div>
              <div class="mt-1 text-[11px] text-[#9ca3af]">包含前端运行报错与接口异常</div>
            </div>

            <div class="ant-card p-3.5">
              <div class="flex items-center justify-between text-[#6b7280] text-[12px]">
                <span>App 方法调用 (RPC)</span>
                <span class="px-1.5 py-0.5 rounded bg-[#f9f0ff] text-[#722ed1] text-[11px]">双向</span>
              </div>
              <div class="mt-1.5 flex items-baseline gap-2">
                <span class="text-[22px] font-semibold text-[#111827] tabular-nums">{{ stats.rpcTotal }}</span>
                <span class="text-[12px] text-[#52c41a]">成功率 {{ rpcSuccessRate }}</span>
              </div>
              <div class="mt-1 text-[11px] text-[#9ca3af]">平均耗时 {{ stats.avgRpcDurationMs }}ms</div>
            </div>
          </div>

          <!-- 2. 标准企业条件筛选表单栏 -->
          <div class="ant-card p-3.5 shrink-0">
            <div class="flex flex-wrap items-center gap-3">
              <div class="flex items-center gap-1.5">
                <label class="text-[#374151] whitespace-nowrap">目标端：</label>
                <select
                  v-model="filterClientId"
                  class="h-[30px] px-2.5 rounded border border-[#d9d9d9] bg-white text-[#1f2937] focus:border-[#1677ff] focus:outline-none"
                >
                  <option value="">全部设备与后端</option>
                  <option v-for="dev in devices" :key="dev.clientId" :value="dev.clientId">
                    {{ dev.deviceName }} ({{ platformTag(dev.platform).label }})
                  </option>
                </select>
              </div>

              <div class="flex items-center gap-1.5">
                <label class="text-[#374151] whitespace-nowrap">日志级别：</label>
                <select
                  v-model="filterLevel"
                  class="h-[30px] px-2.5 rounded border border-[#d9d9d9] bg-white text-[#1f2937] focus:border-[#1677ff] focus:outline-none"
                >
                  <option value="">全部级别</option>
                  <option value="debug">DEBUG</option>
                  <option value="info">INFO</option>
                  <option value="warn">WARN</option>
                  <option value="error">ERROR</option>
                </select>
              </div>

              <div class="flex items-center gap-1.5 flex-1 min-w-[200px]">
                <label class="text-[#374151] whitespace-nowrap">关键词 / TraceId：</label>
                <input
                  v-model="filterKeyword"
                  type="text"
                  placeholder="输入关键字、接口路径或 TraceId..."
                  class="flex-1 h-[30px] px-2.5 rounded border border-[#d9d9d9] bg-white text-[#1f2937] focus:border-[#1677ff] focus:outline-none"
                />
              </div>

              <div class="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  @click="resetFilters"
                  class="h-[30px] px-3 rounded bg-white border border-[#d9d9d9] hover:border-[#1677ff] hover:text-[#1677ff] text-[#374151] cursor-pointer transition"
                >
                  重 置
                </button>
                <button
                  type="button"
                  @click="exportLogs"
                  class="h-[30px] px-3 rounded bg-white border border-[#d9d9d9] hover:border-[#1677ff] hover:text-[#1677ff] text-[#374151] cursor-pointer transition"
                >
                  导出 JSON
                </button>
                <button
                  type="button"
                  @click="clearLogs"
                  class="h-[30px] px-3 rounded bg-white border border-[#ffccc7] text-[#ff4d4f] hover:bg-[#fff2f0] cursor-pointer transition"
                >
                  清空日志
                </button>
              </div>
            </div>
          </div>

          <!-- 3. 标准数据表格卡片 -->
          <div class="ant-card flex-1 min-h-0 flex flex-col overflow-hidden">
            <div class="px-4 py-2.5 border-b border-[#f0f0f0] flex items-center justify-between shrink-0">
              <div class="flex items-center gap-2.5">
                <span class="font-semibold text-[#111827] text-[14px]">{{ menuLabels[activeMenu] }}列表</span>
                <span
                  v-if="activeTraceId"
                  class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#e6f4ff] border border-[#91caff] text-[#1677ff] text-[12px]"
                >
                  <span>全链路追踪：<strong class="mono">{{ activeTraceId }}</strong></span>
                  <button type="button" @click="activeTraceId = ''" class="hover:underline ml-1 cursor-pointer">
                    退出追踪
                  </button>
                </span>
              </div>
              <div class="text-[12px] text-[#6b7280]">
                共筛选出 <strong class="text-[#111827]">{{ filteredLogs.length }}</strong> 条记录
              </div>
            </div>

            <div class="overflow-auto flex-1 min-h-0">
              <table class="w-full text-left border-collapse">
                <thead class="sticky top-0 z-10">
                  <tr class="bg-[#fafafa] border-b border-[#f0f0f0] text-[#4b5563] font-medium text-[12px]">
                    <th class="py-2.5 px-3.5 w-[104px]">时间</th>
                    <th class="py-2.5 px-3 w-[132px]">设备 / 服务</th>
                    <th class="py-2.5 px-3 w-[84px]">级别</th>
                    <th class="py-2.5 px-3 w-[86px]">来源分类</th>
                    <th class="py-2.5 px-3">日志内容 / 接口路径</th>
                    <th class="py-2.5 px-3 w-[104px]">TraceId</th>
                    <th class="py-2.5 px-3.5 w-[108px] text-right">操作</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-[#f0f0f0] text-[12.5px]">
                  <tr v-if="pagedLogs.length === 0">
                    <td colspan="7" class="py-12 text-center text-[#9ca3af]">
                      暂无日志数据 — 启动接入 SDK 的 App / Demo 页面或通过后端接口推送即可实时展示
                    </td>
                  </tr>
                  <tr
                    v-for="item in pagedLogs"
                    :key="item.id"
                    @click="selectedEntry = item"
                    class="cursor-pointer transition"
                    :class="[
                      selectedEntry?.id === item.id
                        ? 'bg-[#e6f4ff]/50'
                        : item.level === 'error'
                          ? 'bg-[#fff2f0]/40 hover:bg-[#fff2f0]/70'
                          : 'hover:bg-[#fafafa]'
                    ]"
                  >
                    <td class="py-2.5 px-3.5 mono text-[#6b7280] text-[12px] whitespace-nowrap">
                      {{ formatTime(item.ts) }}
                    </td>
                    <td class="py-2.5 px-3 text-[#111827] whitespace-nowrap font-medium">
                      {{ item.deviceName }}
                    </td>
                    <td class="py-2.5 px-3 whitespace-nowrap">
                      <span
                        class="inline-block px-1.5 py-0.5 rounded border text-[11px] font-medium"
                        :class="levelTag(item).cls"
                      >
                        {{ levelTag(item).label }}
                      </span>
                    </td>
                    <td class="py-2.5 px-3 text-[#4b5563] whitespace-nowrap">
                      {{ categoryLabel(item.category) }}
                    </td>
                    <td
                      class="py-2.5 px-3 mono text-[12px] text-[#1f2937] max-w-[380px] truncate"
                      :title="item.message"
                    >
                      {{ item.message }}
                    </td>
                    <td class="py-2.5 px-3 mono text-[12px] whitespace-nowrap" @click.stop>
                      <button
                        v-if="item.traceId"
                        type="button"
                        @click="trackTrace(item.traceId)"
                        class="text-[#1677ff] hover:underline cursor-pointer"
                      >
                        {{ item.traceId }}
                      </button>
                      <span v-else class="text-[#d1d5db]">-</span>
                    </td>
                    <td class="py-2.5 px-3.5 text-right whitespace-nowrap space-x-2" @click.stop>
                      <button
                        type="button"
                        @click="selectedEntry = item"
                        class="text-[#1677ff] hover:underline cursor-pointer"
                      >
                        详情
                      </button>
                      <button
                        v-if="item.traceId"
                        type="button"
                        @click="trackTrace(item.traceId)"
                        class="text-[#1677ff] hover:underline cursor-pointer"
                      >
                        链路
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <!-- 经典企业分页栏 -->
            <div class="px-4 py-2.5 border-t border-[#f0f0f0] bg-[#fafafa] flex items-center justify-between text-[12px] text-[#6b7280] shrink-0">
              <div>
                第 {{ currentPage }} / {{ totalPages }} 页，共 {{ filteredLogs.length }} 条
              </div>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  :disabled="currentPage <= 1"
                  @click="currentPage--"
                  class="px-2.5 py-1 rounded border border-[#d9d9d9] bg-white hover:border-[#1677ff] hover:text-[#1677ff] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  上一页
                </button>
                <button
                  type="button"
                  :disabled="currentPage >= totalPages"
                  @click="currentPage++"
                  class="px-2.5 py-1 rounded border border-[#d9d9d9] bg-white hover:border-[#1677ff] hover:text-[#1677ff] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  下一页
                </button>
                <select
                  v-model.number="pageSize"
                  class="h-[26px] px-2 rounded border border-[#d9d9d9] bg-white text-[#374151]"
                >
                  <option :value="20">20 条/页</option>
                  <option :value="50">50 条/页</option>
                  <option :value="100">100 条/页</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        <!-- 右侧：App 远程方法调用面板 -->
        <RpcPanel
          ref="rpcPanelRef"
          :devices="devices"
          :rpc-history="rpcHistory"
          :latest-result="latestRpcResult"
          :pending-count="pendingRpcCount"
          :highlight="rpcHighlight"
          @invoke="handleInvokeRpc"
        />
      </main>
    </div>

    <!-- 右侧滑出详情抽屉（Ant Design Drawer 风格，不占底部空间、无需滚动） -->
    <LogDetailCard
      :entry="selectedEntry"
      :has-prev="selectedLogIndex > 0"
      :has-next="selectedLogIndex >= 0 && selectedLogIndex < filteredLogs.length - 1"
      @close="selectedEntry = null"
      @trace="trackTrace"
      @prev="selectPrevLog"
      @next="selectNextLog"
    />
  </div>
</template>
