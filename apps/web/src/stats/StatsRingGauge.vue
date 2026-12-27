<script setup lang="ts">
/**
 * 方案 B 风格 SVG 圆环进度指示器：纯视觉展示（aria-hidden），
 * 完整数字与单位仍由卡片正文承载，确保读屏清晰且不重复播报。
 */
import { computed } from 'vue';

const props = withDefaults(defineProps<{
  percent: number | null;
  tone?: 'brand' | 'muted' | 'teal';
  size?: number;
}>(), { tone: 'brand', size: 78 });

const radius = 31;
const circumference = 2 * Math.PI * radius;
const clamped = computed(() => (props.percent === null || !Number.isFinite(props.percent)
  ? null
  : Math.max(0, Math.min(100, props.percent))));
const dashOffset = computed(() => (clamped.value === null
  ? circumference
  : circumference * (1 - clamped.value / 100)));
const label = computed(() => (clamped.value === null ? '—' : `${clamped.value.toFixed(1)}%`));
</script>

<template>
  <div class="ring-gauge" :class="`ring-gauge--${tone}`" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true">
    <svg :width="size" :height="size" viewBox="0 0 78 78">
      <circle class="ring-gauge__track" cx="39" cy="39" :r="radius" fill="none" stroke-width="7.5" />
      <circle
        v-if="clamped !== null && clamped > 0"
        class="ring-gauge__fill"
        cx="39"
        cy="39"
        :r="radius"
        fill="none"
        stroke-width="7.5"
        stroke-linecap="round"
        :stroke-dasharray="circumference"
        :stroke-dashoffset="dashOffset"
        transform="rotate(-90 39 39)"
      />
    </svg>
    <span class="ring-gauge__pct">{{ label }}</span>
  </div>
</template>

<style scoped>
.ring-gauge {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
}
.ring-gauge svg {
  display: block;
}
.ring-gauge__track {
  stroke: #e4ebe6;
}
.ring-gauge__fill {
  stroke: var(--brand);
  transition: stroke-dashoffset .35s ease;
}
.ring-gauge--teal .ring-gauge__fill {
  stroke: #0e7c73;
}
.ring-gauge--muted .ring-gauge__fill {
  stroke: #64748b;
}
.ring-gauge__pct {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: .92rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  letter-spacing: -.02em;
  color: var(--ink);
}
</style>
