import { describe, expect, it } from 'vitest';
import { buildStatistics, type CompletionResult } from '../../../../packages/application/completion.mjs';
import { buildCompletionMapData, type CompletionMapScope } from '../../src/map/completion-map-model';
import { buildMapScene } from '../../src/map/scene';
import { sectionVisual } from '../../src/map/styles';
import { makeNetwork, makeSection, makeStation } from './fixtures';

const onDate = '2024-04-01';
const categories = ['national', 'unclassified', 'intercity', 'urban'] as const;
const period = { from: '2000-01-01', until: null };
const network = makeNetwork({
  cities: [{ id: 'c1', name: '演示甲城' }, { id: 'c2', name: '演示乙城' }],
  operators: categories.map(category => ({ id: `op-${category}`, name: category, cityId: null, category })),
  services: categories.map(id => ({ id, name: id, operatorId: `op-${id}`, directions: [], ...period })),
  memberships: [
    { ...period, sectionId: 'a', serviceId: 'national', sequence: 1, until: onDate },
    { ...period, sectionId: 'a', serviceId: 'urban', sequence: 1, from: onDate },
    { ...period, sectionId: 'a', serviceId: 'intercity', sequence: 1 },
    { ...period, sectionId: 'b', serviceId: 'intercity', sequence: 2, until: '2024-01-01' },
    { ...period, sectionId: 'b', serviceId: 'national', sequence: 2, from: '2025-01-01' },
    { ...period, sectionId: 'old', serviceId: 'unclassified', sequence: 1, until: '2023-01-01' },
    { ...period, sectionId: 'closure', serviceId: 'national', sequence: 3, until: '2023-01-01' },
  ],
  stations: Array.from({ length: 7 }, (_, i) => makeStation(`s${i}`, `演示站${i}`, `SECRET${i}`,
    10 + i / 100, 20 + i / 100, i > 3 ? 'c2' : 'c1')),
  lines: ['l1', 'l2'].map(id => ({ id, name: `演示线${id}`, color: '#123456', isLoop: false,
    directions: [], from: '2000-01-01', until: null })),
  sections: [makeSection('a', 'l1', 's0', 's1'),
    { ...makeSection('b', 'l1', 's1', 's2'), lengthMetres: 2000 },
    { ...makeSection('old', 'l2', 's2', 's3'), until: '2023-01-01' },
    makeSection('closure', 'l2', 's3', 's4'),
    { ...makeSection('future', 'l2', 's4', 's5'), from: '2025-01-01' },
    { ...makeSection('expired', 'l1', 's5', 's6'), until: '2023-01-01' }],
  names: [{ stationId: 's0', name: '演示旧站名', from: '2000-01-01', until: '2025-01-01' }],
  policies: { noMileageSections: [], closures: [{ lineId: 'l2', closedOn: '2023-01-01' }],
    suspensions: [{ lineId: 'l1', sectionIds: ['b'], from: '2024-01-01', until: null }] },
});
const advanced = [{ sectionId: 'a', firstCompletedOn: '2024-01-01' }];
const basic = [{ sectionId: 'b', firstCompletedOn: '2024-02-01' }];
const derived: CompletionResult = { advanced, basic, overall: [...advanced, ...basic],
  stations: [{ stationId: 's0', firstCompletedOn: '2024-01-01' }], pending: [], contributions: [],
  statistics: buildStatistics(network, ['a', 'b'], ['s0'], onDate) };
const scope: CompletionMapScope = { layer: 'overall', cityId: 'all', mode: 'all', includeRetired: false };
const build = (overrides: Partial<CompletionMapScope> = {}, completionReady = true) =>
  buildCompletionMapData({ network, onDate, derived, completionReady, scope: { ...scope, ...overrides } });

describe('completion map model', () => {
  it.each([['overall', 3000, 100, 2], ['advanced', 1000, 33.3, 1], ['basic', 2000, 66.7, 1]] as const)(
    '%s uses the requested layer and physical mileage', (layer, metres, percent, count) => {
      const data = build({ layer });
      expect(data.summary).toMatchObject({ ready: true, totalLengthMetres: 3000,
        completedLengthMetres: metres, mileagePercent: percent, completedSections: count, temporarySectionCount: 1 });
      expect(data.sections.filter(row => row.completion === 'completed')).toHaveLength(count);
    });
  it('basic never contributes visited stations', () => {
    const data = build({ layer: 'basic' });
    expect(data.summary).toMatchObject({ stationCompletionApplicable: false, visitedStations: 0 });
    expect(data.stations.every(row => row.completion === 'neutral')).toBe(true);
    expect(build().summary.visitedStations).toBe(1);
  });
  it('excludes future, expired non-retired sections and isolated stations; resolves historical names', () => {
    const data = build();
    expect(data.sections.map(row => row.id)).toEqual(['a', 'b']);
    expect(data.stations.map(row => row.id)).toEqual(['s0', 's1', 's2']);
    expect(data.stations[0].name).toBe('演示旧站名');
  });
  it('retains declared closures beyond until and open-ended closures only when requested', () => {
    expect(build().summary.retiredSectionCount).toBe(0);
    const data = build({ includeRetired: true });
    expect(data.sections.map(row => row.id)).toEqual(['a', 'b', 'old', 'closure']);
    expect(data.summary).toMatchObject({ retiredSectionCount: 2, totalLengthMetres: 5000, totalStations: 5 });
    const scene = buildMapScene({ network, onDate, ...data, includeRetired: true, width: 640, height: 400 });
    expect(scene.available && scene.sections.filter(row => row.status === 'retired')).toHaveLength(2);
  });
  it('prefers current memberships and counts a shared section once in each matching mode', () => {
    const urban = build({ mode: 'urban' });
    expect(urban.modeOptions).toEqual([{ id: 'urban', name: '城轨' }, { id: 'intercity', name: '城际' }]);
    expect(urban.sections.map(row => row.id)).toEqual(['a']);
    expect(urban.summary).toMatchObject({ totalLengthMetres: 1000, completedLengthMetres: 1000, totalStations: 2 });
    const intercity = build({ mode: 'intercity' });
    expect(intercity.sections.map(row => row.id)).toEqual(['a', 'b']);
    expect(intercity.summary).toMatchObject({ totalLengthMetres: 3000, completedLengthMetres: 3000, totalStations: 3 });
  });
  it('includes historical modes of retired sections in fixed order within the endpoint city scope', () => {
    const other = build({ includeRetired: true, mode: 'unclassified' });
    expect(other.modeOptions.map(row => row.name)).toEqual(['城轨', '城际', '国铁', '其他']);
    expect(other.sections.map(row => row.id)).toEqual(['old']);
    const data = build({ includeRetired: true, cityId: 'c2', mode: 'national' });
    expect(data.cityOptions.map(row => row.id)).toEqual(['c1', 'c2']);
    expect(data.modeOptions).toEqual([{ id: 'national', name: '国铁' }]);
    expect(data.sections.map(row => row.id)).toEqual(['closure']);
    expect(data.stations.map(row => row.id)).toEqual(['s3', 's4']);
  });
  it('not ready or missing derived data keeps all completion neutral', () => {
    for (const data of [build({}, false), buildCompletionMapData({ network, onDate, scope,
      completionReady: true, derived: null })]) {
      expect(data.summary.ready).toBe(false);
      expect(data.sections.every(row => row.completion === 'neutral')).toBe(true);
      expect(data.stations.every(row => row.completion === 'neutral')).toBe(true);
    }
  });
  it('does not expose internal station codes, including duplicate-name fallback', () => {
    const duplicate = { ...network, names: [], stations: network.stations.map(row => ({ ...row, name: '演示同名站' })) };
    const data = buildCompletionMapData({ network: duplicate, onDate, scope, completionReady: true, derived });
    expect(data.stations.every(row => !('code' in row))).toBe(true);
    expect(JSON.stringify(data)).not.toContain('SECRET');
    expect(new Set(data.stations.map(row => row.name)).size).toBe(data.stations.length);
    expect(Object.isFrozen(data.stations[0])).toBe(true);
  });
  it('deduplicates physical mileage and validates tracks without using geometry length', () => {
    const data = buildCompletionMapData({ network: { ...network, sections: [...network.sections, network.sections[0]] },
      onDate, scope, completionReady: true, derived, sectionGeometry: new Map([
        ['a', [[1, 2], [30, 40]]], ['b', [[NaN, 0], [1, 2]]],
      ]) });
    expect(data.summary).toMatchObject({ totalSections: 2, totalLengthMetres: 3000, trackSectionCount: 1 });
    const empty = build({ mode: 'national' });
    expect(empty.summary.mileagePercent).toBeNull();
    expect(empty.stations).toEqual([]);
  });
  it('zoom reveals more labels and completed sections draw above uncompleted ones', () => {
    const dense = makeNetwork({ stations: Array.from({ length: 100 }, (_, i) =>
      makeStation(`p${i}`, `演示${i}`, `P${i}`, 10 + Math.floor(i / 10) / 100, 20 + (i % 10) / 100)) });
    const normal = buildMapScene({ network: dense, onDate, width: 640, height: 400 });
    const zoom = buildMapScene({ network: dense, onDate, width: 640, height: 400, labelScale: 4 });
    expect(normal.available && zoom.available && zoom.labels.length > normal.labels.length).toBe(true);
    const data = build({ layer: 'advanced' });
    const scene = buildMapScene({ network, onDate, ...data, width: 640, height: 400 });
    expect(scene.available && scene.sections.map(row => row.id)).toEqual(['b', 'a']);
    if (!scene.available) throw new Error('Expected scene');
    expect(sectionVisual(scene.sections[0], 0)).toMatchObject({ stroke: '#cbd5e1', width: 1.6, opacity: 0.78 });
    expect(sectionVisual(scene.sections[1], 0)).toMatchObject({ stroke: '#123456', width: 3.2, opacity: 1 });
  });
});
