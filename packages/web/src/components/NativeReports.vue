<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import type { NativeReport } from '@logbridge/protocol';
import JsonViewer from './JsonViewer.vue';

const props = defineProps<{ owner: string; clientId: string }>();
const emit = defineEmits<{ trace: [id: string] }>();
const admin = ref(false);
function switchScope(global: boolean) {
  lock();
  admin.value = global;
  if (!global) void load();
}
onMounted(() => { void load(); });

const labels: Record<string, string> = {
  NATIVE_PAIRED: '原生配对成功', NATIVE_EXCEPTION: '原生异常', JVM_UNCAUGHT: 'JVM 闪退', NATIVE_TEST: '测试调用',
  APP_START: '进程启动', HOST_START: '宿主启动', BUNDLE_SELECTED: '选择 Bundle',
  JS_ENTRY_START: '进入 JS', JS_READY: 'JS 就绪', JS_FATAL: 'JS 致命错误',
  REACT_CONTENT_APPEARED: '首屏出现', BUNDLE_READY: 'Bundle 就绪', BUNDLE_ROLLBACK: '版本回滚'
};
const filters = ['全部事件', '异常', '闪退', '测试调用', '启动与回滚'];
const category = (row: NativeReport) => {
  if (row.name === 'JVM_UNCAUGHT') return 2;
  if (row.name === 'NATIVE_EXCEPTION' || row.name === 'JS_FATAL') return 1;
  return row.name === 'NATIVE_TEST' ? 3 : 4;
};
function title(row: NativeReport) {
  const d = row.details;
  return [d?.module, d?.method].filter(Boolean).join('.') || row.name;
}
function time(ts: number) {
  const date = new Date(ts);
  return date.toLocaleString('zh-CN', { hour12: false }) + '.' + String(date.getMilliseconds()).padStart(3, '0');
}
function stack(row: NativeReport) {
  return typeof row.details?.stack === 'string' ? row.details.stack : '';
}
const input = ref('');
const unlocked = ref(false);
const busy = ref(false);
const error = ref('');
const refreshed = ref('');
const items = shallowRef<NativeReport[]>([]);
const query = ref('');
const session = ref('');
const filter = ref(0);
const currentId = ref('');
const next = ref<string | null>(null);
let key = '';
let request: AbortController | undefined;
let timer: number | undefined;
const visible = computed(() => {
  const q = query.value.trim().toLowerCase();
  return items.value.filter(row => {
    if (session.value && session.value !== row.sessionId) return false;
    if (filter.value && filter.value !== category(row)) return false;
    return !q || [row.sessionId, row.eventId, row.name, title(row), row.os, row.app?.version,
      row.bundle?.version, row.bundleRunId, row.details?.code, row.details?.outcome, row.details?.traceId,
      stack(row)].join(' ').toLowerCase().includes(q);
  });
});
const selected = computed(() => visible.value.find(row => row.eventId === currentId.value) || visible.value[0]);
const counts = computed(() => filters.map((_, index) => items.value.filter(row =>
  (!session.value || session.value === row.sessionId) && (!index || index === category(row))).length));
function focusSession(id = '') {
  session.value = id;
  query.value = '';
  filter.value = 0;
}
function lock() {
  request?.abort();
  request = undefined;
  window.clearInterval(timer);
  key = '';
  input.value = '';
  busy.value = false;
  unlocked.value = false;
  items.value = [];
  currentId.value = '';
  next.value = null;
  error.value = '';
  focusSession();
}
onUnmounted(lock);
async function load(older = false) {
  if (busy.value) return;
  if (!unlocked.value) key = admin.value ? input.value.trim() : props.owner;
  if (!key) { error.value = '请输入原生报告读取令牌'; return; }
  busy.value = true;
  const controller = request = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10000);
  try {
    const params = new URLSearchParams();
    if (older && next.value) params.set('before', next.value);
    else if (items.value.length) params.set('latest', items.value[0].eventId);
    if (!admin.value && props.clientId) params.set('clientId', props.clientId);
    const endpoint = admin.value ? '/api/native/events?' : '/api/native/paired?';
    const res = await fetch(endpoint + params, {
      headers: { Authorization: 'Bearer ' + key }, cache: 'no-store', signal: controller.signal
    });
    const data = await res.json();
    if (request !== controller) return;
    if (res.status === 401 || res.status === 503) {
      lock();
      error.value = data.error;
      return;
    }
    if (!res.ok || (!data.unchanged && !Array.isArray(data.events))) throw new Error();
    if (!data.unchanged) {
      const rows: NativeReport[] = data.events;
      const ids = new Set(rows.map(row => row.eventId));
      const previous = items.value.filter(row => !ids.has(row.eventId));
      const overlap = previous.length !== items.value.length;
      if (older || !overlap || !data.next) next.value = data.next;
      items.value = older ? [...previous, ...rows] : [...rows, ...(overlap ? previous : [])];
    }
    if (!unlocked.value) {
      input.value = '';
      unlocked.value = true;
      timer = window.setInterval(() => { if (!document.hidden) void load(); }, 3000);
    }
    error.value = '';
    refreshed.value = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  } catch {
    if (request === controller) error.value = '获取失败，请检查 Hub 连接及服务端版本。';
  } finally {
    window.clearTimeout(timeout);
    if (request === controller) busy.value = false;
  }
}
</script>

<template>
  <main class="flex-1 min-h-0 overflow-auto p-4 flex flex-col gap-3">
    <div class="flex gap-2 items-center text-xs text-slate-600">
      <button class="field" :class="{ active: !admin }" @click="switchScope(false)">已配对设备</button>
      <button class="field" :class="{ active: admin }" @click="switchScope(true)">独立报告目录（管理员）</button>
      <span v-if="!admin">APP 显示 4 位匹配码后，在「添加设备」中输入即可。</span>
    </div>
    <div v-if="!admin && !unlocked" class="ant-card p-5">{{ error || '正在读取配对报告…' }}
      <button v-if="error" class="field" @click="load()">重试</button>
    </div>
    <form v-else-if="!unlocked" @submit.prevent="load()" class="ant-card m-auto p-7 w-full max-w-md">
      <h2 class="font-semibold text-lg text-slate-900">查看原生异常与闪退</h2>
      <p class="mt-2 mb-5 text-slate-500 leading-6">这里显示当前 Hub 报告目录中的所有设备。需要独立的读取令牌，离开此页后自动锁定。</p>
      <label for="native-key" class="font-medium">原生报告读取令牌</label>
      <input id="native-key" v-model="input" type="password" autocomplete="off" placeholder="LOGBRIDGE_NATIVE_READ_TOKEN" class="field w-full mt-2" />
      <p v-if="error" role="alert" class="text-red-600 mt-2">{{ error }}</p>
      <button :disabled="busy" class="primary mt-4 w-full">{{ busy ? '读取中…' : '查看报告' }}</button>
    </form>
    <template v-else>
      <header class="ant-card p-4 flex flex-wrap gap-3 items-center">
        <h2 class="font-semibold text-base">原生异常与闪退</h2>
        <span class="text-slate-500 text-xs">{{ admin ? '独立报告目录 · 全部设备' : clientId ? '当前配对设备' : '我的配对设备' }} · 每 3 秒刷新 · {{ refreshed }}</span>
        <button class="field ml-auto" :disabled="busy" @click="load()">刷新</button>
        <button v-if="admin" class="field" @click="lock">锁定</button>
        <div class="flex gap-2 items-center flex-wrap w-full">
          <button v-for="(label, idx) in filters" :key="label" class="field" :class="{active: filter === idx}" @click="filter = idx">
            {{ label }} <b class="tabular-nums ml-1">{{ counts[idx] }}</b>
          </button>
          <input v-model="query" type="search" aria-label="搜索已加载的原生报告" class="field flex-1 min-w-52" placeholder="搜索已加载的会话、TraceId、方法、错误码或堆栈" />
          <button v-if="session" class="field active" @click="focusSession()">会话 {{ session.slice(0, 8) }} ×</button>
        </div>
        <p v-if="error" role="alert" class="text-red-600">{{ error }}</p>
      </header>
      <div class="grid xl:grid-cols-[minmax(340px,2fr)_minmax(425px,3fr)] gap-3 min-h-0 flex-1">
        <section class="ant-card overflow-auto min-h-56">
          <div class="p-3 border-b border-slate-100 text-slate-500">匹配 {{ visible.length }} 条 · 按接收时间倒序</div>
          <button v-for="row in visible" :key="row.eventId" @click="currentId = row.eventId"
            class="w-full block p-3 text-left border-b border-slate-100 hover:bg-slate-50 cursor-pointer border-l-[3px]"
            :class="selected?.eventId === row.eventId ? 'bg-blue-50 border-l-blue-500' : 'border-l-transparent'">
            <span class="flex items-center gap-2 text-xs text-slate-500">
              <strong class="rounded px-2 py-1" :class="category(row) <= 2 ? 'bg-red-50 text-red-700' : 'bg-slate-100 text-slate-700'">{{ labels[row.name] || row.name }}</strong>
              {{ row.os }} · {{ row.app?.version || '—' }}
              <span class="ml-auto tabular-nums">{{ time(row.ts) }}</span>
            </span>
            <span class="block mt-2 truncate font-medium">{{ title(row) }}</span>
            <span class="block text-xs mt-1 text-slate-500 truncate mono">{{ row.sessionId.slice(0, 8) }} · {{ row.details?.code || row.details?.outcome || row.details?.reason || row.name }}</span>
          </button>
          <p v-if="!visible.length" class="text-center p-8 text-slate-500">{{ items.length ? '当前条件下没有匹配事件' : admin ? '暂无报告。请检查独立上报配置。' : '暂无配对报告。请确认 APP 已连接并启用原生监控。' }}</p>
          <button v-if="next" :disabled="busy" class="w-full p-3 text-blue-600" @click="load(true)">加载更早的报告</button>
        </section>
        <section v-if="selected" class="ant-card p-5 overflow-auto min-h-72" :key="selected.eventId">
          <div class="flex gap-2 items-center justify-between mb-4">
            <h3 class="text-base font-semibold">{{ labels[selected.name] }} · {{ selected.name }}</h3>
            <button class="field text-blue-600 shrink-0" @click="focusSession(selected.sessionId)">查看同一会话</button>
          </div>
          <dl class="grid grid-cols-[86px_minmax(0,1fr)] gap-y-2.5 text-slate-800 break-all">
            <template v-if="selected.replay"><dt>上传方式</dt><dd>重启补报</dd></template>
            <dt>发生时间</dt><dd>{{ time(selected.ts) }}</dd>
            <dt>接收时间</dt><dd>{{ time(selected.receivedAt) }}</dd>
            <dt>应用版本</dt><dd>{{ selected.os }} · {{ selected.app?.version || '—' }} ({{ selected.app?.build || '—' }})</dd>
            <dt>Bundle</dt><dd>{{ selected.bundle?.source || '—' }} {{ selected.bundle?.version }} {{ selected.bundleRunId }}</dd>
            <dt>会话 ID</dt><dd class="mono">{{ selected.sessionId }}</dd>
            <dt>事件 ID</dt><dd class="mono">{{ selected.eventId }}</dd>
            <dt>模块 / 方法</dt><dd>{{ title(selected) }}</dd>
            <dt>错误码</dt><dd>{{ selected.details?.code ?? '—' }}</dd>
            <dt>线程 ID</dt><dd>{{ selected.details?.threadId ?? '—' }}</dd>
            <template v-if="selected.details?.traceId"><dt>TraceId</dt><dd class="mono">
              <button v-if="!admin" class="text-blue-600" @click="emit('trace', selected.details.traceId)">{{ selected.details.traceId }} · 查看链路</button>
              <span v-else>{{ selected.details.traceId }}</span>
            </dd></template>
            <template v-if="selected.details?.outcome"><dt>测试结果</dt><dd>{{ selected.details.outcome }}</dd></template>
          </dl>
          <template v-if="stack(selected)">
            <h4 class="font-semibold mt-5 mb-2">原生异常堆栈</h4>
            <pre class="p-3 rounded bg-red-50 text-red-800 whitespace-pre-wrap break-all text-xs leading-5 mono">{{ stack(selected) }}</pre>
          </template>
          <details class="mt-5"><summary class="cursor-pointer font-semibold mb-2">完整报告 JSON</summary>
            <JsonViewer :value="selected" :default-expand-depth="2" />
          </details>
        </section>
      </div>
    </template>
  </main>
</template>

<style scoped>
.field, .primary { border-radius: 5px; padding: 7px 11px; border: 1px solid #d9dfe8; background: white; }
button { cursor: pointer; }
button:disabled { opacity: .55; cursor: wait; }
.field.active, button.field:hover { color: #1668dc; background: #eaf3ff; border-color: #a3caff; }
.primary { background: #1677ff; color: white; border-color: #1677ff; }
dt { color: #64748b; }
</style>
