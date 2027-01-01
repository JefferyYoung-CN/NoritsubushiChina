<script setup lang="ts">
import { computed, reactive, useId, watch } from 'vue';
import {
  COMMON_FARE_CURRENCIES,
  DEFAULT_FARE_CURRENCY,
  RIDE_DETAIL_GROUPS,
  type RideDetailsForm,
  type RideDetailsFormErrors,
  type RideTextKey,
} from './ride-details';

const props = defineProps<{
  modelValue: RideDetailsForm;
  occurredOn?: string;
  disabled?: boolean;
  errors?: RideDetailsFormErrors;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: RideDetailsForm];
  'update:fareBadInput': [badInput: boolean];
}>();

const errorPrefix = useId();
const boardingErrorId = `${errorPrefix}-boarding-error`;
const fareErrorId = `${errorPrefix}-fare-error`;

const boardingErrors = computed(() => [
  props.errors?.boardingTime,
  props.errors?.alightingDate,
  props.errors?.alightingTime,
].filter((item): item is string => Boolean(item)));

const fareErrors = computed(() => [
  props.errors?.fareAmount,
  props.errors?.fareCurrency,
].filter((item): item is string => Boolean(item)));

const opened = reactive({ boarding: false, operation: false, seating: false });
const groups = RIDE_DETAIL_GROUPS.map(group => {
  const count = computed(() => {
    const form = props.modelValue;
    // 默认下车日期和币种不算填写，票价按一项计。
    const filled = group.fields.filter(({ key }) =>
      form[key].trim() && !(key === 'alightingDate' && form[key] === props.occurredOn));
    return filled.length + (group.id === 'seating' && form.fareAmount.trim() ? 1 : 0);
  });
  // 清空最后一项时保持展开，避免正在编辑的控件失去焦点。
  watch(count, value => { if (value) opened[group.id] = true; }, { immediate: true });
  const total = group.fields.length + (group.id === 'seating' ? 1 : 0);
  return { ...group, count, total };
});
watch(boardingErrors, errors => { if (errors.length) opened.boarding = true; }, { immediate: true });
watch(fareErrors, errors => { if (errors.length) opened.seating = true; }, { immediate: true });

function updateText(key: RideTextKey, event: Event): void {
  emit('update:modelValue', { ...props.modelValue, [key]: (event.target as HTMLInputElement).value });
}

function updateCurrency(event: Event): void {
  emit('update:modelValue', { ...props.modelValue, fareCurrency: (event.target as HTMLSelectElement).value });
}

function updateFareAmount(event: Event): void {
  const input = event.target as HTMLInputElement;
  emit('update:fareBadInput', Boolean(input.validity?.badInput));
  emit('update:modelValue', { ...props.modelValue, fareAmount: input.value });
}

function fieldInvalid(key: RideTextKey): 'true' | undefined {
  if (key === 'alightingDate' && props.errors?.alightingDate) return 'true';
  if (key === 'boardingTime' && props.errors?.boardingTime) return 'true';
  if (key === 'alightingTime' && props.errors?.alightingTime) return 'true';
  return undefined;
}
</script>

<template>
  <template v-for="group in groups" :key="group.id">
    <details class="ride-group" :open="opened[group.id]"
      @toggle="opened[group.id] = ($event.target as HTMLDetailsElement).open">
      <summary>
        {{ group.title }}
        <span class="filled-count" :class="{ 'is-empty': !group.count.value }">已填 {{ group.count.value }}/{{ group.total }} 项</span>
      </summary>
      <fieldset :disabled="disabled" class="ride-details-fields" :data-ride-group="group.id">
        <legend class="sr-only">{{ group.title }}</legend>
        <div class="ride-grid">
          <label v-for="field in group.fields" :key="field.key" :class="{ 'date-field': field.inputType === 'date' }">
            <span>{{ field.label }}</span>
            <input
              :type="field.inputType"
              :data-ride-key="field.key"
              :value="modelValue[field.key]"
              :min="field.key === 'alightingDate' && occurredOn ? occurredOn : undefined"
              :maxlength="field.inputType === 'text' ? 100 : undefined"
              :aria-invalid="fieldInvalid(field.key)"
              :aria-describedby="fieldInvalid(field.key) ? boardingErrorId : undefined"
              @input="updateText(field.key, $event)"
            />
          </label>
        </div>
        <div v-if="group.id === 'boarding' && boardingErrors.length" :id="boardingErrorId"><p v-for="message in boardingErrors" :key="message" class="field-error">{{ message }}</p></div>
        <div v-if="group.id === 'seating'" class="fare-field">
          <span class="fare-label">实付票价</span>
          <div class="fare-inputs">
            <label class="fare-currency">
              <span class="sr-only">票价币种</span>
              <select
                data-ride-key="fareCurrency"
                :value="modelValue.fareCurrency || DEFAULT_FARE_CURRENCY"
                :aria-invalid="errors?.fareCurrency ? 'true' : undefined"
                :aria-describedby="fareErrors.length ? fareErrorId : undefined"
                @change="updateCurrency($event)"
              >
                <option v-for="item in COMMON_FARE_CURRENCIES" :key="item.code" :value="item.code">
                  {{ item.label }}
                </option>
              </select>
            </label>
            <label class="fare-amount">
              <span class="sr-only">票价金额</span>
              <input
                type="number"
                inputmode="decimal"
                min="0"
                step="0.01"
                data-ride-key="fareAmount"
                :value="modelValue.fareAmount"
                :aria-invalid="errors?.fareAmount ? 'true' : undefined"
                :aria-describedby="fareErrors.length ? fareErrorId : undefined"
                @input="updateFareAmount($event)"
              />
            </label>
          </div>
          <div v-if="fareErrors.length" :id="fareErrorId"><p v-for="message in fareErrors" :key="message" class="field-error">{{ message }}</p></div>
        </div>
      </fieldset>
    </details>
    <slot v-if="group.id === 'boarding'" name="vehicle" />
  </template>
</template>

<style scoped>
.ride-details-fields { display: grid; gap: .4rem; min-width: 0; margin: 0; padding: 0 .6rem .6rem; border: 0; }
.ride-grid { display: grid; gap: .4rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); min-width: 0; }
label { display: grid; gap: .15rem; min-width: 0; font-size: .875rem; }
input, select { width: 100%; min-width: 0; min-height: 44px; padding: .45rem .55rem; font: inherit; border: 1px solid var(--line-strong); border-radius: var(--radius-1); background: var(--surface); }
.fare-field { display: grid; gap: .3rem; min-width: 0; }
.fare-label { font-size: .875rem; }
.fare-inputs { display: grid; grid-template-columns: minmax(9.5rem, auto) minmax(0, 1fr); gap: .5rem; min-width: 0; }
.fare-inputs label { display: grid; min-width: 0; }
.field-error { margin: 0; padding: .4rem .6rem; font-size: .86rem; color: var(--danger); background: var(--danger-soft); border-left: 3px solid var(--danger); border-radius: 0 var(--radius-1) var(--radius-1) 0; overflow-wrap: anywhere; }
@media (max-width: 600px) {
  .ride-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .date-field { grid-column: 1 / -1; }
  .fare-inputs { grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); }
  input, select { padding-inline: .3rem; }
}
</style>

<style>
/* 车辆组由插槽传入，四组共用折叠标题和计数样式。 */
.ride-group { min-width: 0; border: 1px solid var(--line-strong); border-radius: var(--radius-1); background: var(--surface); }
.ride-group > summary { min-height: 44px; padding: .65rem .6rem; cursor: pointer; font-size: .9rem; font-weight: 600; }
.ride-group > summary:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.ride-group .filled-count { margin-left: .35rem; padding: .1rem .4rem; font-size: .8rem; color: var(--brand); background: var(--brand-soft); border-radius: var(--radius-1); }
.ride-group .filled-count.is-empty { color: var(--ink-2); background: var(--page); }
</style>
