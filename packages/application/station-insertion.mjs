import { active } from './validation.mjs';

// 统计和补录都只使用显式的事件、来源和目标，不能按同名或相邻关系猜测。
export function indexSectionMappings(network) {
  const sections = new Map(network.sections.map(row => [row.id, row]));
  const stations = new Set(network.stations.map(row => row.id));
  const bySource = new Map();
  const newToOlds = new Map();
  const eventSizes = new Map();
  for (const row of network.mappings ?? []) {
    eventSizes.set(row.eventId, (eventSizes.get(row.eventId) ?? 0) + 1);
    const rows = bySource.get(row.oldSectionId) ?? [];
    rows.push(row);
    bySource.set(row.oldSectionId, rows);
    const olds = newToOlds.get(row.newSectionId) ?? new Set();
    olds.add(row.oldSectionId);
    newToOlds.set(row.newSectionId, olds);
  }
  const events = new Map();
  const insertionEvents = [];
  for (const event of network.events ?? []) {
    // 身份重复时仍须认出增站意图，但不能采信任一声明。
    if (event.kind === 'station-insertion') insertionEvents.push(event);
    events.set(event.id, events.has(event.id) ? null : event);
  }
  return { sections, stations, bySource, newToOlds, eventSizes, events, insertionEvents, lines: network.lines };
}

// 日期和两端站只用于识别受影响的旧段。反向也要拦截，不能据此推断两个子段。
function matchesOriginal({ effectiveOn, stationIds }, old) {
  if (!effectiveOn || old?.until !== effectiveOn || !Array.isArray(stationIds) || stationIds.length !== 3) return false;
  const [from, , to] = stationIds;
  return (old.fromStationId === from && old.toStationId === to) ||
    (old.fromStationId === to && old.toStationId === from);
}

// 只返回明确涉及增站的旧段。完整时按旧段正向列出两段，损坏时保留键并标为 null。
export function stationInsertions(index, onDate) {
  const insertions = new Map();
  const ids = new Set(index.insertionEvents.map(event => event.id));
  const unlinked = new Set(index.insertionEvents);
  for (const [oldId, rows] of index.bySource) {
    const link = rows.find(row => ids.has(row.eventId));
    if (!link) continue;
    const event = index.events.get(link.eventId);
    if (event && matchesOriginal(event, index.sections.get(oldId))) unlinked.delete(event);
    insertions.set(oldId, event ? stationInsertion(event, rows, index, onDate) : null);
  }
  // 只有映射全缺或错指其他旧段时才按事件范围排查，避免误伤已有明确归属的平行线。
  for (const event of unlinked) {
    for (const old of index.sections.values()) {
      if (matchesOriginal(event, old)) insertions.set(old.id, null);
    }
  }
  return insertions;
}

// 映射行无序，只有显式增站事件给出了旧段正向的三站站序。
function stationInsertion(event, rows, { sections, stations, lines, eventSizes, bySource, newToOlds }, onDate) {
  if (!event.id || eventSizes.get(event.id) !== 2 || rows.length !== 2 || rows.some(row => row.eventId !== event.id) ||
      event.abolishedSectionIds?.length || !Array.isArray(event.stationIds) || event.stationIds.length !== 3 ||
      new Set(event.stationIds).size !== 3 || !event.stationIds.every(id => stations.has(id))) return null;
  const old = sections.get(rows[0].oldSectionId);
  if (!old || !event.effectiveOn || old.until !== event.effectiveOn) return null;
  // 同一目标兼属合并组，或还需下一次替换时，单次增站事件不能证明最终归属。
  if (rows.some(row => newToOlds.get(row.newSectionId).size !== 1 || bySource.has(row.newSectionId))) return null;
  const [from, middle, to] = event.stationIds;
  if (old.fromStationId !== from || old.toStationId !== to) return null;
  const targets = rows.map(row => sections.get(row.newSectionId));
  // 历史统计也要核对交接边界，防止未来事件的子段已提前生效、与旧段重叠。
  const at = onDate < event.effectiveOn ? event.effectiveOn : onDate;
  if (!lines.some(line => line.id === old.lineId && active(line, at)) ||
      targets.some(row => !row || row.lineId !== old.lineId || row.from !== event.effectiveOn || !active(row, at))) return null;
  if (![old, ...targets].every(row => Number.isSafeInteger(row.lengthMetres) && row.lengthMetres > 0) ||
      targets[0].lengthMetres + targets[1].lengthMetres !== old.lengthMetres) return null;
  const first = targets.find(row => row.fromStationId === from && row.toStationId === middle);
  const second = targets.find(row => row.fromStationId === middle && row.toStationId === to);
  if (!first || !second) return null;
  return [first.id, second.id];
}
