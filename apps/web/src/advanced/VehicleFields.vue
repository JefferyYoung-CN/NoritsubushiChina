<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { VehicleDetails, VehicleRef } from '../../../../packages/application/records.mjs';
import SearchSelect from '../components/SearchSelect.vue';
import VehicleAssociation from './VehicleAssociation.vue';
import type { VehicleChoice } from './useVehicleLibrary';
import { useVehicleLookup } from './useVehicleLookup';

const props = defineProps<{ modelValue: VehicleDetails; cityId?: string | null; vehicleRef?: VehicleRef; occurredOn?: string; disabled?: boolean }>();
const emit = defineEmits<{
  'update:modelValue': [value: VehicleDetails];
  'update:vehicleRef': [value: VehicleRef];
}>();
const fields = [
  { key: 'number', label: '车号' }, { key: 'model', label: '车型' }, { key: 'formation', label: '编成号' },
] as const;
type Field = typeof fields[number]['key'];
const opened = ref(false);
const count = computed(() => fields.filter(({ key }) => props.modelValue[key].trim()).length);
watch([count, () => props.vehicleRef?.matchStatus], ([filled, status]) => {
  if (filled || status === 'matched') opened.value = true;
}, { immediate: true });

const query = ref('');
const activeField = ref<Field | null>(null);
const { available, pilot, state, load, selected, choices, truncated } = useVehicleLookup({
  cityId: () => props.cityId, date: () => props.occurredOn ?? '', reference: () => props.vehicleRef, field: activeField, query,
});
const emptyOptions = [] as const;
const id = useId();

// Each list has its own identity. A chosen car also marks its train and model
// as selected when either of those lists is opened.
function choiceId(key: Field, choice: VehicleChoice): string {
  const idKey = key === 'model' ? 'modelId' : key === 'number' ? 'carId' : 'trainId';
  return choice.ref[idKey] ?? '';
}
const activeOptions = computed(() => {
  const key = activeField.value;
  return key ? choices.value.map(choice => ({
    id: choiceId(key, choice), label: choice[key],
    description: [key !== 'model' && choice.model, key !== 'formation' && choice.formation,
      key !== 'number' && choice.number, choice.manufacturer].filter(Boolean).join(' · '),
  })) : [];
});
function select(key: Field, value: string): void {
  if (props.disabled || !value) return;
  const choice = activeField.value === key && choices.value.find(row => choiceId(key, row) === value);
  if (!choice) return;
  emit('update:vehicleRef', { ...choice.ref });
  const details = { ...props.modelValue };
  for (const { key } of fields) {
    if (choice[key].trim()) details[key] = choice[key];
  }
  emit('update:modelValue', details);
}
function update(key: Field, value: string): void {
  if (!props.disabled) emit('update:modelValue', { ...props.modelValue, [key]: value });
}
function open(key: Field): void {
  if (props.disabled) return;
  activeField.value = key;
  if (available.value && !pilot) void load();
}
function dismiss(): void {
  if (!props.disabled) emit('update:vehicleRef', { matchStatus: 'dismissed', modelId: null, trainId: null, carId: null });
}
const emptyText = computed(() => !props.occurredOn ? '请先确定乘车日期。'
  : state.value === 'loading' || state.value === 'idle' ? '正在加载车辆库…'
  : state.value === 'error' ? '车辆库加载失败，可以继续手填或重试。'
  : '没有找到该日期可选的车辆，可保留手填内容。');
</script>

<template>
  <details class="ride-group" :open="opened" @toggle="opened = ($event.target as HTMLDetailsElement).open">
    <summary>
      车辆信息
      <span class="filled-count" :class="{ 'is-empty': !count }">已填 {{ count }}/{{ fields.length }} 项</span>
    </summary>
    <fieldset :disabled="disabled" class="vehicle-fields" data-ride-group="vehicle">
      <legend class="sr-only">车辆信息</legend>
      <div class="vehicle-grid">
        <template v-for="field in fields" :key="field.key">
          <SearchSelect v-if="available" :id="`${id}-${field.key}`" :label="field.label"
            :model-value="selected ? choiceId(field.key, selected) : ''"
            :options="activeField === field.key ? activeOptions : emptyOptions"
            :text-value="modelValue[field.key]" allow-custom :filter-options="false" :page-size="50"
            :maxlength="100" placeholder=""
            :empty-text="emptyText" :disabled="disabled"
            @opened="open(field.key)" @query="query = $event"
            @input-text="update(field.key, $event)" @update:model-value="select(field.key, $event)" />
          <label v-else>{{ field.label }}<input :value="modelValue[field.key]" maxlength="100"
            @input="update(field.key, ($event.target as HTMLInputElement).value)" /></label>
        </template>
      </div>
      <p v-if="available && activeField && state === 'loading'" role="status">正在加载车辆库…</p>
      <p v-if="available && activeField && truncated" role="status">已显示前 20 个候选，请继续输入缩小范围。</p>
      <div v-if="available && activeField && state === 'error'" class="load-error">
        <p role="alert">车辆库加载失败，已填写的信息会保留。</p>
        <button type="button" :disabled="disabled" @click="load">重试车辆库加载</button>
      </div>
      <VehicleAssociation v-if="vehicleRef" :vehicle-ref="vehicleRef" :city-id="cityId" :occurred-on="occurredOn ?? ''" />
      <button v-if="vehicleRef?.matchStatus === 'matched'" type="button" :disabled="disabled" @click="dismiss">解除车辆关联</button>
    </fieldset>
  </details>
</template>

<style scoped>
.vehicle-fields { display: grid; gap: .6rem; min-width: 0; margin: 0; padding: 0 .6rem .6rem; border: 0; }
.vehicle-grid { display: grid; gap: .5rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); min-width: 0; }
label { display: grid; gap: .25rem; min-width: 0; font-size: .9rem; }
input { width: 100%; min-width: 0; min-height: 44px; padding: .45rem .55rem; font: inherit; border: 1px solid var(--line-strong); border-radius: var(--radius-1); background: var(--surface); }
p { margin: 0; font-size: .85rem; color: var(--ink-2); overflow-wrap: anywhere; }
button { justify-self: start; min-height: 44px; padding: .4rem .7rem; font: inherit; color: var(--accent-ink, var(--ink)); background: var(--surface); border: 1px solid var(--line-strong); border-radius: var(--radius-1); cursor: pointer; }
button:disabled { cursor: default; opacity: .6; }
.load-error { display: grid; gap: .6rem; }
</style>
