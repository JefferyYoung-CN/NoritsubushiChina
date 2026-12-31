/**
 * 接续点（不办理客运的贯通站）可以作为中途到达站，
 * 但这样到达后不能终到保存，必须继续接续或回退。
 *
 * 合成网络：T1 A—B—C、T2 C—D—E，C 不办理客运；T1 与 T2 在 C 直通。
 */
import { choose } from '../search-select';
import { describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { effectScope } from 'vue';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import AdvancedPanel from '../../src/advanced/AdvancedPanel.vue';
import { appendLeg, legFromResolution, startChain } from '../../src/advanced/chain';
import { resolveServicePaths } from '../../src/advanced/chain';
import { canContinueAt, continuationServices } from '../../src/advanced/continuation';
import { useChainEditor } from '../../src/advanced/useChainEditor';
import { serviceCandidates } from '../../src/integration/trip';

const ON = '2026-06-10';
const period = { from: '2020-01-01', until: null };
const throughPairs: readonly (readonly [string, string])[] = [['T1', 'T2']];

function stationId(network: TransitNetwork, name: string): string {
  const station = network.stations.find(row => row.name === name);
  if (!station) throw new Error(`Missing station: ${name}`);
  return station.id;
}

/** 合成网络：A—B—C 属 T1，C—D—E 属 T2，C 不办理客运。 */
function network(): TransitNetwork {
  const station = (name: string) => ({ id: name, code: name, name, cityId: 'c1', latitude: 0, longitude: 0 });
  const row = (id: string, name: string, operatorId = 'op1') => ({ id, name, operatorId, ...period });
  const section = (id: string, lineId: string, fromStationId: string, toStationId: string) => ({
    id, lineId, fromStationId, toStationId, lengthMetres: 1000, lengthSource: 'official', ...period,
  });
  const sections = [
    section('sAB', 'L1', 'A', 'B'),
    section('sBC', 'L1', 'B', 'C'),
    section('sCD', 'L2', 'C', 'D'),
    section('sDE', 'L2', 'D', 'E'),
  ];
  const membership = (serviceId: string, sectionId: string, sequence: number) => ({ serviceId, sectionId, sequence, ...period });
  const memberships = [
    membership('T1', 'sAB', 0), membership('T1', 'sBC', 1),
    membership('T2', 'sCD', 0), membership('T2', 'sDE', 1),
  ];
  return {
    snapshotId: 'snap-passenger', snapshotAsOf: '2024-01-01', knowledgeThrough: '2030-12-31',
    sourceKind: 'development', attribution: {}, releaseReady: false, sourceUse: {},
    stations: ['A', 'B', 'C', 'D', 'E'].map(station),
    lines: [row('L1', '一号线'), row('L2', '二号线')],
    services: [row('T1', '一号线'), row('T2', '二号线')],
    sections, memberships,
    names: ['A', 'B', 'C', 'D', 'E'].map(id => ({ stationId: id, name: id, ...period })),
    passengerPeriods: ['A', 'B', 'D', 'E'].map(id => ({ stationId: id, kind: 'passenger', ...period }))
      .concat([{ stationId: 'C', kind: 'non_passenger', ...period }]),
    mappings: [], policies: { noMileageSections: [], closures: [], suspensions: [] },
    cities: [{ id: 'c1', name: '示例市' }],
    operators: [{ id: 'op1', name: '运营一' }],
    events: [],
  } as unknown as TransitNetwork;
}

function service(net: TransitNetwork, id: string) {
  const candidate = serviceCandidates(net, ON).find(row => row.serviceLineId === id);
  if (!candidate) throw new Error(`Missing service: ${id}`);
  return candidate;
}

function panel(net: TransitNetwork) {
  return mount(AdvancedPanel, {
    props: { network: net, onDate: ON, services: serviceCandidates(net, ON), throughServicePairs: throughPairs, pending: [] },
  });
}

describe('不办理客运的贯通站作为中途到达站', () => {
  test('默认不能从该站起乘，接续时允许继续读取径路', () => {
    const net = network();
    expect(() => resolveServicePaths(net, { onDate: ON, fromStationId: 'C', serviceLineId: 'T2' }))
      .toThrow('该站在该日期不办理客运，不能作为起点');
    const paths = resolveServicePaths(net, { onDate: ON, fromStationId: 'C', serviceLineId: 'T2', allowNonPassengerOrigin: true });
    expect(paths.reachable.map(row => row.stationId)).toEqual(['D', 'E']);
  });

  test('只能在直通衔接站继续，其他不办客站仍不可继续', () => {
    const net = network();
    expect(canContinueAt(net, { serviceLineId: 'T1', stationId: 'C', onDate: ON, throughServicePairs: throughPairs })).toBe(true);
    expect(canContinueAt(net, { serviceLineId: 'T1', stationId: 'B', onDate: ON, throughServicePairs: throughPairs })).toBe(false);
  });

  test('到达不办客站时提示不可终到，继续接续后可保存两段', async () => {
    const net = network();
    const wrapper = panel(net);
    const events = {
      start: vi.fn(), continue: vi.fn(), rollback: vi.fn(), save: vi.fn(), delete: vi.fn(),
      recalculate: vi.fn(), cancel: vi.fn(),
    };
    const scope = effectScope();
    try {
      await choose(wrapper, 'adv-origin', stationId(net, 'A'));
      await choose(wrapper, 'adv-service', 'T1');
      await choose(wrapper, 'adv-target', stationId(net, 'C'));
      expect(wrapper.get('.step').text()).toBe('当前步骤：当前到达站不办理客运，需要继续接续或回退');
      expect(wrapper.get('.leg-line').text()).toContain('一号线');
      expect(wrapper.get('.trail-details').text()).not.toContain('径路只读');
      expect(wrapper.get('.warn').text()).toBe('已选择非办客车站，请选择接续线路或返回重选。');
      expect(wrapper.get('#adv-continuation').attributes('placeholder')).toBe('请输入线路名');
      expect(wrapper.get('[aria-labelledby=adv-continue-title] .note').text()).toBe('可选择接续直通线路');
      expect(wrapper.get('[aria-labelledby=adv-save] button').attributes('disabled')).toBeDefined();

      const editor = scope.run(() => useChainEditor(
        { network: net, onDate: ON, services: serviceCandidates(net, ON), throughServicePairs: throughPairs },
        events,
      ))!;
      editor.originId.value = stationId(net, 'A');
      editor.chooseOrigin();
      editor.chooseService(service(net, 'T1'));
      editor.pickTarget(stationId(net, 'C'));
      expect(editor.canSave.value).toBe(false);
      editor.save({ note: '' });
      expect(editor.error.value).toBe('已选择非办客车站，请选择接续线路或返回重选。');
      expect(events.save).not.toHaveBeenCalled();

      expect(editor.choices.value?.services.map(row => row.service.serviceLineId)).toEqual(['T2']);
      editor.chooseContinuation(service(net, 'T2'));
      editor.pickTarget(stationId(net, 'E'));
      expect(editor.canSave.value).toBe(true);
      editor.save({ note: '' });
      expect(events.save).toHaveBeenCalledTimes(1);
      const saved = events.save.mock.calls[0]?.[0] as { serviceLineIds: readonly string[]; sectionIds: readonly string[] };
      expect(saved.serviceLineIds).toEqual(['T1', 'T2']);
      expect(saved.sectionIds).toEqual(['sAB', 'sBC', 'sCD', 'sDE']);
    } finally {
      scope.stop();
      wrapper.unmount();
    }
  });

  test('从贯通站继续时只列出已维护的接续线路', () => {
    const net = network();
    const first = resolveServicePaths(net, { onDate: ON, fromStationId: 'A', serviceLineId: 'T1' });
    const chain = appendLeg(startChain(net, { onDate: ON, fromStationId: 'A' }), legFromResolution(first, 'C'));
    expect(continuationServices(net, chain, { throughServicePairs: throughPairs }).services.map(row => row.service.serviceLineId))
      .toEqual(['T2']);
  });
});
