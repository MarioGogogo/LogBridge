<script setup lang="ts">
import { computed, ref, watch } from 'vue';

defineOptions({
  name: 'JsonTreeNode'
});

export interface ExpandSignal {
  version: number;
  mode: 'expand' | 'collapse' | 'default';
}

const props = withDefaults(
  defineProps<{
    data: unknown;
    nodeKey?: string | number;
    depth?: number;
    defaultExpandDepth?: number;
    expandSignal?: ExpandSignal;
    isLast?: boolean;
  }>(),
  {
    depth: 0,
    defaultExpandDepth: 1,
    isLast: true
  }
);

const PAGE_LIMIT = 100;

const isArray = computed(() => Array.isArray(props.data));
const isObject = computed(
  () => props.data !== null && typeof props.data === 'object' && !Array.isArray(props.data)
);
const isContainer = computed(() => isArray.value || isObject.value);

const entries = computed<Array<{ key: string | number; value: unknown }>>(() => {
  if (isArray.value) {
    return (props.data as unknown[]).map((value, index) => ({ key: index, value }));
  }
  if (isObject.value) {
    return Object.entries(props.data as Record<string, unknown>).map(([key, value]) => ({
      key,
      value
    }));
  }
  return [];
});

const itemCount = computed(() => entries.value.length);
const isEmpty = computed(() => isContainer.value && itemCount.value === 0);

const expanded = ref(props.depth < props.defaultExpandDepth);
const visibleLimit = ref(PAGE_LIMIT);
const copied = ref(false);

watch(
  () => props.expandSignal?.version,
  () => {
    const mode = props.expandSignal?.mode;
    if (mode === 'expand') {
      expanded.value = true;
    } else if (mode === 'collapse') {
      expanded.value = props.depth === 0;
    } else if (mode === 'default') {
      expanded.value = props.depth < props.defaultExpandDepth;
    }
    visibleLimit.value = PAGE_LIMIT;
  }
);

watch(
  () => props.data,
  () => {
    visibleLimit.value = PAGE_LIMIT;
  }
);

const visibleEntries = computed(() => entries.value.slice(0, visibleLimit.value));
const remainingCount = computed(() => Math.max(0, itemCount.value - visibleLimit.value));

const collapsedLabel = computed(() => {
  if (isArray.value) {
    return `Array(${itemCount.value})`;
  }
  const keys = Object.keys(props.data as Record<string, unknown>);
  if (keys.length <= 2) {
    return `{ ${keys.join(', ')} }`;
  }
  return `{ ${keys.slice(0, 2).join(', ')}, … 共 ${keys.length} 字段 }`;
});

const primitiveType = computed(() => {
  if (props.data === null) return 'null';
  if (props.data === undefined) return 'undefined';
  return typeof props.data;
});

const isTruncatedPlaceholder = computed(() => {
  if (typeof props.data !== 'string') return false;
  return /^\[Array\(\d+\)\]$/.test(props.data) || props.data === '[Object]' || props.data === '[Circular]';
});

function toggle() {
  if (!isContainer.value || isEmpty.value) return;
  expanded.value = !expanded.value;
}

function showMore() {
  visibleLimit.value += PAGE_LIMIT;
}

async function copyNode(e: MouseEvent) {
  e.stopPropagation();
  try {
    const text =
      typeof props.data === 'string' ? props.data : JSON.stringify(props.data, null, 2);
    await navigator.clipboard.writeText(text);
    copied.value = true;
    setTimeout(() => {
      copied.value = false;
    }, 1200);
  } catch {
    // ignore clipboard error
  }
}
</script>

<template>
  <div class="leading-[1.6] select-text">
    <!-- 容器节点（Object / Array） -->
    <template v-if="isContainer">
      <div
        class="group flex items-start rounded px-1 -mx-1 transition-colors"
        :class="!isEmpty ? 'cursor-pointer hover:bg-[#eef2f7]/80' : ''"
        @click="toggle"
      >
        <!-- 折叠/展开箭头 -->
        <span
          class="inline-flex items-center justify-center w-4 h-[19px] shrink-0 text-[10px] text-[#64748b] select-none mr-0.5"
        >
          <template v-if="!isEmpty">{{ expanded ? '▾' : '▸' }}</template>
        </span>

        <!-- Key 名 -->
        <span v-if="nodeKey !== undefined" class="shrink-0 mr-1">
          <span v-if="typeof nodeKey === 'string'" class="text-[#6d28d9]">"{{ nodeKey }}"</span>
          <span v-else class="text-[#94a3b8]">{{ nodeKey }}</span>
          <span class="text-[#64748b]">:</span>
        </span>

        <!-- 空对象 / 空数组 -->
        <template v-if="isEmpty">
          <span class="text-[#475569]">{{ isArray ? '[]' : '{}' }}</span>
          <span v-if="!isLast" class="text-[#64748b]">,</span>
        </template>

        <!-- 已展开头部 -->
        <template v-else-if="expanded">
          <span class="text-[#475569]">{{ isArray ? '[' : '{' }}</span>
          <span class="ml-1.5 text-[11px] text-[#94a3b8] select-none">
            {{ isArray ? `${itemCount} 项` : `${itemCount} 字段` }}
          </span>
        </template>

        <!-- 已折叠摘要 -->
        <template v-else>
          <span
            class="inline-flex items-center gap-1 px-1.5 py-0 rounded bg-[#eef2ff] border border-[#c7d2fe] text-[#4338ca] hover:bg-[#e0e7ff] text-[11px] leading-[17px] transition"
            title="点击展开数据"
          >
            {{ collapsedLabel }}
          </span>
          <span v-if="!isLast" class="text-[#64748b] ml-0.5">,</span>
        </template>

        <!-- 悬停复制该节点 -->
        <button
          type="button"
          @click="copyNode"
          class="ml-auto pl-2 text-[10.5px] text-[#94a3b8] hover:text-[#1677ff] opacity-0 group-hover:opacity-100 transition cursor-pointer shrink-0 select-none"
          title="复制此节点 JSON"
        >
          {{ copied ? '已复制' : '复制' }}
        </button>
      </div>

      <!-- 子节点列表 -->
      <div
        v-if="!isEmpty && expanded"
        class="pl-4 ml-[7px] border-l border-[#e2e8f0]"
      >
        <JsonTreeNode
          v-for="(item, idx) in visibleEntries"
          :key="item.key"
          :data="item.value"
          :node-key="item.key"
          :depth="depth + 1"
          :default-expand-depth="defaultExpandDepth"
          :expand-signal="expandSignal"
          :is-last="idx === visibleEntries.length - 1 && remainingCount === 0"
        />
        <div v-if="remainingCount > 0" class="py-1 pl-4">
          <button
            type="button"
            @click.stop="showMore"
            class="px-2 py-0.5 rounded border border-[#91caff] bg-[#e6f4ff] text-[#1677ff] hover:bg-[#bae0ff] text-[11px] cursor-pointer"
          >
            展开更多（剩余 {{ remainingCount }} 项）
          </button>
        </div>
      </div>

      <!-- 闭合括号 -->
      <div v-if="!isEmpty && expanded" class="pl-4 text-[#475569]">
        {{ isArray ? ']' : '}' }}<span v-if="!isLast" class="text-[#64748b]">,</span>
      </div>
    </template>

    <!-- 基础类型叶子节点 -->
    <div v-else class="group flex items-start rounded px-1 -mx-1 hover:bg-[#eef2f7]/60">
      <span class="inline-block w-4 shrink-0 mr-0.5"></span>

      <span v-if="nodeKey !== undefined" class="shrink-0 mr-1">
        <span v-if="typeof nodeKey === 'string'" class="text-[#6d28d9]">"{{ nodeKey }}"</span>
        <span v-else class="text-[#94a3b8]">{{ nodeKey }}</span>
        <span class="text-[#64748b]">:</span>
      </span>

      <span class="break-all whitespace-pre-wrap">
        <span
          v-if="isTruncatedPlaceholder"
          class="px-1.5 py-0 rounded bg-[#fff7e6] border border-[#ffd591] text-[#d46b08] text-[11px]"
          title="旧版 SDK 采集时超出序列化深度被截断，更新 SDK 后重新采集即可完整展开"
        >
          {{ data }}
        </span>
        <span v-else-if="primitiveType === 'string'" class="text-[#15803d]">"{{ data }}"</span>
        <span v-else-if="primitiveType === 'number'" class="text-[#1677ff]">{{ data }}</span>
        <span v-else-if="primitiveType === 'boolean'" class="text-[#d97706] font-medium">{{ String(data) }}</span>
        <span v-else class="text-[#9ca3af] italic">{{ primitiveType }}</span>
        <span v-if="!isLast" class="text-[#64748b]">,</span>
      </span>

      <button
        type="button"
        @click="copyNode"
        class="ml-auto pl-2 text-[10.5px] text-[#94a3b8] hover:text-[#1677ff] opacity-0 group-hover:opacity-100 transition cursor-pointer shrink-0 select-none"
        title="复制此值"
      >
        {{ copied ? '已复制' : '复制' }}
      </button>
    </div>
  </div>
</template>
