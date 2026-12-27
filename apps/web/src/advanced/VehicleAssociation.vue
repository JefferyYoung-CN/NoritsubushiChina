<script setup lang="ts">
import { computed, watch } from 'vue';
import type { VehicleRef } from '../../../../packages/application/records.mjs';
import { useVehicleLibrary } from './useVehicleLibrary';

const props = defineProps<{ vehicleRef: VehicleRef; occurredOn: string }>();
const { available, library, state, load } = useVehicleLibrary();
watch(() => props.vehicleRef.matchStatus, status => {
  if (status === 'matched' && available) void load();
}, { immediate: true });
const choice = computed(() => props.vehicleRef.matchStatus === 'matched' && props.occurredOn
  ? library.value?.resolve(props.occurredOn, props.vehicleRef) ?? null : null);
</script>

<template>
  <div class="vehicle-association">
    <p v-if="vehicleRef.matchStatus === 'dismissed'">已解除车辆关联，手填资料继续保留。</p>
    <p v-else-if="!available">车辆库暂不可用，已保存的关联会保留。</p>
    <p v-else-if="state === 'loading' || state === 'idle'" role="status">正在读取车辆关联…</p>
    <template v-else-if="state === 'error'">
      <p>车辆关联暂时无法读取，已保存的关联会保留。</p>
      <button type="button" @click="load">重试读取车辆关联</button>
    </template>
    <template v-else-if="choice">
      <p><strong>已选车辆</strong> {{ choice.model }}<template v-if="choice.formation"> · 编成 {{ choice.formation }}</template><template v-if="choice.number"> · 车号 {{ choice.number }}</template></p>
      <p>按乘车日期关联，上线日期按批次推定。车辆完乘统计尚未开放。</p>
    </template>
    <p v-else>未能匹配该日期的车辆，已保存的关联会保留。</p>
  </div>
</template>

<style scoped>
.vehicle-association { display: grid; gap: .25rem; padding: .55rem .65rem; border-left: 3px solid var(--accent, #226e8f); background: var(--surface); }
p { margin: 0; font-size: .85rem; color: var(--ink-2); overflow-wrap: anywhere; }
strong { color: var(--ink); }
button { justify-self: start; min-height: 44px; padding: .4rem .7rem; font: inherit; color: var(--ink); background: var(--surface); border: 1px solid var(--line-strong); border-radius: var(--radius-1); }
button:focus-visible { outline: 2px solid var(--accent, #226e8f); outline-offset: 2px; }
</style>
