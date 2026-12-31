import { defineComponent, h, ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { useMapGeometry } from '../../src/integration/use-map-geometry';
import type { NetworkLoader, SectionGeometryLayer } from '../../src/network-loader';
import { fixtureNetwork } from './fixtures';

vi.mock('../../src/transit-pilot', () => ({ isTransitPilot: true }));

function harness(load: NetworkLoader['loadSectionGeometry']) {
  const view = ref('advanced');
  const network = ref(fixtureNetwork());
  let geometry!: ReturnType<typeof useMapGeometry>;
  const wrapper = mount(defineComponent({ setup() {
    geometry = useMapGeometry({ view: () => view.value, network: () => network.value,
      loaded: () => undefined, loader: () => ({ loadSectionGeometry: load }) as NetworkLoader });
    return () => h('div', geometry.phase.value);
  } }));
  return { wrapper, view, network, get geometry() { return geometry; } };
}

const layer = (): SectionGeometryLayer => ({ url: 'geometry.json', sha256: 'a'.repeat(64),
  sections: new Map([['sAB', [[0, 0], [1, 1]]]]), sectionCount: 1 });

test('opening the map loads geometry separately and exposes a retry after failure', async () => {
  const load = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(layer());
  const app = harness(load);
  expect(load).not.toHaveBeenCalled();
  app.view.value = 'map';
  await flushPromises();
  expect(app.geometry.phase.value).toBe('error');
  expect(app.geometry.error.value).toBe('数据读取异常，线形暂使用站点间直线展示。');
  expect(app.geometry.sections.value).toBeNull();
  await app.geometry.load();
  expect(app.geometry.phase.value).toBe('ready');
  expect(app.geometry.sections.value?.has('sAB')).toBe(true);
  app.wrapper.unmount();
});

test('a late response from an old snapshot cannot replace the currently selected geometry', async () => {
  let finishOld!: (value: SectionGeometryLayer) => void;
  const newer = layer();
  const load = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
    .mockResolvedValue(newer);
  const app = harness(load);
  app.view.value = 'map';
  await flushPromises();
  expect(app.geometry.phase.value).toBe('loading');
  const firstSignal = load.mock.calls[0]![1] as AbortSignal;
  app.network.value = { ...fixtureNetwork(), snapshotId: 'another-snapshot' };
  await flushPromises();
  expect(firstSignal.aborted).toBe(true);
  expect(app.geometry.sections.value).toBe(newer.sections);
  finishOld({ ...layer(), sections: new Map([['old', []]]) });
  await flushPromises();
  expect(app.geometry.sections.value).toBe(newer.sections);
  app.wrapper.unmount();
});
