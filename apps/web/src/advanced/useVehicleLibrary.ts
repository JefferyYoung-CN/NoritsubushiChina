import { computed, readonly, ref, shallowRef, toValue, type MaybeRefOrGetter } from 'vue';
import { vehicleAssets } from '../../.generated/input-asset';
import { decodeVehicleLibrary, type VehicleLibrary } from '../../../../packages/application/vehicle-library.mjs';

export type { VehicleChoice, VehicleLibrary } from '../../../../packages/application/vehicle-library.mjs';

type State = 'idle' | 'loading' | 'ready' | 'error';
function createEntry() {
  return { library: shallowRef<VehicleLibrary | null>(null), state: ref<State>('idle'),
    pending: undefined as Promise<void> | undefined };
}
// Public datasets share requests within each city. No trip or account information is cached.
const entries = new Map<string, ReturnType<typeof createEntry>>();

async function fetchLibrary(entry: ReturnType<typeof createEntry>, asset: { readonly url: string; readonly sha256: string }): Promise<void> {
  entry.state.value = 'loading';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(import.meta.env.BASE_URL + asset.url, { signal: controller.signal });
    if (!response.ok) throw new Error('Vehicle library unavailable');
    entry.library.value = await decodeVehicleLibrary(await response.text(), asset.sha256);
    entry.state.value = 'ready';
  } catch {
    entry.state.value = 'error';
  } finally {
    clearTimeout(timeout);
  }
}

export function useVehicleLibrary(cityId: MaybeRefOrGetter<string | null | undefined>) {
  const asset = computed(() => { const id = toValue(cityId); return id && Object.hasOwn(vehicleAssets, id) ? vehicleAssets[id] : undefined; });
  const entry = computed(() => {
    const id = toValue(cityId);
    if (!id || !asset.value) return null;
    if (!entries.has(id)) entries.set(id, createEntry());
    return entries.get(id)!;
  });
  async function load(): Promise<void> {
    const current = entry.value, source = asset.value;
    if (!current || !source || current.library.value) return;
    current.pending ??= fetchLibrary(current, source).finally(() => { current.pending = undefined; });
    await current.pending;
  }
  return { available: computed(() => Boolean(asset.value)),
    library: readonly(computed(() => entry.value?.library.value ?? null)),
    state: readonly(computed(() => entry.value?.state.value ?? 'idle')), load };
}
