<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import type { VehicleRef } from '../../../../packages/application/records.mjs';
import { useVehicleLookup } from './useVehicleLookup';

const props = defineProps<{ vehicleRef: VehicleRef; cityId?: string | null; occurredOn: string; lazy?: boolean }>();
const root = ref<HTMLElement>();
const waiting = ref(import.meta.env.VITE_TRANSIT_PILOT === '1' && props.lazy === true
  && typeof IntersectionObserver !== 'undefined');
let observer: IntersectionObserver | undefined;
const { available, pilot, associationState: state, selected: choice, resolve: load } = useVehicleLookup({
  cityId: () => props.cityId, date: () => waiting.value ? '' : props.occurredOn,
  reference: () => waiting.value ? undefined : props.vehicleRef,
});
onMounted(() => {
  if (!waiting.value || !root.value) return;
  observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    waiting.value = false;
    observer?.disconnect();
  }, { rootMargin: '200px' });
  observer.observe(root.value);
});
watch(() => props.lazy, lazy => {
  if (!lazy) { waiting.value = false; observer?.disconnect(); }
});
onUnmounted(() => observer?.disconnect());
watch([() => props.vehicleRef.matchStatus, () => props.cityId, available], ([status]) => {
  if (!pilot && status === 'matched' && available.value) void load();
}, { immediate: true });
</script>

<template>
  <div ref="root" class="vehicle-association">
    <p v-if="vehicleRef.matchStatus === 'dismissed'">已解除车辆关联，手填资料继续保留。</p>
    <p v-else-if="!available">车辆库暂不可用，已保存的关联会保留。</p>
    <p v-else-if="waiting">车辆关联将在显示时读取。</p>
    <p v-else-if="state === 'loading' || state === 'idle'" role="status">正在读取车辆关联…</p>
    <template v-else-if="state === 'error'">
      <p>车辆关联暂时无法读取，已保存的关联会保留。</p>
      <button type="button" @click="load">重试读取车辆关联</button>
    </template>
    <template v-else-if="choice">
      <p><strong>已选车辆</strong> {{ choice.model }}<template v-if="choice.formation"> · 编成 {{ choice.formation }}</template><template v-if="choice.number"> · 车号 {{ choice.number }}</template></p>
    </template>
    <p v-else>未能匹配该日期的车辆，已保存的关联会保留。</p>
  </div>
</template>

<style scoped>
.vehicle-association { display: grid; gap: .25rem; padding: .55rem .65rem; border-left: 3px solid var(--accent, #226e8f); background: var(--surface); }
p { margin: 0; font-size: .85rem; color: var(--ink-2); overflow-wrap: anywhere; }
strong { color: var(--ink); }
button { justify-self: start; min-height: 44px; padding: .4rem .7rem; font: inherit; color: var(--ink); background: var(--surface); border: 1px solid var(--line-strong); border-radius: var(--radius-1); }
</style>
