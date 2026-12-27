import { readonly, ref, shallowRef } from 'vue';
import { vehicleAsset } from '../../.generated/input-asset';
import { decodeVehicleLibrary, type VehicleLibrary } from '../../../../packages/application/vehicle-library.mjs';

export type { VehicleChoice, VehicleLibrary } from '../../../../packages/application/vehicle-library.mjs';

// This read-only dataset contains no account or trip information. The form and
// record list share one in-flight request, including when many cards mount at once.
const library = shallowRef<VehicleLibrary | null>(null);
const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
let pending: Promise<void> | undefined;

async function fetchLibrary(asset: { readonly url: string; readonly sha256: string }): Promise<void> {
  state.value = 'loading';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(import.meta.env.BASE_URL + asset.url, { signal: controller.signal });
    if (!response.ok) throw new Error('Vehicle library unavailable');
    library.value = await decodeVehicleLibrary(await response.text(), asset.sha256);
    state.value = 'ready';
  } catch {
    state.value = 'error';
  } finally {
    clearTimeout(timeout);
  }
}

async function load(): Promise<void> {
  if (!vehicleAsset || library.value) return;
  pending ??= fetchLibrary(vehicleAsset).finally(() => { pending = undefined; });
  await pending;
}

export function useVehicleLibrary() {
  return { available: Boolean(vehicleAsset), library: readonly(library), state: readonly(state), load };
}
