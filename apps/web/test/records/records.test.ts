import { describe, expect, test } from 'vitest';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import { buildStationLabels, searchNetwork } from '../../src/records/labels';
import { draftProblems, resolveRecordCityId, summarizeRecords } from '../../src/records/record-commands';

function network(): TransitNetwork {
  return {
    cities: [{ id: 'c1', name: '示例城' }, { id: 'c2', name: '示例市' }],
    operators: [{ id: 'o1', cityId: 'c1', name: '示例地铁' }, { id: 'o2', cityId: 'c2', name: '示例市地铁' }],
    stations: [
      { id: 's1', code: '101', name: '同名站', cityId: 'c1', latitude: 23, longitude: 113 },
      { id: 's2', code: '201', name: '同名站', cityId: 'c2', latitude: null, longitude: null },
      { id: 's3', code: '102', name: '示例站', cityId: 'c1', latitude: 23, longitude: 113 },
    ],
    names: [],
    lines: [{ id: 'l1', name: '1号线' }, { id: 'l2', name: '2号线' }],
    sections: [
      { id: 'sec1', lineId: 'l1', fromStationId: 's1', toStationId: 's3' },
      { id: 'sec2', lineId: 'l2', fromStationId: 's2', toStationId: 's3' },
    ],
    services: [{ id: 'sv1', name: '1号线服务', operatorId: 'o1' }, { id: 'sv2', name: '2号线服务', operatorId: 'o2' }],
    memberships: [
      { serviceId: 'sv1', sectionId: 'sec1', sequence: 0 },
      { serviceId: 'sv2', sectionId: 'sec2', sequence: 0 },
    ],
    // 解码器保证每个车站都带办客历史，消歧只在当日办客的车站集合内进行。
    passengerPeriods: [
      { stationId: 's1', kind: 'passenger', from: '2000-01-01', until: null },
      { stationId: 's2', kind: 'passenger', from: '2000-01-01', until: null },
      { stationId: 's3', kind: 'passenger', from: '2000-01-01', until: null },
    ],
  } as unknown as TransitNetwork;
}

describe('站名消歧与搜索', () => {
  test('同名站按城市附加限定词，唯一站名不附加', () => {
    const labels = buildStationLabels(network());
    expect(labels.get('s1')?.label).toContain('同名站');
    expect(labels.get('s1')?.label).toContain('示例城');
    expect(labels.get('s2')?.label).toContain('示例市');
    expect(labels.get('s1')?.label).not.toBe(labels.get('s2')?.label);
    expect(labels.get('s3')?.label).toBe('示例站');
  });

  test('搜索命中站名、编号与线路，且结果稳定', () => {
    const hits = searchNetwork(network(), '同名');
    expect(hits.filter((hit) => hit.kind === 'station')).toHaveLength(2);
    expect(hits.some((hit) => hit.kind === 'section')).toBe(true);
    expect(searchNetwork(network(), '101')[0]?.id).toBe('s1');
    const byLine = searchNetwork(network(), '2号线');
    expect(byLine[0]?.kind).toBe('section');
    expect(searchNetwork(network(), '   ')).toEqual([]);
  });
});

describe('记录草稿与列表摘要', () => {
  const base = {
    layer: 'basic' as const,
    onDate: '2026-05-01',
    fromStationId: 's1',
    toStationId: 's3',
    serviceLineId: 'sv1',
    note: '',
    vehicle: '',
  };

  test('缺线路、同起终点与坏日期都会阻止提交', () => {
    expect(draftProblems(base)).toEqual([]);
    expect(draftProblems({ ...base, serviceLineId: null })).toHaveLength(1);
    expect(draftProblems({ ...base, toStationId: 's1' })).toHaveLength(1);
    expect(draftProblems({ ...base, onDate: '2026/05/01' })).toHaveLength(1);
  });

  test('列表摘要保留未知站 id 而不伪造名称', () => {
    const rows = summarizeRecords(
      {
        basic: [{ id: 'r1', occurredOn: '2026-05-01', fromStationId: 's1', toStationId: 'missing', note: 'n', vehicle: '' }],
        advanced: [],
      },
      network(),
    );
    expect(rows[0]?.endpoints).toContain('同名站');
    expect(rows[0]?.endpoints).toContain('missing');
  });

  test('基础与进阶摘要按乘车日期显示起终点和经由站历史名，缺历史时回退静态名', () => {
    const names = ['s1', 's2', 's3'].flatMap((stationId, index) => [
      { stationId, name: `示例旧站${index + 1}`, from: '2000-01-01', until: '2026-05-01' },
      { stationId, name: `示例新站${index + 1}`, from: '2026-05-01', until: null },
    ]);
    const historicalNetwork = { ...network(), names };
    const record = { id: 'history', fromStationId: 's1', toStationId: 's2', sectionIds: ['sec1', 'sec2'], note: '', vehicle: '' };
    for (const { occurredOn, prefix } of [
      { occurredOn: '2026-04-30', prefix: '示例旧站' },
      { occurredOn: '2026-05-01', prefix: '示例新站' },
    ]) {
      const dated = { ...record, occurredOn };
      const rows = summarizeRecords({ basic: [dated], advanced: [dated] }, historicalNetwork);
      expect(rows.map(row => row.endpoints)).toEqual([`${prefix}1 → ${prefix}2`, `${prefix}1 → ${prefix}2`]);
      expect(rows[1]?.details?.viaStations).toEqual([`${prefix}3`]);
    }

    const dated = { ...record, occurredOn: '2026-05-01' };
    const withoutActiveNames = { ...historicalNetwork, names: names.filter(row => row.until !== null) };
    const fallback = summarizeRecords({ basic: [dated], advanced: [dated] }, withoutActiveNames);
    expect(fallback.map(row => row.endpoints)).toEqual(['同名站 → 同名站', '同名站 → 同名站']);
    expect(fallback[1]?.details?.viaStations).toEqual(['示例站']);
  });
});


test('record city follows its operator before station cities, then falls back to endpoints', () => {
  const fixture = network();
  const crossCity: TransitNetwork = { ...fixture,
    operators: [
      { id: 'guangzhoumetro', cityId: '020', name: 'Guangzhou' },
      { id: 'foshan', cityId: '0757', name: 'Foshan' },
      { id: 'beijing', cityId: '010', name: 'Beijing' },
      { id: 'unknown', cityId: null, name: 'Unknown' },
    ],
    services: [
      { id: 'GFL', operatorId: 'guangzhoumetro', name: 'GFL', from: '2000-01-01', until: null, directions: [] },
      { id: 'FS2', operatorId: 'foshan', name: 'FS2', from: '2000-01-01', until: null, directions: [] },
      { id: 'BJ1', operatorId: 'beijing', name: 'BJ1', from: '2000-01-01', until: null, directions: [] },
      { id: 'unknown', operatorId: 'unknown', name: 'Unknown', from: '2000-01-01', until: null, directions: [] },
    ],
    stations: fixture.stations.map(station => ({ ...station, cityId: '0757' })),
  };
  const record = { fromStationId: 's1', toStationId: 's2' };
  expect(resolveRecordCityId(crossCity, { ...record, serviceLineIds: ['GFL'] })).toBe('020');
  expect(resolveRecordCityId(crossCity, { ...record, serviceLineIds: ['FS2'] })).toBe('0757');
  expect(resolveRecordCityId(crossCity, { ...record, serviceLineIds: ['BJ1'] })).toBe('010');
  expect(resolveRecordCityId(crossCity, { ...record, serviceLineIds: ['unknown', 'BJ1', 'GFL'] })).toBe('010');
  expect(resolveRecordCityId(crossCity, record)).toBe('0757');
  expect(resolveRecordCityId(crossCity, { fromStationId: 'missing', toStationId: 's2' })).toBe('0757');
  expect(resolveRecordCityId(crossCity, { fromStationId: 'missing', toStationId: 'missing' })).toBeNull();
});
