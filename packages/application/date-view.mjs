import { active, day, EARLIEST_BUSINESS_DATE, freeze, requireValue } from './validation.mjs';
import { foldedLoop, matchFoldedInterval } from './folded-loop.mjs';
import { serviceAlignment } from './service-alignment.mjs';
import { serviceCycle } from './simple-cycle.mjs';

const validatedViews = new WeakMap();
export const isDateView = view => validatedViews.has(view);
// 只信建视图时验证过的网络，不接受保存命令自报的增站关系。
export const networkForDateView = view => validatedViews.get(view);
const previousDay = value => new Date(Date.parse(`${value}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

/** 未选线路时只判断车站；已选线路的办客起日不能改变区间通行状态。 */
export function passengerAvailable(network, stationId, onDate, { serviceLineId, physicalLineId } = {}, index) {
  const periods = index ? index.passengerPeriodsByStation.get(stationId) : network.passengerPeriods;
  const openings = index ? index.passengerOpeningsByStation.get(stationId) : network.passengerOpenings;
  return !!periods?.some(row => row.stationId === stationId && row.kind === 'passenger' && active(row, onDate)) &&
    !openings?.some(row => row.stationId === stationId && onDate < row.from &&
      (row.serviceId === serviceLineId || row.lineId === physicalLineId));
}

/** 一次乘车只有首段上车、末段下车；中间接续点不构成乘降。 */
export function passengerEndpointsAvailable(network, record, index) {
  return passengerAvailable(network, record.fromStationId, record.occurredOn, { serviceLineId: record.serviceLineIds[0] }, index) &&
    passengerAvailable(network, record.toStationId, record.occurredOn, { serviceLineId: record.serviceLineIds.at(-1) }, index);
}

export function closureForSection(section, network, onDate, index) {
  const closures = index ? index.closuresByLine.get(section.lineId) : network.policies.closures;
  return closures?.find(row => row.lineId === section.lineId && row.closedOn <= onDate &&
    (row.sectionIds === undefined || row.sectionIds.includes(section.id)));
}

export function statisticalSections(network, onDate) {
  return network.sections.filter(section => {
    const line = network.lines.find(row => row.id === section.lineId);
    const closure = closureForSection(section, network, onDate);
    const at = closure ? previousDay(closure.closedOn) : onDate;
    return line && active(section, at) && active(line, at);
  });
}

function suspensionForSection(section, network, onDate, index) {
  if (index) return index.suspensionsBySection.get(section.id)?.find(row => active(row, onDate));
  return network.policies.suspensions.find(row => row.sectionIds.includes(section.id) && active(row, onDate));
}

// 临停期间运营成员有空档，统计与线路展示仍按停运前归属；能否乘坐另按当日状态判断。
export function serviceDateForSection(section, network, onDate, index) {
  const closure = closureForSection(section, network, onDate, index);
  if (!closure) {
    const suspension = suspensionForSection(section, network, onDate, index);
    return suspension ? previousDay(suspension.from) : onDate;
  }
  // 永久关闭前也可能已临停，取最后一个共同有效的运营日。
  const line = index ? index.linesById.get(section.lineId) : network.lines.find(row => row.id === section.lineId);
  const members = index ? index.membershipsBySection.get(section.id) ?? [] : network.memberships.filter(row => row.sectionId === section.id);
  const dates = members.flatMap(member => {
    const service = index ? index.servicesById.get(member.serviceId) : network.services.find(row => row.id === member.serviceId);
    if (!line || !service) return [];
    const end = [closure.closedOn, member.until, section.until, line.until, service.until]
      .filter(value => value !== null).sort()[0];
    const at = previousDay(end);
    return [member, section, line, service].every(row => active(row, at)) ? [at] : [];
  });
  return dates.sort().at(-1) ?? previousDay(closure.closedOn);
}

function serviceTopology(network, service, onDate, index) {
  const key = onDate + service.id;
  const cached = index?.serviceTopologies.get(key);
  if (cached) return cached;
  const members = index ? index.membershipsByService.get(service.id) ?? [] : network.memberships.filter(row => row.serviceId === service.id);
  const byId = new Map();
  for (const member of members) {
    const section = index ? index.sectionsById.get(member.sectionId) : network.sections.find(row => row.id === member.sectionId);
    const topologyDate = serviceDateForSection(section, network, onDate, index);
    const line = index ? index.linesById.get(section.lineId) : network.lines.find(row => row.id === section.lineId);
    if (active(member, topologyDate) && active(section, topologyDate) && active(line, topologyDate) && active(service, topologyDate)) {
      byId.set(section.id, section);
    }
  }
  const result = { sections: [...byId.values()], byId };
  if (index) {
    // 环线只看乘车日成员，不能沿用停运前的展示拓扑。
    const scoped = { services: [service], lines: network.lines, memberships: members,
      sections: members.map(row => index.sectionsById.get(row.sectionId)) };
    result.cycle = serviceCycle(scoped, service.id, onDate);
    index.serviceTopologies.set(key, result);
  }
  return result;
}

function physicalTopology(network, line, onDate, index) {
  const key = onDate + line.id;
  const cached = index?.physicalTopologies.get(key);
  if (cached) return cached;
  const rows = index ? index.sectionsByLine.get(line.id) ?? [] : network.sections;
  const sections = rows.filter(row => row.lineId === line.id && active(row, onDate));
  const loop = effectiveFoldedLoop(network, line.id, onDate, index);
  const result = { sections, loop };
  index?.physicalTopologies.set(key, result);
  return result;
}

function buildGraph(sections) {
  const graph = new Map();
  for (const section of sections) {
    for (const [start, end] of [[section.fromStationId, section.toStationId], [section.toStationId, section.fromStationId]]) {
      if (!graph.has(start)) graph.set(start, []);
      graph.get(start).push({ end, section });
    }
  }
  return graph;
}

function findPath(graph, from, to, excluded = null) {
  const queue = [from];
  const parents = new Map([[from, null]]);
  for (let index = 0; index < queue.length && !parents.has(to); index++) {
    for (const edge of graph.get(queue[index]) ?? []) {
      if (edge.section.id === excluded || parents.has(edge.end)) continue;
      parents.set(edge.end, { start: queue[index], section: edge.section });
      queue.push(edge.end);
    }
  }
  if (!parents.has(to)) return null;
  const result = [];
  for (let current = to; current !== from;) {
    const edge = parents.get(current);
    result.unshift(edge.section);
    current = edge.start;
  }
  return result;
}

/**
 * 逐段重放服务型记录已存的有序区间：每段都必须是该服务当日的成员区间、与上一段首尾
 * 相接，末段正好落到记录终点站。带显式区间的服务型请求不再用 findPath——环线上无向图
 * 总有两条径路，它只会挑最短的一条并报 E_MULTIPATH，分不清用户所选方向，也会把合法的
 * 方向记录判成待处理。
 */
function replaySections(memberById, request) {
  let cursor = request.fromStationId;
  const route = [];
  for (const sectionId of request.sectionIds) {
    const section = memberById.get(sectionId);
    requireValue(section, 'E_PATH', 'request.sectionIds', 'Stored section is not a member of the service on date');
    requireValue(section.fromStationId === cursor || section.toStationId === cursor,
      'E_PATH', 'request.sectionIds', 'Stored sections must form one continuous path from the origin');
    cursor = section.fromStationId === cursor ? section.toStationId : section.fromStationId;
    route.push(section);
  }
  requireValue(route.length > 0, 'E_PATH', 'request.sectionIds', 'Stored path requires at least one section');
  requireValue(cursor === request.toStationId, 'E_PATH', 'request', 'Stored path must end at the requested station');
  return route;
}

/**
 * 环线重放：已存区间必须从起点沿同一方向连续走行。走满 m 段后落在环上第
 * (start + direction × m) 站，因此回到起点只可能是 m 为圈长整数倍（整圈 × k）；
 * 不同站之间是「k 圈 + 末段同方向半圈」。折返与跳段都不满足逐段序号推进。
 * 返回走行方向（ASC 记 1、DESC 记 -1），不成立时返回 null。
 */
function replayCycle(cycle, fromStationId, toStationId, sectionIds) {
  if (!cycle) return null;
  const size = cycle.sectionIds.length;
  const start = cycle.forward.indexOf(fromStationId);
  if (start < 0 || sectionIds.length === 0) return null;
  for (const direction of [1, -1]) {
    // 递增方向第 k 段是 forward[p + k] 发出的区间；递减方向第 k 段是 forward[p - k - 1] 发出的。
    const indexOf = step => (direction === 1 ? start + step : start - step - 1);
    if (!sectionIds.every((id, step) => cycle.sectionIds[((indexOf(step) % size) + size) % size] === id)) continue;
    const end = cycle.forward[(((start + direction * sectionIds.length) % size) + size) % size];
    if (end !== toStationId) continue;
    if (fromStationId === toStationId && sectionIds.length % size !== 0) continue;
    return direction;
  }
  return null;
}

export function sectionStatus(section, network, onDate, index) {
  const closure = closureForSection(section, network, onDate, index);
  if (closure) return { status: 'retired', retiredOn: closure.closedOn };
  return suspensionForSection(section, network, onDate, index) ? { status: 'temporary' } : { status: 'operated' };
}

// 新行程保存和旧事实重算都以乘车日为准，统计归属日不能替代它。
export function sectionAvailableForRide(section, network, onDate, index) {
  if (!section || !active(section, onDate)) return false;
  const line = index?.linesById.get(section.lineId);
  const available = index ? line && active(line, onDate)
    : network.lines.some(row => row.id === section.lineId && active(row, onDate));
  return !!available && sectionStatus(section, network, onDate, index).status === 'operated';
}

/**
 * 当日真正可按折叠环处理的线路：折叠成立，且没有任何闭环区间被判永久关闭。
 * 被废线截断的环线不再是「简单环」，折叠位置键与折叠区间校验都必须一起失效；
 * 这里只统一折叠判定，findPath 的取边范围仍维持既有语义（含当日 active 但永久废线的区间）。
 */
export function effectiveFoldedLoop(network, lineId, onDate, index) {
  const loop = foldedLoop(network, lineId, onDate);
  if (!loop || loop.sections.some(row => sectionStatus(row, network, onDate, index).status === 'retired')) return null;
  return loop;
}

export function mileage(network, sections) {
  const absent = sections.filter(row => network.policies.noMileageSections.includes(row.id));
  const measured = sections.filter(row => !network.policies.noMileageSections.includes(row.id));
  const incomplete = measured.some(row => row.lengthMetres === null);
  const measuredLength = incomplete ? null : measured.reduce((sum, row) => sum + row.lengthMetres, 0);
  requireValue(measuredLength === null || Number.isSafeInteger(measuredLength), 'E_MILEAGE', 'statistics.lengthMetres', 'Mileage total exceeds safe integer range');
  const mileageGroups = [];
  if (measured.length) mileageGroups.push({ basis: 'metres', sectionCount: measured.length, lengthMetres: measuredLength });
  if (absent.length) mileageGroups.push({ basis: 'sections', sectionCount: absent.length, lengthMetres: null });
  return { mileageStatus: incomplete ? 'incomplete' : absent.length ? 'not-provided' : 'available',
    statisticsBasis: incomplete || (absent.length && measured.length) ? 'unavailable' : absent.length ? 'sections' : 'metres',
    noMileageLabel: absent.length > 0, lengthMetres: absent.length ? null : measuredLength, mileageGroups };
}

function uniqueRoute(topology, request, storedService = false) {
  const { fromStationId: from, toStationId: to } = request;
  topology.graph ??= buildGraph(topology.sections);
  const { graph } = topology;
  const route = findPath(graph, from, to);
  requireValue(route?.length, 'E_PATH', 'request', 'No route for date');
  // 逐条排除原径路的边，只跳过该边，复用同一张邻接图。
  requireValue(!route.some(row => findPath(graph, from, to, row.id)),
    storedService ? 'E_PATH' : 'E_MULTIPATH', 'request',
    storedService ? 'More than one route for date; stored sections cannot be verified' : 'More than one route for date');
  if (request.sectionIds !== undefined) {
    requireValue(Array.isArray(request.sectionIds) && request.sectionIds.length === route.length &&
      route.every((row, i) => row.id === request.sectionIds[i]), 'E_PATH', 'request.sectionIds',
      storedService ? 'Stored sections must match the unique path' : 'Explicit sections must match the unique physical path');
  }
  return route;
}

function resolveRoute(network, request, onDate, index) {
  requireValue(onDate <= network.knowledgeThrough, 'E_DATE', 'request.onDate', 'Date exceeds verified business horizon');
  const { physicalLineId, serviceLineId, fromStationId, toStationId, sectionIds } = request;
  const explicit = sectionIds !== undefined;
  if (physicalLineId) {
    requireValue(serviceLineId === null, 'E_PATH', 'request', 'Choose a physical line or a service, not both');
    const line = index ? index.linesById.get(physicalLineId) : network.lines.find(row => row.id === physicalLineId);
    requireValue(line && active(line, onDate), 'E_PATH', 'request.physicalLineId', 'Physical line unavailable on date');
    const topology = physicalTopology(network, line, onDate, index);
    const { loop } = topology;
    requireValue(fromStationId !== toStationId || (loop && explicit), 'E_PATH', 'request',
      'Path endpoints must differ except a validated folded loop');
    const route = loop && explicit ? matchFoldedInterval(loop, fromStationId, toStationId, sectionIds)
      : uniqueRoute(topology, request);
    requireValue(route, 'E_PATH', 'request.sectionIds', 'Path must be one interval of the folded loop');
    // 停运造成的服务空档无法靠分段补录解决，不能当成换乘提示。
    const aligned = serviceAlignment(network, physicalLineId, route.map(row => row.id), onDate).aligned;
    const suspended = !aligned && route.some(row => suspensionForSection(row, network, onDate, index));
    requireValue(aligned, suspended ? 'E_PATH' : 'E_SERVICE_ALIGN', 'request',
      suspended ? 'Route temporarily suspended' : 'Path must align with a single service alignment');
    return route;
  }
  if (fromStationId === null && toStationId === null && serviceLineId === null) return [];
  const service = index ? index.servicesById.get(serviceLineId) : network.services.find(row => row.id === serviceLineId);
  requireValue(service, 'E_PATH', 'request.serviceLineId', 'Service line unavailable');
  const topology = serviceTopology(network, service, onDate, index);
  requireValue(active(service, onDate) || topology.sections.some(row => sectionStatus(row, network, onDate, index).status !== 'operated'),
    'E_PATH', 'request.serviceLineId', 'Service line unavailable on date');
  if (!explicit) return uniqueRoute(topology, request);
  const cycle = index ? topology.cycle : serviceCycle(network, service.id, onDate);
  if (cycle) {
    // 环线上最短径路不能区分走行方向，必须重放已存有序区间。
    const route = replaySections(topology.byId, request);
    requireValue(replayCycle(cycle, fromStationId, toStationId, sectionIds),
      'E_PATH', 'request.sectionIds', 'Ride must follow one direction of the simple cycle');
    return route;
  }
  requireValue(fromStationId !== toStationId, 'E_PATH', 'request', 'Same-station rides are only supported on a simple cycle');
  requireValue(new Set(sectionIds).size === sectionIds.length,
    'E_PATH', 'request.sectionIds', 'Non-cycle rides cannot repeat the same section');
  return uniqueRoute(topology, request, true);
}

/** 映射入口已校验日历日期和每段乘车状态，这里只核对已存径路，不构建展示视图。 */
export function validateRecordPath(network, request, index) {
  requireValue(request.onDate >= EARLIEST_BUSINESS_DATE, 'E_DATE', 'request.onDate', 'Date precedes verified business range');
  resolveRoute(network, request, request.onDate, index);
}

/**
 * 日期视图的唯一构建入口：把「物理线路或运营服务 + 起终点」解析成当日的录入/统计视图。
 *
 * 调用契约（已知限制）：
 * - request.onDate 必须在 EARLIEST_BUSINESS_DATE 与 network.knowledgeThrough 之间，否则抛 E_DATE。
 * - physicalLineId 与 serviceLineId 互斥；物理线路分支要求 serviceLineId === null，给了
 *   sectionIds 时必须是该线当日唯一径路的完整有序序列，否则抛 E_PATH。
 * - 物理线路分支另外要求有序区间属于同一条当日运营服务的连续一段，否则抛
 *   E_SERVICE_ALIGN。这是「需要换乘或应分段录入」的业务结论，不是系统故障。
 * - 服务型分支给了 sectionIds 时：当日成员区间构成简单环线则按已存有序区间重放核验
 *   （同一方向整圈 × k + 末段同方向半圈；同站起终点只在环线上成立）；非简单环线恢复
 *   既有唯一径路核验（与 findPath 的唯一结果逐段一致，记录内区间不得重复，多径路拒绝），
 *   同站起终点仍抛 E_PATH。
 * - 其余路径歧义以 E_PATH、E_MULTIPATH 抛出。
 *
 * 调用方责任：任何聚合或展示路径都必须把 E_SERVICE_ALIGN 转换成待处理原因
 * service-alignment-required（completion.resolve 与 topology-mapping.mapRecordFacts
 * 已这样做），不得把字面错误码透给用户。
 *
 * @param {{ snapshotId: string, knowledgeThrough: string }} network 已验证的 TransitNetwork。
 * @param {{ onDate: string, fromStationId: string, toStationId: string, serviceLineId: string|null,
 *   physicalLineId?: string, sectionIds?: string[] }} request 录入或统计请求。
 * @returns {object} 冻结的日期视图；调用方不得改写。
 */
export function buildDateView(network, request) {
  requireValue(request && typeof request === 'object', 'E_PATH', 'request', 'Path request is required');
  const onDate = day(request.onDate, 'request.onDate', EARLIEST_BUSINESS_DATE);
  const route = resolveRoute(network, request, onDate);
  const normalSections = route.filter(row => sectionStatus(row, network, onDate).status !== 'retired');
  const retiredSections = route.filter(row => sectionStatus(row, network, onDate).status === 'retired');
  const temporarySections = route.filter(row => sectionStatus(row, network, onDate).status === 'temporary');
  const stationIds = new Set(route.flatMap(row => [row.fromStationId, row.toStationId]));
  const stations = network.stations.filter(row => stationIds.has(row.id)).map(row => ({ ...row,
    name: network.names.find(name => name.stationId === row.id && active(name, onDate))?.name ?? null,
    passengerAvailable: passengerAvailable(network, row.id, onDate, request) }));
  const retiredTopologyDates = [...new Set(retiredSections.map(section => previousDay(sectionStatus(section, network, onDate).retiredOn)))].sort();
  const view = freeze({ kind: 'date-view', snapshotId: network.snapshotId, sourceKind: network.sourceKind,
    sourceUse: network.sourceUse, attribution: network.attribution, releaseReady: false, onDate, serviceLineId: request.serviceLineId,
    ...(request.physicalLineId ? { physicalLineId: request.physicalLineId } : {}),
    fromStationId: request.fromStationId, toStationId: request.toStationId, empty: route.length === 0,
    routeAvailable: route.length > 0 && route.every(row => sectionStatus(row, network, onDate).status === 'operated'),
    mapAvailable: stations.length > 0 && stations.every(row => row.latitude !== null && row.longitude !== null),
    normalSections, retiredSections, temporarySections, stations,
    normalLengthMetres: mileage(network, normalSections).lengthMetres,
    retiredLengthMetres: mileage(network, retiredSections).lengthMetres,
    ...Object.fromEntries(Object.entries(mileage(network, route)).filter(([key]) => key !== 'lengthMetres')),
    retiredTopologyDates, retiredTopologyDate: retiredTopologyDates.length === 1 ? retiredTopologyDates[0] : null });
  validatedViews.set(view, network);
  return view;
}

export function observation(view) {
  return { empty: view.empty, map_available: view.mapAvailable, mileage_status: view.mileageStatus, no_mileage_label: view.noMileageLabel,
    normal_length_m: view.normalLengthMetres, normal_section_count: view.normalSections.length, normal_section_ids: view.normalSections.map(row => row.id),
    operated_section_count: view.normalSections.filter(row => !view.temporarySections.some(item => item.id === row.id)).length,
    retired_length_m: view.retiredLengthMetres, retired_section_count: view.retiredSections.length, retired_section_ids: view.retiredSections.map(row => row.id),
    retired_topology_date: view.retiredTopologyDate, route_available: view.routeAvailable, statistics_basis: view.statisticsBasis, temporary_section_count: view.temporarySections.length };
}
