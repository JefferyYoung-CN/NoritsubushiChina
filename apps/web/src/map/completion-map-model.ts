import type { CompletionResult } from '../../../../packages/application/completion.mjs';
import { sectionStatus } from '../../../../packages/application/date-view.mjs';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import { active } from '../../../../packages/application/validation.mjs';
import { stationNameAt } from './scene';
import { buildStationLabels } from './station-label';
import { validLineColor } from './styles';
import type { MapSectionInput, MapStationInput } from './types';

type OperatorCategory = NonNullable<TransitNetwork['operators'][number]['category']>;
const modes = [
  Object.freeze({ id: 'urban', name: '城轨' }), Object.freeze({ id: 'intercity', name: '城际' }),
  Object.freeze({ id: 'national', name: '国铁' }), Object.freeze({ id: 'unclassified', name: '其他' }),
];

export type CompletionMapLayer = 'overall' | 'advanced' | 'basic';
export type CompletionMapScope = {
  readonly layer: CompletionMapLayer; readonly cityId: 'all' | string;
  readonly mode: 'all' | OperatorCategory; readonly includeRetired: boolean;
};
export type MapCompletionSummary = {
  readonly ready: boolean; readonly totalSections: number; readonly completedSections: number;
  readonly totalLengthMetres: number; readonly completedLengthMetres: number; readonly mileagePercent: number | null;
  readonly totalStations: number; readonly visitedStations: number; readonly stationCompletionApplicable: boolean;
  readonly retiredSectionCount: number; readonly temporarySectionCount: number; readonly trackSectionCount: number;
};
export interface CompletionMapInput {
  readonly network: TransitNetwork; readonly onDate: string; readonly derived: CompletionResult | null;
  readonly completionReady: boolean; readonly scope: CompletionMapScope;
  readonly sectionGeometry?: ReadonlyMap<string, readonly (readonly [number, number])[]> | null;
  readonly cityNames?: ReadonlyMap<string, string>;
}

function geometry(value: readonly (readonly [number, number])[] | undefined) {
  if (!value || value.length < 2 || !value.every(point => point.length === 2
    && Number.isFinite(point[0]) && Math.abs(point[0]) <= 180
    && Number.isFinite(point[1]) && Math.abs(point[1]) <= 90)) return null;
  return Object.freeze(value.map(point => Object.freeze([point[0], point[1]] as const)));
}

function indexSectionModes(network: TransitNetwork, onDate: string) {
  const byOperator = new Map(network.operators.map(row => [row.id, row.category]));
  const byService = new Map(network.services.map(row => [row.id, byOperator.get(row.operatorId)]));
  const bySection = new Map<string, { current: Set<OperatorCategory>; history: Set<OperatorCategory> }>();
  for (const member of network.memberships) {
    const mode = byService.get(member.serviceId);
    if (!mode || member.from > onDate) continue;
    const entry = bySection.get(member.sectionId) ?? {
      current: new Set<OperatorCategory>(), history: new Set<OperatorCategory>(),
    };
    entry.history.add(mode);
    if (active(member, onDate)) entry.current.add(mode);
    bySection.set(member.sectionId, entry);
  }
  return bySection;
}

export function buildCompletionMapData(input: CompletionMapInput) {
  const { network, onDate, scope } = input;
  const ready = input.completionReady && input.derived !== null;
  const derived = ready ? input.derived : null;
  const completed = new Set(derived?.[scope.layer]?.map(row => row.sectionId) ?? []);
  const stationCompletionApplicable = scope.layer !== 'basic';
  const visited = new Set(stationCompletionApplicable
    ? derived?.stations?.map(row => row.stationId) ?? [] : []);
  const stationById = new Map(network.stations.map(row => [row.id, row]));
  const lineById = new Map(network.lines.map(row => [row.id, row]));
  const cityName = (id: string) => input.cityNames?.get(id)
    ?? network.cities.find(row => row.id === id)?.name ?? id;
  const eligible = [...new Map(network.sections.map(row => [row.id, row])).values()]
    .map(section => ({ section, status: sectionStatus(section, network, onDate).status }))
    .filter(({ section, status }) => section.from <= onDate
      // 已声明永久关闭的区间允许越过 until；普通历史替换段不能因此成为废线。
      && (section.until === null || onDate < section.until || status === 'retired')
      && (scope.includeRetired || status !== 'retired'));
  const citiesOf = (section: TransitNetwork['sections'][number]) =>
    [stationById.get(section.fromStationId)?.cityId, stationById.get(section.toStationId)?.cityId]
      .filter((id): id is string => id !== undefined);
  const cityOptions = Object.freeze([...new Set(eligible.flatMap(({ section }) => citiesOf(section)))].sort()
    .map(id => Object.freeze({ id, name: cityName(id) })));
  const inCity = eligible.filter(({ section }) => scope.cityId === 'all' || citiesOf(section).includes(scope.cityId));
  const bySection = indexSectionModes(network, onDate);
  const cityModes = new Set<OperatorCategory>();
  const visible: typeof inCity = [];
  for (const row of inCity) {
    const entry = bySection.get(row.section.id);
    // 废线或当日没有运营归属时，沿用截至地图日期的历史制式。
    const categories = row.status !== 'retired' && entry?.current.size ? entry.current : entry?.history;
    categories?.forEach(mode => cityModes.add(mode));
    if (scope.mode === 'all' || categories?.has(scope.mode)) visible.push(row);
  }
  const modeOptions = Object.freeze(modes.filter(mode => cityModes.has(mode.id)));
  const stationIds = new Set(visible.flatMap(({ section }) => [section.fromStationId, section.toStationId]));
  const visibleStations = network.stations.filter(row => stationIds.has(row.id));
  const names = new Map(visibleStations.map(row => [row.id, stationNameAt(network, row.id, onDate) ?? row.name]));
  // 同名站最终回退使用展示序号，避免将内部站码带入公开详情或地图标签。
  const labels = buildStationLabels({ ...network, stations: visibleStations.map((row, index) => ({
    ...row, code: `同名站 ${index + 1}`,
  })), cities: network.cities.map(row => ({ ...row, name: cityName(row.id) })) }, names);
  const sections: MapSectionInput[] = [];
  for (const { section, status } of visible) {
    const line = lineById.get(section.lineId);
    const lineColor = validLineColor(line?.color);
    const completion = ready ? completed.has(section.id) ? 'completed' : 'uncompleted' : 'neutral';
    sections.push(Object.freeze({ id: section.id, lineId: section.lineId,
      fromStationId: section.fromStationId, toStationId: section.toStationId, lineColor, status, completion,
      coordinates: geometry(input.sectionGeometry?.get(section.id)) }));
  }
  const stations: MapStationInput[] = visibleStations.map(row => Object.freeze({
    id: row.id, name: labels.get(row.id) ?? names.get(row.id), latitude: row.latitude, longitude: row.longitude,
    completion: ready && stationCompletionApplicable ? visited.has(row.id) ? 'visited' : 'unvisited' : 'neutral',
  }));
  const totalLengthMetres = visible.reduce((sum, { section }) => sum + (section.lengthMetres ?? 0), 0);
  const completedRows = visible.filter(({ section }) => completed.has(section.id));
  const completedLengthMetres = completedRows.reduce((sum, { section }) => sum + (section.lengthMetres ?? 0), 0);
  const summary: MapCompletionSummary = Object.freeze({ ready, totalSections: sections.length,
    completedSections: completedRows.length, totalLengthMetres, completedLengthMetres,
    mileagePercent: totalLengthMetres > 0 ? Math.round(completedLengthMetres / totalLengthMetres * 1000) / 10 : null,
    totalStations: stations.length, visitedStations: stations.filter(row => row.completion === 'visited').length,
    stationCompletionApplicable, retiredSectionCount: sections.filter(row => row.status === 'retired').length,
    temporarySectionCount: sections.filter(row => row.status === 'temporary').length,
    trackSectionCount: sections.filter(row => row.coordinates !== null).length,
  });
  return Object.freeze({ stations: Object.freeze(stations), sections: Object.freeze(sections),
    summary, cityOptions, modeOptions });
}
