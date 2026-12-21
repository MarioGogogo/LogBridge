<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import type { LogEntry, NetworkPayload } from '@logbridge/protocol';
import JsonViewer from './JsonViewer.vue';
import PlatformIcon from './PlatformIcon.vue';
import { logSourcePlatform, platformInfo, webViewOrigin } from '../platform';

const props = defineProps<{
  entry: LogEntry | null;
  hasPrev?: boolean;
  hasNext?: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'trace', traceId: string): void;
  (e: 'prev'): void;
  (e: 'next'): void;
}>();

const copiedTip = ref('');
const activeTab = ref<'formatted' | 'raw'>('formatted');

const isNetwork = computed(() => props.entry?.category === 'network');
const networkData = computed(() =>
  props.entry?.category === 'network' ? (props.entry.payload as NetworkPayload | undefined) : undefined
);

const rawJson = computed(() => {
  if (!props.entry) return '';
  return JSON.stringify(props.entry, null, 2);
});

const payloadData = computed(() => {
  if (!props.entry) return undefined;
  if (props.entry.payload !== undefined) return props.entry.payload;
  if (props.entry.args !== undefined) return props.entry.args;
  return undefined;
});

const payloadJson = computed(() => {
  if (payloadData.value === undefined) return '';
  return JSON.stringify(payloadData.value, null, 2);
});

function handleKeydown(e: KeyboardEvent) {
  if (!props.entry) return;
  if (e.key === 'Escape') {
    emit('close');
  } else if (e.key === 'ArrowUp' && props.hasPrev) {
    e.preventDefault();
    emit('prev');
  } else if (e.key === 'ArrowDown' && props.hasNext) {
    e.preventDefault();
    emit('next');
  }
}

onMounted(() => window.addEventListener('keydown', handleKeydown));
onUnmounted(() => window.removeEventListener('keydown', handleKeydown));

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    copiedTip.value = label;
    setTimeout(() => {
      copiedTip.value = '';
    }, 1800);
  } catch {
    // ignore clipboard errors
  }
}

function copyCurl() {
  const net = networkData.value;
  if (!net) return;
  const parts = [`curl -X ${net.method || 'GET'} '${net.url}'`];
  if (net.requestHeaders) {
    for (const [k, v] of Object.entries(net.requestHeaders)) {
      parts.push(`  -H '${k}: ${v}'`);
    }
  }
  if (net.requestBody !== undefined && net.requestBody !== '') {
    const bodyStr = typeof net.requestBody === 'string' ? net.requestBody : JSON.stringify(net.requestBody);
    parts.push(`  -d '${bodyStr.replace(/'/g, "\\'")}'`);
  }
  void copyText(parts.join(' \\\n'), '已复制 cURL');
}

function formatFullTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function levelBadgeClass(level: string): string {
  const map: Record<string, string> = {
    debug: 'bg-[#fafafa] border-[#d9d9d9] text-[#595959]',
    info: 'bg-[#e6f4ff] border-[#91caff] text-[#1677ff]',
    warn: 'bg-[#fff7e6] border-[#ffd591] text-[#fa8c16]',
    error: 'bg-[#fff2f0] border-[#ffccc7] text-[#ff4d4f]'
  };
  return map[level] || map.info;
}
</script>

<template>
  <Teleport to="body">
    <Transition name="log-backdrop">
      <div
        v-if="entry"
        class="fixed inset-0 z-50 bg-[#111827]/20"
        @click="emit('close')"
      ></div>
    </Transition>

    <Transition name="log-drawer">
      <aside
        v-if="entry"
        class="fixed right-0 top-0 z-50 w-[680px] max-w-[92vw] h-full bg-white shadow-2xl border-l border-[#e5e7eb] flex flex-col"
      >
        <!-- 抽屉顶栏 -->
        <div class="px-5 py-3.5 border-b border-[#f0f0f0] flex items-center justify-between bg-[#fafafa] shrink-0">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-1 h-4 rounded bg-[#1677ff] shrink-0"></span>
            <h3 class="text-[15px] font-semibold text-[#111827] m-0 shrink-0">日志与报文详情</h3>
            <span
              class="px-1.5 py-0.5 rounded border text-[11px] font-medium uppercase shrink-0"
              :class="levelBadgeClass(entry.level)"
            >
              {{ entry.level }}
            </span>
            <span
              v-if="copiedTip"
              class="px-2 py-0.5 rounded bg-[#f6ffed] border border-[#b7eb8f] text-[#52c41a] text-[11px] shrink-0"
            >
              {{ copiedTip }}
            </span>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              :disabled="!hasPrev"
              @click="emit('prev')"
              title="上一条 (↑)"
              class="h-[28px] px-2.5 rounded border border-[#d9d9d9] bg-white hover:border-[#1677ff] hover:text-[#1677ff] disabled:opacity-40 disabled:cursor-not-allowed text-[12px] cursor-pointer"
            >
              ↑ 上一条
            </button>
            <button
              type="button"
              :disabled="!hasNext"
              @click="emit('next')"
              title="下一条 (↓)"
              class="h-[28px] px-2.5 rounded border border-[#d9d9d9] bg-white hover:border-[#1677ff] hover:text-[#1677ff] disabled:opacity-40 disabled:cursor-not-allowed text-[12px] cursor-pointer"
            >
              ↓ 下一条
            </button>
            <div class="w-[1px] h-4 bg-[#e5e7eb] mx-1"></div>
            <button
              type="button"
              @click="emit('close')"
              title="关闭 (ESC)"
              class="h-[28px] w-[28px] rounded border border-transparent hover:bg-[#f0f0f0] text-[#6b7280] hover:text-[#111827] flex items-center justify-center cursor-pointer text-[14px]"
            >
              ✕
            </button>
          </div>
        </div>

        <!-- 快捷操作条 + 视图切换 -->
        <div class="px-5 py-2.5 border-b border-[#f0f0f0] bg-white flex items-center justify-between gap-2 shrink-0">
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              @click="activeTab = 'formatted'"
              class="px-3 py-1 rounded text-[12px] cursor-pointer transition border"
              :class="
                activeTab === 'formatted'
                  ? 'bg-[#e6f4ff] border-[#91caff] text-[#1677ff] font-medium'
                  : 'bg-white border-[#e5e7eb] text-[#4b5563] hover:text-[#1677ff]'
              "
            >
              结构化视图
            </button>
            <button
              type="button"
              @click="activeTab = 'raw'"
              class="px-3 py-1 rounded text-[12px] cursor-pointer transition border"
              :class="
                activeTab === 'raw'
                  ? 'bg-[#e6f4ff] border-[#91caff] text-[#1677ff] font-medium'
                  : 'bg-white border-[#e5e7eb] text-[#4b5563] hover:text-[#1677ff]'
              "
            >
              原始完整 JSON
            </button>
          </div>

          <div class="flex items-center gap-2">
            <button
              v-if="entry.traceId"
              type="button"
              @click="emit('trace', entry.traceId); emit('close')"
              class="h-[28px] px-2.5 rounded border border-[#91caff] bg-[#e6f4ff] text-[#1677ff] hover:bg-[#bae0ff] text-[12px] cursor-pointer"
            >
              链路追踪 ({{ entry.traceId }})
            </button>
            <button
              v-if="isNetwork"
              type="button"
              @click="copyCurl"
              class="h-[28px] px-2.5 rounded border border-[#d9d9d9] bg-white hover:border-[#1677ff] hover:text-[#1677ff] text-[12px] cursor-pointer"
            >
              复制 cURL
            </button>
            <button
              type="button"
              @click="copyText(rawJson, '已复制完整 JSON')"
              class="h-[28px] px-2.5 rounded bg-[#1677ff] hover:bg-[#0958d9] text-white text-[12px] cursor-pointer"
            >
              复制 JSON
            </button>
          </div>
        </div>

        <!-- 抽屉内容滚动区 -->
        <div class="flex-1 overflow-y-auto p-5 space-y-4">
          <!-- 基本元数据表格 (Ant Design Descriptions 风格) -->
          <div class="border border-[#e5e7eb] rounded-md overflow-hidden text-[12px]">
            <div class="grid grid-cols-2 border-b border-[#f0f0f0]">
              <div class="flex min-w-0 border-r border-[#f0f0f0]">
                <div class="w-[84px] shrink-0 px-3 py-2 bg-[#fafafa] text-[#6b7280]">设备 / 服务</div>
                <div class="px-3 py-2 text-[#111827] font-medium break-all">{{ entry.deviceName }}</div>
              </div>
              <div class="flex">
                <div class="w-[84px] shrink-0 px-3 py-2 bg-[#fafafa] text-[#6b7280]">日志来源</div>
                <div class="px-3 py-1.5 flex items-center gap-2 font-semibold" :class="platformInfo(logSourcePlatform(entry)).color">
                  <PlatformIcon :platform="logSourcePlatform(entry)" class="size-6" />
                  {{ platformInfo(logSourcePlatform(entry)).label }}
                </div>
              </div>
            </div>
            <div v-if="webViewOrigin(entry)" class="flex border-b border-[#f0f0f0]">
              <div class="w-[84px] shrink-0 px-3 py-2 bg-[#fafafa] text-[#6b7280]">H5 来源</div>
              <div class="px-3 py-2 text-slate-700 break-all">
                {{ webViewOrigin(entry) }} · {{ platformInfo(entry.platform).label }} 转发
              </div>
            </div>
            <div class="flex border-b border-[#f0f0f0]">
              <div class="w-[84px] shrink-0 px-3 py-2 bg-[#fafafa] text-[#6b7280]">客户端 ID</div>
              <div class="px-3 py-2 mono text-slate-700 break-all select-text">{{ entry.clientId }}</div>
            </div>
            <div class="grid grid-cols-2 border-b border-[#f0f0f0]">
              <div class="flex border-r border-[#f0f0f0]">
                <div class="w-[84px] shrink-0 px-3 py-2 bg-[#fafafa] text-[#6b7280]">采集时间</div>
                <div class="px-3 py-2 text-[#111827] mono">{{ formatFullTime(entry.ts) }}</div>
              </div>
              <div class="flex">
                <div class="w-[84px] shrink-0 px-3 py-2 bg-[#fafafa] text-[#6b7280]">来源分类</div>
                <div class="px-3 py-2 text-[#111827]">{{ entry.category }}</div>
              </div>
            </div>
            <div class="grid grid-cols-2">
              <div class="flex border-r border-[#f0f0f0]">
                <div class="w-[84px] shrink-0 px-3 py-2 bg-[#fafafa] text-[#6b7280]">TraceId</div>
                <div class="px-3 py-2 mono text-[#1677ff]">{{ entry.traceId || '-' }}</div>
              </div>
              <div class="flex">
                <div class="w-[84px] shrink-0 px-3 py-2 bg-[#fafafa] text-[#6b7280]">日志 ID</div>
                <div class="px-3 py-2 mono text-[#6b7280] truncate">{{ entry.id }}</div>
              </div>
            </div>
          </div>

          <template v-if="activeTab === 'formatted'">
            <!-- 完整消息内容 -->
            <div>
              <div class="flex items-center justify-between mb-1.5">
                <span class="text-[12.5px] font-semibold text-[#111827]">日志摘要 / 消息内容</span>
                <button
                  type="button"
                  @click="copyText(entry.message, '已复制消息')"
                  class="text-[11.5px] text-[#1677ff] hover:underline cursor-pointer"
                >
                  复制文本
                </button>
              </div>
              <div class="mono text-[12px] bg-[#f8fafc] border border-[#e5e7eb] rounded p-3 text-[#111827] whitespace-pre-wrap break-all leading-relaxed select-text">
                {{ entry.message }}
              </div>
            </div>

            <!-- 异常堆栈 -->
            <div v-if="entry.stack">
              <div class="text-[12.5px] font-semibold text-[#cf1322] mb-1.5">异常堆栈（Stack Trace）</div>
              <pre class="mono text-[12px] bg-[#fff2f0] border border-[#ffccc7] rounded p-3 text-[#cf1322] whitespace-pre-wrap break-all m-0 leading-relaxed select-text">{{ entry.stack }}</pre>
            </div>

            <!-- 网络请求专属分块展示 -->
            <template v-if="networkData">
              <div>
                <div class="text-[12.5px] font-semibold text-[#111827] mb-1.5">接口概览</div>
                <div class="flex flex-wrap items-center gap-2 p-3 rounded bg-[#f8fafc] border border-[#e5e7eb] text-[12px] mono">
                  <span class="px-2 py-0.5 rounded bg-[#e6f4ff] text-[#1677ff] font-semibold">{{ networkData.method }}</span>
                  <span
                    class="px-2 py-0.5 rounded font-semibold"
                    :class="
                      (networkData.status || 0) >= 400 || networkData.error
                        ? 'bg-[#fff2f0] text-[#ff4d4f]'
                        : 'bg-[#f6ffed] text-[#52c41a]'
                    "
                  >
                    {{ networkData.error ? `ERR: ${networkData.error}` : `HTTP ${networkData.status ?? '-'}` }}
                  </span>
                  <span v-if="networkData.durationMs !== undefined" class="text-[#6b7280]">
                    耗时 {{ networkData.durationMs }}ms
                  </span>
                  <div class="w-full text-[#111827] break-all mt-1 select-text">{{ networkData.url }}</div>
                </div>
              </div>

              <div v-if="networkData.requestHeaders && Object.keys(networkData.requestHeaders).length > 0">
                <div class="text-[12.5px] font-semibold text-[#111827] mb-1.5">Request Headers</div>
                <JsonViewer
                  :key="`${entry.id}-req-headers`"
                  :value="networkData.requestHeaders"
                  :default-expand-depth="1"
                />
              </div>

              <div v-if="networkData.requestBody !== undefined">
                <div class="text-[12.5px] font-semibold text-[#111827] mb-1.5">Request Body</div>
                <JsonViewer
                  :key="`${entry.id}-req-body`"
                  :value="networkData.requestBody"
                  :default-expand-depth="1"
                />
              </div>

              <div v-if="networkData.responseBody !== undefined">
                <div class="flex items-center justify-between mb-1.5">
                  <span class="text-[12.5px] font-semibold text-[#111827]">Response Body</span>
                  <button
                    type="button"
                    @click="copyText(typeof networkData.responseBody === 'string' ? networkData.responseBody : JSON.stringify(networkData.responseBody, null, 2), '已复制响应体')"
                    class="text-[11.5px] text-[#1677ff] hover:underline cursor-pointer"
                  >
                    复制响应
                  </button>
                </div>
                <JsonViewer
                  :key="`${entry.id}-res-body`"
                  :value="networkData.responseBody"
                  :default-expand-depth="1"
                />
              </div>
            </template>

            <!-- 非网络日志的 Payload / Args 参数详情 -->
            <div v-else-if="payloadData !== undefined">
              <div class="flex items-center justify-between mb-1.5">
                <span class="text-[12.5px] font-semibold text-[#111827]">
                  {{ entry.payload !== undefined ? '详细数据（Payload）' : '打印参数（Console Args）' }}
                </span>
                <button
                  type="button"
                  @click="copyText(payloadJson, '已复制参数')"
                  class="text-[11.5px] text-[#1677ff] hover:underline cursor-pointer"
                >
                  复制数据
                </button>
              </div>
              <JsonViewer
                :key="`${entry.id}-payload`"
                :value="payloadData"
                :default-expand-depth="1"
              />
            </div>
          </template>

          <!-- 原始完整 JSON 视图 -->
          <template v-else>
            <JsonViewer
              :key="`${entry.id}-raw`"
              :value="entry"
              :default-expand-depth="1"
            />
          </template>
        </div>

        <!-- 抽屉底栏提示 -->
        <div class="px-5 py-2.5 border-t border-[#f0f0f0] bg-[#fafafa] flex items-center justify-between text-[11.5px] text-[#8c8c8c] shrink-0">
          <span>快捷键：↑ / ↓ 切换上下条日志，ESC 关闭抽屉</span>
          <button
            type="button"
            @click="emit('close')"
            class="px-3 py-1 rounded border border-[#d9d9d9] bg-white hover:border-[#1677ff] hover:text-[#1677ff] text-[#374151] cursor-pointer"
          >
            关 闭
          </button>
        </div>
      </aside>
    </Transition>
  </Teleport>
</template>

<style scoped>
@media (prefers-reduced-motion: no-preference) {
  .log-backdrop-enter-active,
  .log-backdrop-leave-active {
    transition: opacity 200ms ease;
  }

  .log-backdrop-enter-from,
  .log-backdrop-leave-to {
    opacity: 0;
  }

  .log-drawer-enter-active {
    transition: transform 280ms cubic-bezier(0.2, 0, 0, 1);
  }

  .log-drawer-leave-active {
    transition: transform 200ms ease-in;
  }

  .log-drawer-enter-from,
  .log-drawer-leave-to {
    transform: translateX(100%);
  }
}
</style>
