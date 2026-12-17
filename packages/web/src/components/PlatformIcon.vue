<script setup lang="ts">
import { computed } from 'vue';
import type { PlatformType } from '@logbridge/protocol';
import { platformInfo } from '../platform';

const props = defineProps<{ platform: PlatformType }>();
const info = computed(() => platformInfo(props.platform));
</script>

<template>
  <span class="inline-flex shrink-0 items-center justify-center" :title="info.label">
    <img v-if="info.icon" :src="info.icon" :alt="info.label" class="size-full object-contain" />
    <svg v-else viewBox="0 0 24 24" class="size-full" role="img" :aria-label="info.label">
      <g v-if="platform === 'backend'">
        <rect x="2" y="3" width="20" height="8" rx="2.5" fill="#64748b" />
        <rect x="2" y="13" width="20" height="8" rx="2.5" fill="#475569" />
        <path d="M6 7h5M6 17h5" stroke="white" stroke-width="1.6" stroke-linecap="round" />
        <circle cx="18" cy="7" r="1.5" fill="#5eead4" />
        <circle cx="18" cy="17" r="1.5" fill="#5eead4" />
      </g>
      <path v-else d="M3 4h18v13H3zM12 17v3m-5 0h10" fill="none" stroke="#64748b" stroke-width="2" stroke-linejoin="round" />
    </svg>
  </span>
</template>
