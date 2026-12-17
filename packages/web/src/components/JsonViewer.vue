<script setup lang="ts">
import { computed, ref } from 'vue';
import JsonTreeNode, { type ExpandSignal } from './JsonTreeNode.vue';

const props = withDefaults(
  defineProps<{
    value: unknown;
    defaultExpandDepth?: number;
    showToolbar?: boolean;
  }>(),
  {
    defaultExpandDepth: 1,
    showToolbar: true
  }
);

const expandSignal = ref<ExpandSignal>({ version: 0, mode: 'default' });
const copied = ref(false);

const parsedResult = computed<{ isJsonTree: boolean; data: unknown; rawText: string }>(() => {
  const val = props.value;
  if (val !== null && typeof val === 'object') {
    return {
      isJsonTree: true,
      data: val,
      rawText: JSON.stringify(val, null, 2)
    };
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed !== null && typeof parsed === 'object') {
          return {
            isJsonTree: true,
            data: parsed,
            rawText: JSON.stringify(parsed, null, 2)
          };
        }
      } catch {
        // not valid JSON, render as raw text
      }
    }
    return {
      isJsonTree: false,
      data: val,
      rawText: val
    };
  }
  return {
    isJsonTree: false,
    data: val,
    rawText: String(val ?? '')
  };
});

function expandAll() {
  expandSignal.value = { version: expandSignal.value.version + 1, mode: 'expand' };
}

function collapseAll() {
  expandSignal.value = { version: expandSignal.value.version + 1, mode: 'collapse' };
}

async function copyAll() {
  try {
    await navigator.clipboard.writeText(parsedResult.value.rawText);
    copied.value = true;
    setTimeout(() => {
      copied.value = false;
    }, 1500);
  } catch {
    // ignore
  }
}
</script>

<template>
  <div class="bg-[#f8fafc] border border-[#e5e7eb] rounded overflow-hidden">
    <div
      v-if="showToolbar && parsedResult.isJsonTree"
      class="px-2.5 py-1 border-b border-[#e5e7eb] bg-[#f1f5f9]/70 flex items-center justify-between text-[11px]"
    >
      <span class="text-[#64748b] select-none">点击节点可折叠 / 展开</span>
      <div class="flex items-center gap-2">
        <button
          type="button"
          @click="expandAll"
          class="text-[#475569] hover:text-[#1677ff] cursor-pointer transition"
        >
          全部展开
        </button>
        <span class="text-[#cbd5e1]">|</span>
        <button
          type="button"
          @click="collapseAll"
          class="text-[#475569] hover:text-[#1677ff] cursor-pointer transition"
        >
          全部折叠
        </button>
        <span class="text-[#cbd5e1]">|</span>
        <button
          type="button"
          @click="copyAll"
          class="text-[#1677ff] hover:underline cursor-pointer transition"
        >
          {{ copied ? '已复制' : '复制 JSON' }}
        </button>
      </div>
    </div>

    <div
      v-if="parsedResult.isJsonTree"
      class="mono text-[12px] p-3 overflow-x-auto text-[#1e293b]"
    >
      <JsonTreeNode
        :data="parsedResult.data"
        :depth="0"
        :default-expand-depth="defaultExpandDepth"
        :expand-signal="expandSignal"
      />
    </div>
    <pre
      v-else
      class="mono text-[12px] p-3 overflow-x-auto text-[#1e293b] m-0 leading-relaxed whitespace-pre-wrap break-all select-text"
    >{{ parsedResult.rawText }}</pre>
  </div>
</template>
