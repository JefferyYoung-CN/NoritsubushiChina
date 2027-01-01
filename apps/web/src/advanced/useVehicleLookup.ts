import { computed, onBeforeUnmount, ref, shallowRef, watch, unref, type Ref } from 'vue';
import type { VehicleDetails, VehicleRef } from '../../../../packages/application/records.mjs';
import { getVehicleVersion } from '../transit-pilot';
import { useVehicleLibrary, type VehicleChoice } from './useVehicleLibrary';
import { resolveVehicle, searchVehicles } from './vehicle-pilot-client';

type State = 'idle' | 'loading' | 'ready' | 'error';
interface Input {
  cityId: () => string | null | undefined;
  date: () => string;
  reference: () => VehicleRef | undefined;
  field?: Ref<keyof VehicleDetails | null>;
  query?: Ref<string>;
}

export function useVehicleLookup(input: Input) {
  const local = useVehicleLibrary(input.cityId);
  const pilot = import.meta.env.VITE_TRANSIT_PILOT === '1';
  const remoteChoices = shallowRef<readonly VehicleChoice[]>([]);
  const remoteSelected = shallowRef<VehicleChoice | null>(null);
  const searchState = ref<State>('idle');
  const resolveState = ref<State>('idle');
  const truncated = ref(false);
  let searchGeneration = 0, resolveGeneration = 0;
  let searchController: AbortController | undefined, resolveController: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const version = computed(() => getVehicleVersion(input.cityId()));
  const available = computed(() => pilot ? version.value !== null : unref(local.available));
  const referenceKey = () => JSON.stringify(input.reference() ?? null);

  async function search() {
    if (!pilot) { await local.load(); return; }
    clearTimeout(timer);
    searchController?.abort();
    const generation = ++searchGeneration;
    remoteChoices.value = [];
    truncated.value = false;
    const currentVersion = version.value, field = input.field?.value, date = input.date();
    if (!currentVersion || !field || !date) { searchState.value = 'idle'; return; }
    searchState.value = 'loading';
    const controller = searchController = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const reference = input.reference();
      const result = await searchVehicles({ version: currentVersion, date, field, query: input.query?.value ?? '',
        ...(reference ? { selected: reference } : {}) }, controller.signal);
      if (generation !== searchGeneration) return;
      remoteChoices.value = result.items;
      truncated.value = result.truncated;
      searchState.value = 'ready';
    } catch {
      if (generation === searchGeneration) searchState.value = 'error';
    } finally { clearTimeout(timeout); }
  }

  async function resolve() {
    if (!pilot) { await local.load(); return; }
    resolveController?.abort();
    const generation = ++resolveGeneration;
    remoteSelected.value = null;
    const currentVersion = version.value, date = input.date(), reference = input.reference();
    if (!currentVersion || !date || reference?.matchStatus !== 'matched') { resolveState.value = 'idle'; return; }
    resolveState.value = 'loading';
    const controller = resolveController = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const result = await resolveVehicle({ version: currentVersion, date, ref: reference }, controller.signal);
      if (generation !== resolveGeneration) return;
      remoteSelected.value = result;
      resolveState.value = 'ready';
    } catch {
      if (generation === resolveGeneration) resolveState.value = 'error';
    } finally { clearTimeout(timeout); }
  }

  if (pilot) {
    watch([version, input.cityId, input.date, referenceKey], () => { void resolve(); }, { immediate: true, flush: 'sync' });
    if (input.field && input.query) watch([version, input.cityId, input.field, input.query, input.date, referenceKey], () => {
      clearTimeout(timer);
      searchController?.abort();
      ++searchGeneration;
      remoteChoices.value = [];
      truncated.value = false;
      if (!version.value || !input.field?.value || !input.date()) { searchState.value = 'idle'; return; }
      searchState.value = 'loading';
      timer = setTimeout(() => { void search(); }, 250);
    }, { flush: 'sync' });
  }
  if (!pilot) watch(input.cityId, () => {
    if (input.field?.value && available.value) void local.load();
  });
  onBeforeUnmount(() => {
    clearTimeout(timer);
    ++searchGeneration;
    ++resolveGeneration;
    searchController?.abort();
    resolveController?.abort();
  });

  return {
    available, pilot, truncated,
    state: pilot ? searchState : local.state,
    associationState: pilot ? resolveState : local.state,
    selected: computed(() => pilot ? remoteSelected.value
      : input.reference() && input.date() ? local.library.value?.resolve(input.date(), input.reference()!) ?? null : null),
    choices: computed(() => pilot ? remoteChoices.value : input.field?.value && input.date()
      ? local.library.value?.suggest(input.date(), input.field.value, input.query?.value ?? '', input.reference()) ?? [] : []),
    load: pilot ? search : local.load,
    resolve,
  };
}
