<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { VehicleDetails, VehicleRef } from '../../../../packages/application/records.mjs';
import SearchSelect from '../components/SearchSelect.vue';
import VehicleAssociation from './VehicleAssociation.vue';
import { useVehicleLibrary, type VehicleChoice } from './useVehicleLibrary';

const props = defineProps<{ modelValue: VehicleDetails; vehicleRef?: VehicleRef; occurredOn?: string; disabled?: boolean }>();
const emit = defineEmits<{
  'update:modelValue': [value: VehicleDetails];
  'update:vehicleRef': [value: VehicleRef];
}>();
const { available, library, state, load } = useVehicleLibrary();
const fields = [
  { key: 'number', label: '车号' }, { key: 'model', label: '车型' }, { key: 'formation', label: '编成号' },
] as const;
type Field = typeof fields[number]['key'];
const query = ref('');
const activeField = ref<Field | null>(null);
const emptyOptions = [] as const;
const id = useId();
const selected = computed(() => props.vehicleRef && props.occurredOn
  ? library.value?.resolve(props.occurredOn, props.vehicleRef) ?? null : null);
const choices = computed(() => activeField.value && library.value && props.occurredOn
  ? library.value.suggest(props.occurredOn, activeField.value, query.value, props.vehicleRef) : []);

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
  if (choice) emit('update:vehicleRef', { ...choice.ref });
}
function update(key: Field, value: string): void {
  if (!props.disabled) emit('update:modelValue', { ...props.modelValue, [key]: value });
}
function open(key: Field): void {
  if (props.disabled) return;
  activeField.value = key;
  if (available) void load();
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
  <fieldset :disabled="disabled" class="vehicle-fields">
    <legend>车辆信息（均可选）</legend>
    <div class="vehicle-grid">
      <template v-for="field in fields" :key="field.key">
        <SearchSelect v-if="available" :id="`${id}-${field.key}`" :label="field.label"
          :model-value="selected ? choiceId(field.key, selected) : ''"
          :options="activeField === field.key ? activeOptions : emptyOptions"
          :text-value="modelValue[field.key]" allow-custom :filter-options="false" :page-size="50"
          :maxlength="100" :placeholder="selected?.[field.key] || '输入关键词搜索，也可手填'"
          :empty-text="emptyText" :disabled="disabled" :describedby="`${id}-hint`"
          @opened="open(field.key)" @query="query = $event"
          @input-text="update(field.key, $event)" @update:model-value="select(field.key, $event)" />
        <label v-else>{{ field.label }}<input :value="modelValue[field.key]" maxlength="100"
          @input="update(field.key, ($event.target as HTMLInputElement).value)" /></label>
      </template>
    </div>
    <p :id="`${id}-hint`">{{ available ? '输入后从候选中选择，也可直接手填。选择车辆会保留原有手填内容。' : '只填知道的项目即可。' }}</p>
    <p v-if="available">按乘车日期查询。上线日期按批次推定，后续到货的车可能被提前列出。</p>
    <p v-if="activeField && state === 'loading'" role="status">正在加载车辆库…</p>
    <div v-if="activeField && state === 'error'" class="load-error">
      <p role="alert">车辆库加载失败，已填写的信息会保留。</p>
      <button type="button" :disabled="disabled" @click="load">重试车辆库加载</button>
    </div>
    <VehicleAssociation v-if="vehicleRef" :vehicle-ref="vehicleRef" :occurred-on="occurredOn ?? ''" />
    <button v-if="vehicleRef?.matchStatus === 'matched'" type="button" :disabled="disabled" @click="dismiss">解除车辆关联</button>
  </fieldset>
</template>

<style scoped>
.vehicle-fields { display: grid; gap: .6rem; min-width: 0; margin: 0; padding: .75rem; border: 1px solid var(--line-strong); border-radius: var(--radius-1); background: var(--surface); }
.vehicle-grid { display: grid; gap: .5rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); min-width: 0; }
label { display: grid; gap: .25rem; min-width: 0; font-size: .9rem; }
input { width: 100%; min-width: 0; min-height: 44px; padding: .45rem .55rem; font: inherit; border: 1px solid var(--line-strong); border-radius: var(--radius-1); background: var(--surface); }
p { margin: 0; font-size: .85rem; color: var(--ink-2); overflow-wrap: anywhere; }
button { justify-self: start; min-height: 44px; padding: .4rem .7rem; font: inherit; color: var(--accent-ink, var(--ink)); background: var(--surface); border: 1px solid var(--line-strong); border-radius: var(--radius-1); cursor: pointer; }
button:disabled { cursor: default; opacity: .6; }
button:focus-visible, input:focus-visible { outline: 2px solid var(--accent, #226e8f); outline-offset: 2px; }
.load-error { display: grid; gap: .6rem; }
</style>
