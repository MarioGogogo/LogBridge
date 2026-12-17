<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ClientDeviceInfo, RpcHistoryRecord, RpcMethodDescriptor } from '@logbridge/protocol';
import PlatformIcon from './PlatformIcon.vue';
import { platformInfo } from '../platform';

const props = defineProps<{
  devices: ClientDeviceInfo[];
  rpcHistory: RpcHistoryRecord[];
  latestResult: RpcHistoryRecord | null;
  pendingCount: number;
  highlight?: boolean;
}>();

const emit = defineEmits<{
  (e: 'invoke', payload: { clientId: string; method: string; params: unknown }): void;
}>();

const selectedClientId = ref('');
const selectedMethodName = ref('');
const paramsText = ref('{}');
const jsonError = ref('');

const appDevices = computed(() => props.devices.filter((d) => d.platform !== 'backend'));
const onlineAppDevices = computed(() => appDevices.value.filter((d) => d.online));

const activeDevice = computed(() =>
  appDevices.value.find((d) => d.clientId === selectedClientId.value) || null
);

const availableMethods = computed<RpcMethodDescriptor[]>(() => activeDevice.value?.methods || []);

const activeMethod = computed(
  () => availableMethods.value.find((m) => m.name === selectedMethodName.value) || null
);

watch(
  onlineAppDevices,
  (list) => {
    if (!selectedClientId.value && list.length > 0) {
      selectedClientId.value = list[0].clientId;
    } else if (selectedClientId.value && !appDevices.value.some((d) => d.clientId === selectedClientId.value)) {
      selectedClientId.value = list[0]?.clientId || '';
    }
  },
  { immediate: true }
);

watch(
  availableMethods,
  (methods) => {
    if (methods.length === 0) {
      selectedMethodName.value = '';
      paramsText.value = '{}';
      return;
    }
    if (!methods.some((m) => m.name === selectedMethodName.value)) {
      selectMethod(methods[0]);
    }
  },
  { immediate: true }
);

function selectMethod(method: RpcMethodDescriptor) {
  selectedMethodName.value = method.name;
  jsonError.value = '';
  const sample = method.sampleParams ?? {};
  paramsText.value = JSON.stringify(sample, null, 2);
}

function handleMethodDropdownChange() {
  const found = availableMethods.value.find((m) => m.name === selectedMethodName.value);
  if (found) selectMethod(found);
}

function formatParamsJson() {
  try {
    const parsed = paramsText.value.trim() ? JSON.parse(paramsText.value) : {};
    paramsText.value = JSON.stringify(parsed, null, 2);
    jsonError.value = '';
  } catch (err) {
    jsonError.value = err instanceof Error ? err.message : 'JSON 格式错误';
  }
}

function submitInvoke() {
  if (!selectedClientId.value || !selectedMethodName.value) return;
  let parsed: unknown = {};
  try {
    parsed = paramsText.value.trim() ? JSON.parse(paramsText.value) : {};
    jsonError.value = '';
  } catch (err) {
    jsonError.value = `参数 JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`;
    return;
  }

  emit('invoke', {
    clientId: selectedClientId.value,
    method: selectedMethodName.value,
    params: parsed
  });
}

function replayHistory(record: RpcHistoryRecord) {
  selectedClientId.value = record.clientId;
  selectedMethodName.value = record.method;
  paramsText.value = JSON.stringify(record.params ?? {}, null, 2);
  jsonError.value = '';
  emit('invoke', {
    clientId: record.clientId,
    method: record.method,
    params: record.params ?? {}
  });
}

function formatTime(ts: number): string {
  return new Date(ts).toTimeString().slice(0, 8);
}

function formatResult(rec: RpcHistoryRecord | null): string {
  if (!rec) return '// 点击上方「立即执行调用」后，此处实时展示 App 端返回值';
  if (!rec.ok) return `Error: ${rec.error || 'Unknown error'}`;
  return JSON.stringify(rec.result ?? null, null, 2);
}

defineExpose({
  selectDevice(clientId: string) {
    selectedClientId.value = clientId;
  }
});
</script>

<template>
  <section
    class="w-[344px] shrink-0 ant-card flex flex-col overflow-hidden transition-shadow"
    :class="highlight ? 'ring-2 ring-[#1677ff]/40' : ''"
  >
    <div class="px-4 py-3 border-b border-[#f0f0f0] flex items-center justify-between bg-[#fafafa]">
      <div class="flex items-center gap-2">
        <span class="w-1 h-4 rounded bg-[#1677ff]"></span>
        <span class="font-semibold text-[#111827] text-[14px]">App 远程方法调用 (RPC)</span>
      </div>
      <span
        v-if="activeDevice?.online"
        class="px-2 py-0.5 rounded bg-[#f6ffed] border border-[#b7eb8f] text-[#52c41a] text-[11px]"
      >
        设备在线
      </span>
      <span
        v-else
        class="px-2 py-0.5 rounded bg-[#fafafa] border border-[#d9d9d9] text-[#8c8c8c] text-[11px]"
      >
        暂无在线设备
      </span>
    </div>

    <div class="p-4 flex-1 flex flex-col gap-3.5 overflow-y-auto">
      <!-- 1. 选择设备 -->
      <div>
        <div class="flex items-center justify-between mb-1.5 text-[12px]">
          <label for="rpc-device" class="text-[#374151] font-medium">1. 选择目标 App 设备</label>
          <span v-if="activeDevice" class="flex items-center gap-1.5 font-medium" :class="platformInfo(activeDevice.platform).color">
            <PlatformIcon :platform="activeDevice.platform" class="size-5" />
            {{ platformInfo(activeDevice.platform).label }}
          </span>
        </div>
        <select
          id="rpc-device"
          v-model="selectedClientId"
          class="w-full h-[32px] px-2.5 rounded border border-[#d9d9d9] bg-white text-[#111827] focus:border-[#1677ff] focus:outline-none"
        >
          <option v-if="appDevices.length === 0" value="">等待 App SDK 接入...</option>
          <option v-for="dev in appDevices" :key="dev.clientId" :value="dev.clientId">
            {{ dev.online ? '● ' : '○ ' }}{{ dev.deviceName }} ({{ platformInfo(dev.platform).label }})
          </option>
        </select>
      </div>

      <!-- 2. 选择注册方法 -->
      <div>
        <div class="flex items-center justify-between mb-1.5">
          <label class="text-[#374151] font-medium text-[12px]">2. 选择已注册方法</label>
          <span class="text-[11px] text-[#9ca3af]">共 {{ availableMethods.length }} 个</span>
        </div>
        <select
          v-model="selectedMethodName"
          @change="handleMethodDropdownChange"
          :disabled="availableMethods.length === 0"
          class="w-full h-[32px] px-2.5 rounded border border-[#d9d9d9] bg-white text-[#111827] focus:border-[#1677ff] focus:outline-none disabled:bg-[#f5f5f5]"
        >
          <option v-if="availableMethods.length === 0" value="">该设备未注册方法</option>
          <option v-for="m in availableMethods" :key="m.name" :value="m.name">
            {{ m.group ? `[${m.group}] ` : '' }}{{ m.name }}
          </option>
        </select>

        <p v-if="activeMethod?.description" class="mt-1.5 text-[11.5px] text-[#6b7280] leading-snug">
          {{ activeMethod.description }}
        </p>

        <!-- 快捷方法标签 -->
        <div v-if="availableMethods.length > 0" class="mt-2 flex flex-wrap gap-1.5">
          <button
            v-for="m in availableMethods.slice(0, 6)"
            :key="m.name"
            type="button"
            @click="selectMethod(m)"
            class="px-2 py-0.5 rounded border text-[11px] cursor-pointer transition mono"
            :class="
              selectedMethodName === m.name
                ? 'bg-[#e6f4ff] border-[#91caff] text-[#1677ff] font-medium'
                : 'bg-[#f5f7fa] border-[#e5e7eb] text-[#4b5563] hover:border-[#91caff] hover:text-[#1677ff]'
            "
          >
            {{ m.name }}
          </button>
        </div>
      </div>

      <!-- 3. JSON 入参 -->
      <div>
        <div class="flex items-center justify-between mb-1.5">
          <label class="text-[#374151] font-medium text-[12px]">3. 请求参数 (JSON)</label>
          <button
            type="button"
            @click="formatParamsJson"
            class="text-[11px] text-[#1677ff] hover:underline cursor-pointer"
          >
            格式化 JSON
          </button>
        </div>
        <textarea
          v-model="paramsText"
          rows="5"
          class="mono w-full p-2.5 rounded border border-[#d9d9d9] bg-[#f8fafc] text-[12px] text-[#1e293b] focus:border-[#1677ff] focus:bg-white focus:outline-none resize-y"
        ></textarea>
        <div v-if="jsonError" class="mt-1 text-[11.5px] text-[#ff4d4f]">{{ jsonError }}</div>
      </div>

      <!-- 执行按钮 -->
      <button
        type="button"
        @click="submitInvoke"
        :disabled="!activeDevice?.online || !selectedMethodName || pendingCount > 0"
        class="w-full h-[34px] rounded bg-[#1677ff] hover:bg-[#0958d9] disabled:bg-[#bae0ff] disabled:cursor-not-allowed text-white font-medium text-[13px] flex items-center justify-center gap-1.5 cursor-pointer transition shadow-sm"
      >
        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.348a1.125 1.125 0 010 1.971l-11.54 6.347a1.125 1.125 0 01-1.667-.985V5.653z"
          />
        </svg>
        <span>{{ pendingCount > 0 ? '正在等待 App 返回...' : '立即执行调用' }}</span>
      </button>

      <!-- 返回结果区 -->
      <div class="pt-3 border-t border-[#f0f0f0]">
        <div class="flex items-center justify-between mb-1.5">
          <span class="font-medium text-[#374151] text-[12px]">执行返回结果</span>
          <template v-if="latestResult">
            <span
              v-if="latestResult.ok"
              class="px-2 py-0.5 rounded bg-[#f6ffed] border border-[#b7eb8f] text-[#52c41a] text-[11px]"
            >
              执行成功 · {{ latestResult.durationMs }}ms
            </span>
            <span
              v-else
              class="px-2 py-0.5 rounded bg-[#fff2f0] border border-[#ffccc7] text-[#ff4d4f] text-[11px]"
            >
              调用失败 · {{ latestResult.durationMs }}ms
            </span>
          </template>
        </div>
        <pre
          class="mono text-[11.5px] bg-[#f8fafc] border border-[#e5e7eb] rounded p-2.5 overflow-x-auto max-h-[180px] overflow-y-auto m-0 leading-relaxed"
          :class="latestResult && !latestResult.ok ? 'text-[#cf1322] bg-[#fff2f0]/50 border-[#ffccc7]' : 'text-[#1e293b]'"
        >{{ formatResult(latestResult) }}</pre>
      </div>

      <!-- 最近调用记录 -->
      <div class="pt-3 border-t border-[#f0f0f0]">
        <div class="flex items-center justify-between mb-2">
          <span class="font-medium text-[#374151] text-[12px]">最近调用记录</span>
          <span class="text-[11px] text-[#9ca3af]">{{ rpcHistory.length }} 条</span>
        </div>
        <div v-if="rpcHistory.length === 0" class="text-[12px] text-[#9ca3af] py-3 text-center">
          暂无调用记录
        </div>
        <div v-else class="space-y-1.5 max-h-[180px] overflow-y-auto">
          <div
            v-for="item in rpcHistory.slice(0, 10)"
            :key="item.callId"
            class="flex items-center justify-between px-2.5 py-1.5 rounded border"
            :class="
              item.ok
                ? 'bg-[#fafafa] border-[#f0f0f0]'
                : 'bg-[#fff2f0]/50 border-[#ffccc7]'
            "
          >
            <div class="min-w-0 pr-2">
              <div class="mono font-medium text-[#111827] text-[11.5px] truncate">{{ item.method }}</div>
              <div class="text-[11px] text-[#6b7280] truncate">
                {{ formatTime(item.ts) }} · {{ item.durationMs }}ms · {{ item.deviceName }}
              </div>
            </div>
            <button
              type="button"
              @click="replayHistory(item)"
              class="text-[#1677ff] hover:underline text-[11.5px] shrink-0 cursor-pointer"
            >
              重放
            </button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
