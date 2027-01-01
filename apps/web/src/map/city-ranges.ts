import type { CompletionResult } from '../../../../packages/application/completion.mjs';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';

type Station = TransitNetwork['stations'][number];
type Section = TransitNetwork['sections'][number];

/** 跨市区间把两端归入同一组，因此每条记录只需按首个在图区间计一次。 */
function preferredGroup(groups: readonly string[], groupBySection: ReadonlyMap<string, string>,
  derived: CompletionResult | null): string {
  const counts = new Map<string, number>();
  function add(group: string) { counts.set(group, (counts.get(group) ?? 0) + 1); }
  for (const record of derived?.contributions ?? []) {
    for (const id of record.sectionIds) {
      const group = groupBySection.get(id);
      if (group) { add(group); break; }
    }
  }
  // 仅有补录或统计结果不含逐条贡献时，按已完乘的物理区间数选取。
  if (!counts.size) {
    for (const row of derived?.overall ?? []) {
      const group = groupBySection.get(row.sectionId);
      if (group) add(group);
    }
  }
  return groups.reduce((best, id) => (counts.get(id) ?? 0) > (counts.get(best) ?? 0) ? id : best);
}

/** 只用当前日期、废线开关允许的区间，避免未开通线路提前改变范围。 */
export function mapCityRanges(sections: readonly Section[], stations: ReadonlyMap<string, Station>,
  cityName: (id: string) => string, selected: string | null, derived: CompletionResult | null) {
  const endpoints = new Set(sections.flatMap(row => [row.fromStationId, row.toStationId]));
  const centers = new Map<string, { lat: number; lon: number; count: number }>();
  for (const id of endpoints) {
    const station = stations.get(id);
    if (!station) continue;
    const point = centers.get(station.cityId) ?? { lat: 0, lon: 0, count: 0 };
    if (station.latitude !== null && station.longitude !== null) {
      point.lat += station.latitude;
      point.lon += station.longitude;
      point.count++;
    }
    centers.set(station.cityId, point);
  }
  const cities = [...centers.keys()].sort();
  const groups = new Map(cities.map(id => [id, new Set([id])]));
  function connect(a: string, b: string) {
    const left = groups.get(a), right = groups.get(b);
    if (!left || !right || left === right) return;
    for (const id of right) { left.add(id); groups.set(id, left); }
  }
  for (const section of sections) {
    const a = stations.get(section.fromStationId), b = stations.get(section.toStationId);
    if (a && b && a.cityId !== b.cityId) connect(a.cityId, b.cityId);
  }
  const points = [...centers].filter(([, p]) => p.count > 0)
    .map(([id, p]) => ({ id, lat: p.lat / p.count, lon: p.lon / p.count }));
  let spread = 0;
  for (const [i, a] of points.entries()) {
    for (const b of points.slice(i + 1)) {
      const lat = Math.abs(a.lat - b.lat), lon = Math.abs(a.lon - b.lon);
      spread = Math.max(spread, lat, lon);
      // 邻近城市按车站重心的近似地表距离合并，经度按平均纬度折算。
      if (111.2 * Math.hypot(lat, lon * Math.cos((a.lat + b.lat) * Math.PI / 360)) < 150) connect(a.id, b.id);
    }
  }

  const singles = cities.map(id => Object.freeze({ id, name: cityName(id) }));
  const clusters = [...new Set(groups.values())];
  const ranges = new Map<string, Set<string>>();
  if (clusters.length > 1 && spread > 3) {
    for (const members of clusters) {
      const ids = [...members].sort();
      ranges.set(ids.length === 1 ? ids[0] : `metro:${ids.join('+')}`, members);
    }
  }
  const combined = [...ranges].filter(([, members]) => members.size > 1)
    .map(([id, members]) => Object.freeze({ id, name: [...members].sort().map(cityName).join('·') }));
  let cityId = selected;
  if (cityId === null || (cityId.startsWith('metro:') && !ranges.has(cityId))) {
    cityId = 'all';
    if (ranges.size) {
      const byCity = new Map([...ranges].flatMap(([id, members]) => [...members].map(city => [city, id] as const)));
      const bySection = new Map<string, string>();
      for (const section of sections) {
        const station = stations.get(section.fromStationId);
        const group = station && byCity.get(station.cityId);
        if (group) bySection.set(section.id, group);
      }
      cityId = preferredGroup([...ranges.keys()], bySection, derived);
    }
  }
  return { cityId, members: ranges.get(cityId) ?? new Set([cityId]),
    cityOptions: Object.freeze([...combined, ...singles]) };
}
