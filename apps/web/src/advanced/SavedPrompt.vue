<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import type { RideDetails, VehicleDetails, VehicleRef } from '../../../../packages/application/records.mjs';
import VehicleFields from './VehicleFields.vue';
import RideDetailsFields from './RideDetailsFields.vue';
import {
  compactRideDetails,
  emptyRideDetailsForm,
  sameRideDetailsForm,
  trimVehicleDetails,
  validateRideDetailsForm,
  type RideDetailsForm,
  type RideDetailsFormErrors,
} from './ride-details';

const props = defineProps<{
  saved: { recordId: string; message: string; cityId?: string | null; occurredOn?: string };
  occurredOn?: string;
  disabled?: boolean;
  feedback?: { ok: boolean; message: string } | null;
}>();
const emit = defineEmits<{
  vehicle: [recordId: string, details: VehicleDetails, rideDetails?: RideDetails, vehicleRef?: VehicleRef];
  restart: [];
}>();

const effectiveOccurredOn = computed(() => props.occurredOn ?? props.saved.occurredOn ?? '');
const filling = ref(false);
const vehicleRef = ref<VehicleRef>();
const details = ref<VehicleDetails>({ model: '', number: '', formation: '' });
const rideDetails = ref<RideDetailsForm>(emptyRideDetailsForm(effectiveOccurredOn.value));
const hadRide = ref(false);
const fareBadInput = ref(false);
const validationErrors = ref<RideDetailsFormErrors>({});
const localError = ref('');
const submitted = ref<{ details: VehicleDetails; form: RideDetailsForm; vehicleRef?: VehicleRef } | null>(null);
const form = ref<HTMLFormElement | null>(null);

watch(() => props.saved.recordId, () => {
  filling.value = false;
  vehicleRef.value = undefined;
  details.value = { model: '', number: '', formation: '' };
  rideDetails.value = emptyRideDetailsForm(effectiveOccurredOn.value);
  hadRide.value = false;
  fareBadInput.value = false;
  validationErrors.value = {};
  localError.value = '';
  submitted.value = null;
});

watch(effectiveOccurredOn, (next) => {
  if (!filling.value) rideDetails.value = emptyRideDetailsForm(next);
});

const currentFeedback = computed(() => submitted.value
  && !fareBadInput.value
  && (['model', 'number', 'formation'] as const).every(key => details.value[key].trim() === submitted.value!.details[key])
  && sameRideDetailsForm(rideDetails.value, submitted.value.form)
  && JSON.stringify(vehicleRef.value) === JSON.stringify(submitted.value.vehicleRef)
  ? props.feedback : null);

const successAnnouncement = ref('');
const errorAnnouncement = ref('');
watch([currentFeedback, localError], ([feedback, error]) => {
  successAnnouncement.value = !error && feedback?.ok ? feedback.message : '';
  errorAnnouncement.value = error || (feedback && !feedback.ok ? feedback.message : '');
});

const heading = ref<HTMLElement | null>(null);
onMounted(() => { void nextTick(() => heading.value?.focus()); });

function showVehicle(): void {
  filling.value = true;
  void nextTick(() => form.value?.querySelector('summary')?.focus());
}

function clearValidation(): void {
  validationErrors.value = {};
  localError.value = '';
}

async function submit(): Promise<void> {
  if (props.disabled) return;
  localError.value = '';
  successAnnouncement.value = '';
  errorAnnouncement.value = '';
  await nextTick();
  const validation = validateRideDetailsForm(rideDetails.value, effectiveOccurredOn.value, { fareBadInput: fareBadInput.value });
  if (validation.message) {
    validationErrors.value = validation.errors;
    localError.value = validation.message;
    return;
  }
  clearValidation();
  const trimmedDetails = trimVehicleDetails(details.value);
  const compactedRide = compactRideDetails(rideDetails.value, effectiveOccurredOn.value);
  const includeRide = Object.keys(compactedRide).length > 0 || hadRide.value;
  if (Object.keys(compactedRide).length > 0) hadRide.value = true;
  submitted.value = { details: trimmedDetails, form: { ...rideDetails.value }, vehicleRef: vehicleRef.value && { ...vehicleRef.value } };
  if (vehicleRef.value) {
    emit('vehicle', props.saved.recordId, { ...trimmedDetails }, includeRide ? { ...compactedRide } : undefined, { ...vehicleRef.value });
  } else if (includeRide) {
    emit('vehicle', props.saved.recordId, { ...trimmedDetails }, { ...compactedRide });
  } else {
    emit('vehicle', props.saved.recordId, { ...trimmedDetails });
  }
}
</script>

<template>
  <section class="saved-prompt" aria-labelledby="adv-saved">
    <h2 id="adv-saved" ref="heading" tabindex="-1">乘车记录已保存</h2>
    <p role="status">{{ saved.message }}</p>
    <p>要立即补充详细信息吗？</p>
    <button v-if="!filling" type="button" class="primary" :disabled="disabled" @click="showVehicle">填写车辆与乘车信息</button>
    <form ref="form" :class="{ 'sr-only': !filling }" novalidate @submit.prevent="submit">
      <RideDetailsFields
        v-if="filling"
        v-model="rideDetails"
        :occurred-on="effectiveOccurredOn"
        :disabled="disabled"
        :errors="validationErrors"
        @update:model-value="clearValidation"
        @update:fare-bad-input="val => { fareBadInput = val; clearValidation(); }"
      >
        <template #vehicle>
          <VehicleFields v-model="details" v-model:vehicle-ref="vehicleRef" :occurred-on="effectiveOccurredOn" :city-id="saved.cityId" :disabled="disabled" @update:model-value="clearValidation" />
        </template>
      </RideDetailsFields>
      <div class="form-actions">
        <p class="sr-only" role="status" aria-live="polite">{{ successAnnouncement }}</p>
        <p class="sr-only" role="alert">{{ errorAnnouncement }}</p>
        <button v-if="filling" type="submit" class="primary" :disabled="disabled">{{ disabled ? '正在保存…' : '保存附加信息' }}</button>
        <p v-if="localError" class="save-feedback is-error" aria-hidden="true">{{ localError }}</p>
        <p
          v-else-if="currentFeedback"
          class="save-feedback"
          :class="currentFeedback.ok ? 'is-ok' : 'is-error'"
          aria-hidden="true"
        >
          <span v-if="currentFeedback.ok" aria-hidden="true">✓</span>
          <span>{{ currentFeedback.message }}</span>
        </p>
      </div>
    </form>
    <button type="button" class="secondary" :disabled="disabled" @click="emit('restart')">
      {{ currentFeedback?.ok ? '继续录入下一条' : '暂不填写，继续录入' }}
    </button>
  </section>
</template>

<style scoped>
.saved-prompt, form { display: grid; gap: .75rem; min-width: 0; }
.saved-prompt { padding: 1.1rem 1.2rem; border: 1px solid #b7d3c0; border-radius: var(--radius-2); background: var(--ok-soft); }
.saved-prompt h2 { color: var(--ok-ink); }
form { gap: .5rem; }
.form-actions {
  display: flex; flex-wrap: wrap; align-items: center; gap: .4rem .65rem;
  position: sticky; bottom: 0; z-index: 1;
  padding-block: .5rem; background: var(--ok-soft); border-top: 1px solid var(--line-strong);
}
.save-feedback { display: inline-flex; align-items: center; gap: .35rem; margin: 0; padding: .5rem .8rem; border-radius: var(--radius-1); font-size: .9rem; font-weight: 600; overflow-wrap: anywhere; }
.save-feedback.is-ok { color: var(--ok-ink); background: var(--surface); border: 1px solid #96c3a8; border-left: 4px solid var(--ok-ink); box-shadow: var(--shadow-1); }
.save-feedback.is-error { color: var(--danger); background: var(--danger-soft); border: 1px solid #e6bcb8; border-left: 4px solid var(--danger); }
h2, p { margin: 0; overflow-wrap: anywhere; }
button { min-height: 44px; }
</style>
