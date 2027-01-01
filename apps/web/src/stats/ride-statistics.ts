import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import { FARE_CURRENCIES } from '../../../../packages/application/records.mjs';
import { active } from '../../../../packages/application/validation.mjs';
import type { RecordSummaryInput } from '../records/record-commands';

export interface RideRanking { readonly label: string; readonly count: number }
export interface RidePeriod {
  readonly period: string;
  rideCount: number;
  totalLengthMetres: number;
  missingSectionCount: number;
}
export interface RideStatistics {
  readonly rideCount: number;
  readonly totalLengthMetres: number;
  readonly totalSectionCount: number;
  readonly activeDays: number;
  readonly throughRideCount: number;
  readonly loopRideCount: number;
  readonly missingSectionCount: number;
  readonly distribution: readonly RidePeriod[];
  readonly lines: readonly RideRanking[];
  readonly stations: readonly RideRanking[];
  readonly vehicles: readonly RideRanking[];
  readonly fares: readonly { currency: string; amount: string; count: number }[];
}

export function rideYears(records: readonly RecordSummaryInput[]): string[] {
  return [...new Set(records.map(record => record.occurredOn.slice(0, 4)))].sort().reverse();
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function readable(value: string | undefined): string {
  const label = value?.trim() ?? '';
  return UUID.test(label) || /^(?:STN|LINE|SERVICE|MODEL|TRAIN|CAR)-/i.test(label) ? '' : label;
}
function increment(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}
function top(counts: ReadonlyMap<string, number>, labels?: ReadonlyMap<string, string>): RideRanking[] {
  return [...counts].map(([key, count]) => ({ label: labels ? labels.get(key) ?? '名称待补全' : key, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN')).slice(0, 10);
}

/** Statistics never fall back to station codes. Equal names gain city/line context and a local ordinal if needed. */
function stationLabels(network: TransitNetwork, latestStationDate: ReadonlyMap<string, string>): Map<string, string> {
  const cities = new Map(network.cities.map(city => [city.id, readable(city.name)]));
  const lineNames = new Map(network.lines.map(line => [line.id, readable(line.name)]));
  const stationLines = new Map<string, Set<string>>();
  for (const section of network.sections) {
    const line = lineNames.get(section.lineId);
    if (!line) continue;
    for (const id of [section.fromStationId, section.toStationId]) {
      const names = stationLines.get(id) ?? new Set<string>();
      names.add(line);
      stationLines.set(id, names);
    }
  }
  const groups = new Map<string, TransitNetwork['stations'][number][]>();
  for (const station of network.stations) {
    const date = latestStationDate.get(station.id);
    const historicalName = date ? network.names.find(row => row.stationId === station.id && active(row, date))?.name : undefined;
    const name = readable(historicalName) || readable(station.name) || '站名待补全';
    const group = groups.get(name) ?? [];
    group.push(station);
    groups.set(name, group);
  }
  const labels = new Map<string, string>();
  for (const [name, stations] of groups) {
    const candidates = stations.map(station => {
      const context = [cities.get(station.cityId), [...(stationLines.get(station.id) ?? [])].sort().join('、')]
        .filter(Boolean).join(' · ');
      return stations.length > 1 && context ? `${name}（${context}）` : name;
    });
    const occurrences = new Map<string, number>();
    const totals = new Map<string, number>();
    candidates.forEach(label => increment(totals, label));
    stations.forEach((station, index) => {
      const label = candidates[index];
      increment(occurrences, label);
      labels.set(station.id, (totals.get(label) ?? 0) > 1 ? `${label} · 站点 ${occurrences.get(label)}` : label);
    });
  }
  return labels;
}

/** Only the caller's advanced-record array is accepted. Repeated traversals retain their mileage. */
export function rideStatistics(
  records: readonly RecordSummaryInput[], network: TransitNetwork | null, year = 'all',
): RideStatistics {
  const selected = year === 'all' ? records : records.filter(record => record.occurredOn.slice(0, 4) === year);
  const sections = new Map(network?.sections.map(section => [section.id, section]) ?? []);
  const lineLabels = new Map<string, string>();
  for (const line of network?.services ?? []) lineLabels.set(`service:${line.id}`, readable(line.name) || '线路名称待补全');
  for (const line of network?.lines ?? []) lineLabels.set(`physical:${line.id}`, readable(line.name) || '线路名称待补全');
  const serviceIds = new Set(network?.services.map(service => service.id) ?? []);
  const physicalIds = new Set(network?.lines.map(line => line.id) ?? []);
  const lineCounts = new Map<string, number>();
  const stationCounts = new Map<string, number>();
  const latestStationDate = new Map<string, string>();
  const vehicleCounts = new Map<string, number>();
  const periods = new Map<string, RidePeriod>();
  const fares = new Map<string, { cents: bigint; count: number }>();
  let totalLengthMetres = 0;
  let totalSectionCount = 0;
  let missingSectionCount = 0;
  let throughRideCount = 0;
  let loopRideCount = 0;
  for (const record of selected) {
    const sectionIds = record.sectionIds ?? [];
    const services = new Set(record.serviceLineIds ?? []);
    let length = 0;
    let missing = 0;
    for (const id of sectionIds) {
      const metres = sections.get(id)?.lengthMetres;
      if (metres == null) missing++;
      else length += metres;
    }
    totalLengthMetres += length;
    totalSectionCount += sectionIds.length;
    missingSectionCount += missing;
    if (services.size > 1) throughRideCount++;
    if (record.fromStationId === record.toStationId || new Set(sectionIds).size < sectionIds.length) loopRideCount++;
    const period = record.occurredOn.slice(0, year === 'all' ? 4 : 7);
    const bucket = periods.get(period) ?? { period, rideCount: 0, totalLengthMetres: 0, missingSectionCount: 0 };
    bucket.rideCount++;
    bucket.totalLengthMetres += length;
    bucket.missingSectionCount += missing;
    periods.set(period, bucket);
    // Service ownership is preferred. Physical ownership supplies records whose services are unavailable.
    const knownServices = [...services].filter(id => serviceIds.has(id));
    if (knownServices.length) knownServices.forEach(id => increment(lineCounts, `service:${id}`));
    else {
      const physical = new Set(sectionIds.flatMap(id => sections.get(id)?.lineId ?? []));
      if (record.physicalLineId) physical.add(record.physicalLineId);
      for (const id of physical) if (physicalIds.has(id)) increment(lineCounts, `physical:${id}`);
    }
    for (const id of [record.fromStationId, record.toStationId]) {
      increment(stationCounts, id);
      if (record.occurredOn > (latestStationDate.get(id) ?? '')) latestStationDate.set(id, record.occurredOn);
    }
    const vehicle = [record.vehicleDetails?.model, record.vehicleDetails?.formation,
      record.vehicleDetails?.number, record.vehicle].map(readable).find(Boolean);
    if (vehicle) increment(vehicleCounts, vehicle);
    const fare = record.rideDetails?.fare;
    if (fare && FARE_CURRENCIES.includes(fare.currency) && /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(fare.amount)) {
      const [whole, fraction = ''] = fare.amount.split('.');
      const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
      const total = fares.get(fare.currency) ?? { cents: 0n, count: 0 };
      total.cents += cents;
      total.count++;
      fares.set(fare.currency, total);
    }
  }
  const stations = network ? stationLabels(network, latestStationDate) : new Map<string, string>();
  let unknownStationCount = 0;
  for (const id of stationCounts.keys()) {
    if (!stations.has(id)) {
      unknownStationCount++;
      stations.set(id, `站名待补全（站点 ${unknownStationCount}）`);
    }
  }
  return {
    rideCount: selected.length, totalLengthMetres, totalSectionCount,
    activeDays: new Set(selected.map(record => record.occurredOn)).size,
    throughRideCount, loopRideCount, missingSectionCount,
    distribution: [...periods.values()].sort((a, b) => b.period.localeCompare(a.period)),
    lines: top(lineCounts, lineLabels), stations: top(stationCounts, stations), vehicles: top(vehicleCounts),
    fares: [...fares].sort(([a], [b]) => a.localeCompare(b)).map(([currency, total]) => ({
      currency, amount: `${total.cents / 100n}.${String(total.cents % 100n).padStart(2, '0')}`, count: total.count,
    })),
  };
}
