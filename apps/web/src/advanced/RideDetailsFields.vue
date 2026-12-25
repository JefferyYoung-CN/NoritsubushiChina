<script setup lang="ts">
import { computed, useId } from 'vue';
import {
  BOARDING_FIELDS,
  COMMON_FARE_CURRENCIES,
  DEFAULT_FARE_CURRENCY,
  OPERATION_FIELDS,
  SEATING_TEXT_FIELDS,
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
  <fieldset :disabled="disabled" class="ride-details-fields" data-ride-group="boarding">
    <legend>乘降信息（均可选）</legend>
    <div class="ride-grid">
      <label v-for="field in BOARDING_FIELDS" :key="field.key">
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
    <div v-if="boardingErrors.length" :id="boardingErrorId"><p v-for="message in boardingErrors" :key="message" class="field-error">{{ message }}</p></div>
    <p class="ride-note">下车日期默认与乘车日期一致，仅改跨日或填写下车时间/站台时一并保存，且不能早于乘车日期。</p>
  </fieldset>

  <slot name="vehicle" />

  <fieldset :disabled="disabled" class="ride-details-fields" data-ride-group="operation">
    <legend>运行信息（均可选）</legend>
    <div class="ride-grid">
      <label v-for="field in OPERATION_FIELDS" :key="field.key">
        <span>{{ field.label }}</span>
        <input
          type="text"
          :data-ride-key="field.key"
          :value="modelValue[field.key]"
          maxlength="100"
          @input="updateText(field.key, $event)"
        />
      </label>
    </div>
  </fieldset>

  <fieldset :disabled="disabled" class="ride-details-fields" data-ride-group="seating">
    <legend>乘车席位（均可选）</legend>
    <div class="ride-grid">
      <label v-for="field in SEATING_TEXT_FIELDS" :key="field.key">
        <span>{{ field.label }}</span>
        <input
          type="text"
          :data-ride-key="field.key"
          :value="modelValue[field.key]"
          maxlength="100"
          @input="updateText(field.key, $event)"
        />
      </label>
    </div>
    <div class="fare-field">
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
            placeholder="如 6.50"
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
    <p class="ride-note">均可选，可只填写知道的项目；实付票价仅填非负数字并选择币种，不用于时刻表校验或车次统计。</p>
  </fieldset>
</template>

<style scoped>
.ride-details-fields { display: grid; gap: .6rem; min-width: 0; margin: 0; padding: .75rem; border: 1px solid var(--line-strong); border-radius: var(--radius-1); background: var(--surface); }
.ride-grid { display: grid; gap: .5rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); min-width: 0; }
label { display: grid; gap: .25rem; min-width: 0; font-size: .9rem; }
input, select { width: 100%; min-width: 0; min-height: 44px; padding: .45rem .55rem; font: inherit; border: 1px solid var(--line-strong); border-radius: var(--radius-1); background: var(--surface); }
.fare-field { display: grid; gap: .3rem; min-width: 0; }
.fare-label { font-size: .9rem; }
.fare-inputs { display: grid; grid-template-columns: minmax(9.5rem, auto) minmax(0, 1fr); gap: .5rem; min-width: 0; }
.fare-inputs label { display: grid; min-width: 0; }
.field-error { margin: 0; padding: .4rem .6rem; font-size: .86rem; color: var(--danger); background: var(--danger-soft); border-left: 3px solid var(--danger); border-radius: 0 var(--radius-1) var(--radius-1) 0; overflow-wrap: anywhere; }
.ride-note { margin: 0; font-size: .85rem; color: var(--ink-2); overflow-wrap: anywhere; }
@media (max-width: 480px) { .fare-inputs { grid-template-columns: 1fr; } }
</style>
