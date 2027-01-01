import { describe, expect, test } from 'vitest';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import type { RecordSummaryInput } from '../../src/records/record-commands';
import { rideStatistics, rideYears } from '../../src/stats/ride-statistics';
import { buildStatistics } from '../../../../packages/application/completion.mjs';
import { fact, fixtureNetwork, ON_DATE } from '../integration/fixtures';

const network = fixtureNetwork();
const ride = (patch: Partial<RecordSummaryInput> = {}): RecordSummaryInput => ({ ...fact(), ...patch });

describe('乘车统计的记录和时间口径', () => {
  test('同一区间每次乘坐均累加，完乘里程仍然去重', () => {
    const records = [ride(), ride({ id: 'second' })];
    const statistics = rideStatistics(records, network);
    expect(statistics.rideCount).toBe(2);
    expect(statistics.totalLengthMetres).toBe(2000);
    expect(statistics.totalSectionCount).toBe(2);
    expect(buildStatistics(network, ['sAB', 'sAB'], [], ON_DATE).normal.completed.lengthMetres).toBe(1000);
    const workspace = { basic: [ride({ sectionIds: ['sCD'] })], advanced: records };
    expect(rideStatistics(workspace.advanced, network).totalLengthMetres).toBe(2000);
  });

  test('跨线按记录内去重线路计，环线覆盖同站起终点与重复区间，天数去重', () => {
    const result = rideStatistics([
      ride({ serviceLineIds: ['S1', 'S1'], fromStationId: 'A', toStationId: 'A' }),
      ride({ serviceLineIds: ['S1', 'S2', 'S2'], sectionIds: ['sAB', 'sAB'] }),
      ride({ occurredOn: '2024-06-01' }),
    ], network);
    expect(result).toMatchObject({ rideCount: 3, totalLengthMetres: 4000, totalSectionCount: 4,
      activeDays: 2, throughRideCount: 1, loopRideCount: 2 });
  });

  test('全部时间按年降序，指定年份按月降序，筛选应用于所有统计', () => {
    const records = [ride({ occurredOn: '2023-12-31' }), ride({ occurredOn: '2025-02-01' }),
      ride({ occurredOn: '2025-01-01' }), ride({ occurredOn: '2025-02-02' })];
    expect(rideYears(records)).toEqual(['2025', '2023']);
    expect(rideStatistics(records, network).distribution).toEqual([
      { period: '2025', rideCount: 3, totalLengthMetres: 3000, missingSectionCount: 0 },
      { period: '2023', rideCount: 1, totalLengthMetres: 1000, missingSectionCount: 0 },
    ]);
    const result = rideStatistics(records, network, '2025');
    expect(result.rideCount).toBe(3);
    expect(result.activeDays).toBe(3);
    expect(result.lines).toEqual([{ label: '一号线', count: 3 }]);
    expect(result.distribution).toEqual([
      { period: '2025-02', rideCount: 2, totalLengthMetres: 2000, missingSectionCount: 0 },
      { period: '2025-01', rideCount: 1, totalLengthMetres: 1000, missingSectionCount: 0 },
    ]);
    expect(rideStatistics(records, network, '2020').rideCount).toBe(0);
  });

  test('未知旧区间和无里程区间逐次计入缺失段数，已知里程仍累计', () => {
    const incomplete = { ...network, sections: network.sections.map(section => section.id === 'sBD'
      ? { ...section, lengthMetres: null } : section) };
    const result = rideStatistics([ride({ sectionIds: ['sAB', 'sBD', 'old', 'old'] })], incomplete);
    expect(result.totalLengthMetres).toBe(1000);
    expect(result.totalSectionCount).toBe(4);
    expect(result.missingSectionCount).toBe(3);
    expect(result.distribution[0].missingSectionCount).toBe(3);
    expect(rideStatistics([ride()], null)).toMatchObject({ rideCount: 1, totalLengthMetres: 0, missingSectionCount: 1 });
  });

  test('空记录与可选列表字段不产生虚构统计', () => {
    expect(rideYears([])).toEqual([]);
    expect(rideStatistics([], network)).toEqual({ rideCount: 0, totalLengthMetres: 0,
      totalSectionCount: 0, activeDays: 0, throughRideCount: 0, loopRideCount: 0, missingSectionCount: 0,
      distribution: [], lines: [], stations: [], vehicles: [], fares: [] });
    expect(rideStatistics([ride({ sectionIds: undefined, serviceLineIds: undefined })], network))
      .toMatchObject({ totalSectionCount: 0, throughRideCount: 0, lines: [] });
  });
});

describe('高频线路和车站', () => {
  test('一条记录内线路去重，优先运营线路，缺少运营归属时使用物理线路', () => {
    const result = rideStatistics([ride({ serviceLineIds: ['S1', 'S1'] }),
      ride({ serviceLineIds: [], physicalLineId: 'L1', sectionIds: ['sAB', 'sBD'] })], network);
    expect(result.lines).toEqual([{ label: '一号线', count: 1 }, { label: '一号线', count: 1 }]);
    expect(rideStatistics([ride({ fromStationId: 'A', toStationId: 'A' })], network).stations)
      .toEqual([{ label: '站A', count: 2 }]);
  });

  test('车站排行按筛选范围内各站最晚乘降日期显示站名，跨年更名仍合并计数', () => {
    const renamedNetwork: TransitNetwork = { ...network,
      stations: network.stations.map(station => station.id === 'A' ? { ...station, name: '当前甲站' } : station),
      names: [
        { stationId: 'B', name: '历史乙站', from: '2000-01-01', until: '2025-01-01' },
        { stationId: 'A', name: '历史甲站', from: '2000-01-01', until: '2025-01-01' },
        { stationId: 'A', name: '过渡甲站', from: '2025-01-01', until: '2026-01-01' },
        { stationId: 'A', name: '当前甲站', from: '2026-01-01', until: null }],
    };
    const records = [
      ride({ occurredOn: '2025-01-01', toStationId: 'A' }),
      ride({ occurredOn: '2023-12-31' }),
      ride({ occurredOn: '2024-12-31', toStationId: 'A' }),
    ];
    const historical = [{ label: '历史甲站', count: 1 }, { label: '历史乙站', count: 1 }];
    expect(rideStatistics(records, renamedNetwork, '2023').stations)
      .toEqual(historical);
    expect(rideStatistics([records[1]], renamedNetwork).stations)
      .toEqual(historical);
    expect(rideStatistics(records, renamedNetwork).stations)
      .toEqual([{ label: '过渡甲站', count: 5 }, { label: '历史乙站', count: 1 }]);
  });

  test('线路与车站仅保留 Top 10，按次数排序且站名消歧无内部码', () => {
    const stationIds = Array.from({ length: 12 }, (_, index) => `STN-${index}`);
    const stations = stationIds.map((id, index) => ({ ...network.stations[0], id, code: id,
      name: index < 2 ? '同名站' : `车站${index}`, cityId: index === 1 ? 'c2' : 'c1' }));
    const services = stationIds.map((_, index) => ({ ...network.services[0], id: `SERVICE-${index}`, name: `线路${index}` }));
    const testNetwork: TransitNetwork = { ...network, stations, services,
      cities: [...network.cities, { id: 'c2', name: '邻市' }] };
    const records = stationIds.flatMap((id, index) => Array.from({ length: 12 - index }, () => ride({
      fromStationId: id, toStationId: id, serviceLineIds: [`SERVICE-${index}`, `SERVICE-${index}`],
    })));
    const result = rideStatistics(records, testNetwork);
    expect(result.lines).toHaveLength(10);
    expect(result.lines[0]).toEqual({ label: '线路0', count: 12 });
    expect(result.lines[9]).toEqual({ label: '线路9', count: 3 });
    expect(result.stations).toHaveLength(10);
    expect(result.stations[0]).toMatchObject({ count: 24 });
    expect(result.stations[0].label).toContain('示例市');
    expect(result.stations[1].label).toContain('邻市');
    expect(new Set(result.stations.map(row => row.label)).size).toBe(10);
    expect(JSON.stringify(result)).not.toMatch(/STN-|SERVICE-/);
  });

  test('同城同线的同名站仍有可读区分，未知身份不泄漏', () => {
    const ambiguous = { ...network, stations: network.stations.map(station => ({ ...station, name: '同名站' })) };
    const result = rideStatistics([ride(), ride({ fromStationId: 'STN-old', toStationId: 'STN-old' })], ambiguous);
    expect(new Set(result.stations.map(row => row.label)).size).toBe(3);
    expect(result.stations.some(row => row.label === '站名待补全（站点 1）')).toBe(true);
    expect(JSON.stringify(result.stations)).not.toContain('STN-');
    const unknown = rideStatistics([ride({ fromStationId: 'STN-old1', toStationId: 'STN-old2' })], network);
    expect(unknown.stations).toEqual([
      { label: '站名待补全（站点 1）', count: 1 }, { label: '站名待补全（站点 2）', count: 1 },
    ]);
  });
});

describe('可选附加信息', () => {
  test('按币种精确累计金额与笔数，包含零金额，过滤非法金额', () => {
    const fare = (amount: string, currency: 'CNY' | 'HKD' | 'MOP') => ride({ rideDetails: { fare: { amount, currency } } });
    const result = rideStatistics([fare('0.10', 'CNY'), fare('0.20', 'CNY'), fare('0', 'CNY'),
      fare('12.3', 'HKD'), fare('8', 'MOP'), fare('-1', 'CNY'), fare('NaN', 'HKD'),
      fare('1.234', 'MOP')], network);
    expect(result.fares).toEqual([
      { currency: 'CNY', amount: '0.30', count: 3 },
      { currency: 'HKD', amount: '12.30', count: 1 },
      { currency: 'MOP', amount: '8.00', count: 1 },
    ]);
  });

  test('车辆名称依次取车型、编组、车号和旧文本，纯库引用或 UUID 不显示', () => {
    const uuid = '0ca9b3b2-c7ab-4ccd-8fbc-c627a5d13730';
    const result = rideStatistics([
      ride({ vehicleDetails: { model: '车型甲', formation: '编组一', number: '100' } }),
      ride({ vehicleDetails: { model: '车型甲', formation: '', number: '' } }),
      ride({ vehicleDetails: { model: '', formation: '编组一', number: '100' } }),
      ride({ vehicleDetails: { model: '', formation: '', number: '100' } }),
      ride({ vehicle: '历史车型' }), ride({ vehicle: uuid }),
      ride({ vehicleRef: { matchStatus: 'matched', modelId: uuid, trainId: null, carId: null } }),
    ], network);
    expect(result.vehicles[0]).toEqual({ label: '车型甲', count: 2 });
    expect(result.vehicles).toHaveLength(4);
    expect(result.vehicles.map(row => row.label)).toEqual(expect.arrayContaining(['编组一', '100', '历史车型']));
    expect(JSON.stringify(result)).not.toContain(uuid);
  });

  test('车辆排行为 Top 10，年份过滤同时过滤票价和车辆', () => {
    const records = Array.from({ length: 12 }, (_, index) => ride({ vehicle: `车型${index}`,
      occurredOn: index === 0 ? '2023-01-01' : '2024-01-01',
      rideDetails: { fare: { currency: 'CNY', amount: '2' } } }));
    expect(rideStatistics(records, network).vehicles).toHaveLength(10);
    expect(rideStatistics(records, network, '2023')).toMatchObject({
      vehicles: [{ label: '车型0', count: 1 }], fares: [{ currency: 'CNY', amount: '2.00', count: 1 }],
    });
  });

  test('无填写内容时提供空附加汇总以便界面隐藏', () => {
    const result = rideStatistics([ride({ vehicleDetails: { model: ' ', formation: '', number: '' } })], network);
    expect(result.fares).toEqual([]);
    expect(result.vehicles).toEqual([]);
  });
});
