import { sectionStatus } from '../../../../packages/application/date-view.mjs';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import { defaultMaxLabels, placeLabels, type PlacedLabel } from './label-placement';
import {
  createProjection,
  project,
  type ProjectionFrame,
  type ProjectionKind,
  type ScreenPoint,
} from './projection';
import { buildStationLabels } from './station-label';
import { validLineColor } from './styles';
import type { MapSectionInput, MapStationInput, SectionStatus } from './types';

/**
 * 把网络数据整理成可直接渲染的场景：只做投影、状态推导与标签布局，不接触 DOM。
 *
 * 无底图取舍（计划 D1）：仓库不引入 Leaflet/MapLibre 等依赖，也没有瓦片服务，因此
 * 有合法轨道折线时投影全部点，否则直连端点；图上必须区分兜底与真实线形。
 *
 * 状态判定直接复用 date-view.mjs 的 sectionStatus（closure → retired、
 * suspension → temporary、否则 operated），组件侧不再复制一份策略实现；
 * buildDateView 仍是业务日期视图的权威实现，这里用状态排除废线并区分运营/临时停运。
 */
export interface BuildSceneInput {
  readonly includeRetired?: boolean;
  readonly labelScale?: number;
  readonly sectionGeometry?: ReadonlyMap<string, readonly (readonly [number, number])[]> | null;
  readonly network: TransitNetwork;
  readonly onDate: string;
  /** 显式站点子集（例如日期视图筛选结果）；缺省用全网站点。 */
  readonly stations?: readonly MapStationInput[];
  /** 显式区间子集；缺省用全网区间并按 onDate 推导状态。 */
  readonly sections?: readonly MapSectionInput[];
  readonly highlightStationId?: string | null;
  readonly highlightSectionIds?: readonly string[];
  readonly selectedStationId?: string | null;
  readonly width: number;
  readonly height: number;
  readonly padding?: number;
  readonly projection?: ProjectionKind;
}

export interface SceneStation {
  readonly completion: 'visited' | 'unvisited' | 'neutral';
  readonly id: string;
  readonly label: string;
  readonly point: ScreenPoint;
  readonly selected: boolean;
  readonly highlighted: boolean;
}

export interface SceneSection {
  readonly lineId: string;
  readonly completion: 'completed' | 'uncompleted' | 'neutral';
  readonly points: readonly ScreenPoint[];
  readonly lineColor: string | null;
  readonly geometryState: 'osm-track' | 'fallback-straight';
  readonly id: string;
  readonly status: SectionStatus;
  readonly from: ScreenPoint;
  readonly to: ScreenPoint;
  readonly highlighted: boolean;
}

export interface ReadyMapScene {
  readonly geometrySummary: GeometrySummary;
  readonly available: true;
  readonly frame: ProjectionFrame;
  readonly stations: readonly SceneStation[];
  readonly sections: readonly SceneSection[];
  readonly labels: readonly PlacedLabel[];
  readonly hiddenLabelIds: readonly string[];
}

export interface UnavailableMapScene {
  readonly geometrySummary: GeometrySummary;
  readonly available: false;
  /** empty：没有站点；missing-coordinate：有站点缺坐标。两者都不画图，仅空范围显示说明。 */
  readonly reason: 'empty' | 'missing-coordinate';
  readonly stationCount: number;
  readonly missingStationIds: readonly string[];
  readonly message: string;
}

export type MapScene = ReadyMapScene | UnavailableMapScene;

interface GeometrySummary {
  readonly total: number;
  readonly trackCount: number;
  readonly fallbackCount: number;
}

function trackPoints(value: unknown): readonly Readonly<{ longitude: number; latitude: number }>[] | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const points = [];
  for (const point of value) {
    if (!Array.isArray(point) || point.length !== 2
      || !isUsableCoordinate(point[0], 180) || !isUsableCoordinate(point[1], 90)) return null;
    points.push(Object.freeze({ longitude: point[0], latitude: point[1] }));
  }
  return Object.freeze(points);
}

const isUsableCoordinate = (value: number | null, limit: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;

/** 按业务日期取站名：取生效期覆盖当日、且起始最晚的一条；没有则回退当前站名。 */
export function stationNameAt(network: TransitNetwork, stationId: string, onDate: string): string | null {
  let match: { from: string; name: string } | null = null;
  for (const record of network.names) {
    if (record.stationId !== stationId) continue;
    if (record.from > onDate) continue;
    if (record.until !== null && record.until <= onDate) continue;
    if (match === null || record.from > match.from) match = { from: record.from, name: record.name };
  }
  return match?.name ?? null;
}

export function deriveSectionStatus(
  section: Readonly<{ id: string; lineId: string }>,
  network: TransitNetwork,
  onDate: string,
): SectionStatus {
  return sectionStatus(section, network, onDate).status;
}

export function deriveStations(network: TransitNetwork, onDate: string): readonly MapStationInput[] {
  return network.stations.map(station => ({
    id: station.id,
    latitude: station.latitude,
    longitude: station.longitude,
    name: stationNameAt(network, station.id, onDate) ?? station.name,
  }));
}

export function deriveSections(network: TransitNetwork, onDate: string): readonly MapSectionInput[] {
  const colors = new Map(network.lines.map(line => [line.id, validLineColor(line.color)]));
  return network.sections.map(section => ({
    lineColor: colors.get(section.lineId) ?? null,
    id: section.id,
    lineId: section.lineId,
    fromStationId: section.fromStationId,
    toStationId: section.toStationId,
    status: deriveSectionStatus(section, network, onDate),
  }));
}

const unavailable = (
  reason: UnavailableMapScene['reason'],
  stationCount: number,
  missingStationIds: readonly string[],
  message: string,
): UnavailableMapScene => ({ available: false, reason, stationCount, missingStationIds, message,
  geometrySummary: Object.freeze({ total: 0, trackCount: 0, fallbackCount: 0 }) });

export function buildMapScene(input: BuildSceneInput): MapScene {
  const { network, onDate, width, height } = input;
  const padding = input.padding ?? 24;
  const stations = input.stations ?? deriveStations(network, onDate);
  const sections = input.sections ?? deriveSections(network, onDate);

  if (stations.length === 0) {
    return unavailable('empty', 0, [], '当前选择范围内无可展示内容。');
  }

  const missing = stations.filter(
    station => !isUsableCoordinate(station.latitude, 90) || !isUsableCoordinate(station.longitude, 180),
  );
  if (missing.length > 0) {
    // 缺坐标绝不用 0,0 或本地兜底坐标补位：补出来的位置会误导阅读，宁可不画。
    return unavailable(
      'missing-coordinate',
      stations.length,
      missing.map(station => station.id),
      '',
    );
  }

  const coordinates = stations.map(station => ({
    latitude: station.latitude as number,
    longitude: station.longitude as number,
  }));
  const stationIds = new Set(stations.map(station => station.id));
  const visibleSections = sections.map(section => ({
    section,
    status: section.status ?? deriveSectionStatus(section, network, onDate),
    track: trackPoints(section.coordinates ?? input.sectionGeometry?.get(section.id)),
  })).filter(({ section, status }) => (input.includeRetired || status !== 'retired')
    && stationIds.has(section.fromStationId) && stationIds.has(section.toStationId));
  const frame = createProjection(
    [...coordinates, ...visibleSections.flatMap(({ track }) => track ?? [])],
    { width, height, padding },
    input.projection ? { kind: input.projection } : undefined,
  );
  if (frame === null) {
    return unavailable('empty', 0, [], '当前选择范围内无可展示内容。');
  }

  const nameOverrides = new Map<string, string>();
  for (const station of stations) if (station.name) nameOverrides.set(station.id, station.name);
  // 视图外同名站不参与碰撞，仍保留全网服务与区间以解析可见站的归属。
  const labels = buildStationLabels({ ...network, stations: network.stations.filter(station => stationIds.has(station.id)) }, nameOverrides);

  const highlightSectionIds = new Set(input.highlightSectionIds ?? []);
  const stationById = new Map(stations.map((station, index) => [station.id, { station, point: project(frame, coordinates[index]) }]));

  const sceneStations: SceneStation[] = [...stationById.entries()]
    .map(([id, entry]) => ({
      id,
      label: labels.get(id) ?? entry.station.name ?? id,
      point: entry.point,
      selected: input.selectedStationId === id,
      highlighted: input.highlightStationId === id,
      completion: entry.station.completion ?? 'neutral',
    }))
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));

  const sceneSections: SceneSection[] = [];
  for (const { section, status, track } of visibleSections) {
    const from = stationById.get(section.fromStationId);
    const to = stationById.get(section.toStationId);
    // 端点不在当前站点子集里的区间无法落点，直接略过而不是画到图外。
    if (!from || !to) continue;
    sceneSections.push({
      lineId: section.lineId,
      points: Object.freeze(track ? track.map(point => Object.freeze(project(frame, point))) : [from.point, to.point]),
      lineColor: validLineColor(section.lineColor),
      geometryState: track ? 'osm-track' : 'fallback-straight',
      id: section.id,
      status,
      from: from.point,
      to: to.point,
      highlighted: highlightSectionIds.has(section.id),
      completion: section.completion ?? 'neutral',
    });
  }

  const drawRank = (section: SceneSection) => section.highlighted ? 2
    : section.completion === 'completed' ? 1 : 0;
  sceneSections.sort((a, b) => drawRank(a) - drawRank(b));
  const labelScale = Number.isFinite(input.labelScale) ? input.labelScale ?? 1 : 1;
  const inv = labelScale > 1 ? 1 / Math.pow(labelScale, 0.72) : 1;
  const placement = placeLabels(
    sceneStations.map(station => ({
      id: station.id,
      text: station.label,
      x: station.point.x,
      y: station.point.y,
      rank: station.selected ? 0 : station.highlighted ? 1 : station.completion === 'visited' ? 2 : 3,
      pointRadius: (station.selected || station.highlighted ? 5.5 : 4) * inv,
    })),
    { width, height, padding, ...(labelScale > 1 ? {
      fontSize: 11 * inv,
      maxLabels: Math.min(sceneStations.length,
        Math.round(defaultMaxLabels(width, height, padding) * Math.min(8, labelScale * labelScale))),
    } : {}) },
  );

  return {
    available: true,
    geometrySummary: Object.freeze({
      total: sceneSections.length,
      trackCount: sceneSections.filter(section => section.geometryState === 'osm-track').length,
      fallbackCount: sceneSections.filter(section => section.geometryState === 'fallback-straight').length,
    }),
    frame,
    stations: sceneStations,
    sections: sceneSections,
    labels: placement.placed,
    hiddenLabelIds: placement.hidden,
  };
}
