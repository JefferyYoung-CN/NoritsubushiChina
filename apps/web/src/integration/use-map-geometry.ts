import { computed, onUnmounted, ref, shallowRef, watch } from 'vue';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import type { LoadedNetwork, NetworkSource, SectionGeometryLayer } from '../network-loader';
import { isTransitPilot } from '../transit-pilot';

export function useMapGeometry(options: {
  view: () => string;
  network: () => TransitNetwork | null;
  loaded: () => LoadedNetwork | undefined;
  loader: () => NetworkSource | undefined;
}) {
  const phase = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const error = ref('');
  const layer = shallowRef<SectionGeometryLayer | null>(null);
  let request = 0;
  let controller: AbortController | undefined;
  async function load() {
    if (!isTransitPilot || options.view() !== 'map') return;
    const network = options.network(), loader = options.loader();
    if (!network || !loader) return;
    const generation = ++request;
    controller?.abort();
    controller = new AbortController();
    phase.value = 'loading';
    error.value = '';
    layer.value = null;
    try {
      const result = await loader.loadSectionGeometry(network.snapshotId, controller.signal);
      if (generation !== request) return;
      layer.value = result;
      phase.value = 'ready';
    } catch {
      if (generation !== request) return;
      phase.value = 'error';
      error.value = '线路真实走向暂时无法读取，当前地图使用站点连线；乘车记录与统计不受影响。';
    }
  }
  watch(() => [options.view(), options.network()?.snapshotId], () => {
    ++request;
    controller?.abort();
    layer.value = null;
    phase.value = 'idle';
    error.value = '';
    void load();
  });
  onUnmounted(() => { ++request; controller?.abort(); });
  return { phase, error, load, sections: computed(() => isTransitPilot ? layer.value?.sections ?? null
    : options.network() ? options.loaded()?.sectionGeometries?.get(options.network()!.snapshotId)?.sections ?? null : null) };
}
