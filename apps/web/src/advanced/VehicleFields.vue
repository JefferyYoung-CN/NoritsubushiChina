<script setup lang="ts">
import type { VehicleDetails } from '../../../../packages/application/records.mjs';
const props = defineProps<{ modelValue: VehicleDetails; disabled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: VehicleDetails] }>();
function update(key: keyof VehicleDetails, event: Event): void {
  emit('update:modelValue', { ...props.modelValue, [key]: (event.target as HTMLInputElement).value });
}
</script>

<template>
  <fieldset :disabled="disabled" class="vehicle-fields">
    <legend>车辆信息（均可选）</legend>
    <div class="vehicle-grid">
      <label>车型<input :value="modelValue.model" maxlength="100" @input="update('model', $event)" /></label>
      <label>车号<input :value="modelValue.number" maxlength="100" @input="update('number', $event)" /></label>
      <label>编成号<input :value="modelValue.formation" maxlength="100" @input="update('formation', $event)" /></label>
    </div>
    <p>可只填写知道的项目；当前为自由填写，未匹配车辆库，不计入车辆完乘统计。</p>
  </fieldset>
</template>

<style scoped>
.vehicle-fields { display: grid; gap: .6rem; min-width: 0; margin: 0; padding: .75rem; border: 1px solid var(--line-strong); border-radius: var(--radius-1); background: var(--surface); }
.vehicle-grid { display: grid; gap: .5rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); min-width: 0; }
label { display: grid; gap: .25rem; min-width: 0; font-size: .9rem; }
input { width: 100%; min-width: 0; min-height: 44px; padding: .45rem .55rem; font: inherit; border: 1px solid var(--line-strong); border-radius: var(--radius-1); background: var(--surface); }
p { margin: 0; font-size: .85rem; color: var(--ink-2); overflow-wrap: anywhere; }
</style>
