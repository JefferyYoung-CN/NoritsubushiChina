import { array, day, EARLIEST_BUSINESS_DATE, fields, independent, requireValue, text, unique } from './validation.mjs';
import { isDateView, networkForDateView } from './date-view.mjs';
import { indexSectionMappings, stationInsertions } from './station-insertion.mjs';
import { mapRecordFacts } from './topology-mapping.mjs';

const VEHICLE_REF_IDS = ['modelId', 'trainId', 'carId'];
const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const FARE_AMOUNT = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;
export const MAX_RECORDS_PER_LAYER = 50000;
export const FARE_CURRENCIES = Object.freeze(['CNY', 'HKD', 'MOP']);

export const RIDE_DETAIL_KEYS = Object.freeze([
  'boardingTime',
  'boardingPlatform',
  'alightingDate',
  'alightingTime',
  'alightingPlatform',
  'trainNumber',
  'serviceClass',
  'trainName',
  'destination',
  'operator',
  'operationNumber',
  'seatClass',
  'carNumber',
  'seatNumber',
  'fare',
]);

function decodeRideFare(value, path) {
  fields(value, ['amount', 'currency'], [], path);
  requireValue(typeof value.amount === 'string' && FARE_AMOUNT.test(value.amount),
    'E_FORMAT', `${path}.amount`, 'Expected non-negative decimal fare amount with up to 2 fractional digits');
  requireValue(typeof value.currency === 'string' && FARE_CURRENCIES.includes(value.currency),
    'E_FORMAT', `${path}.currency`, 'Expected fare currency in CNY, HKD, MOP');
  return independent({ amount: value.amount, currency: value.currency });
}

function decodeRideDetails(value, path, occurredOn) {
  fields(value, [], RIDE_DETAIL_KEYS, path);
  const details = {};
  for (const key of Object.keys(value)) {
    if (key === 'alightingDate') {
      details[key] = day(value[key], `${path}.alightingDate`, occurredOn);
    } else if (key === 'boardingTime' || key === 'alightingTime') {
      const time = text(value[key], `${path}.${key}`, 5, true);
      requireValue(time === '' || CLOCK_TIME.test(time), 'E_FORMAT', `${path}.${key}`, 'Expected 24-hour HH:MM time');
      details[key] = time;
    } else if (key === 'fare') {
      details[key] = decodeRideFare(value[key], `${path}.fare`);
    } else {
      details[key] = text(value[key], `${path}.${key}`, 100, true);
    }
  }
  return independent(details);
}

/**
 * 车辆库引用：整个对象可空，出现时 matchStatus 必填，三个库 ID 各自可空。
 * matched 至少要有一个 ID，dismissed 必须一个都没有——两种状态由 matchStatus 显式表达，
 * 不能靠「有没有 ID」去猜。库内容本身不进记录，这里只校验引用形状；ID 指向的库版本
 * 是否存在不影响记录保存（缺记录时按未匹配展示并保留原 ID）。
 */
function decodeVehicleRef(value, path) {
  fields(value, ['matchStatus'], VEHICLE_REF_IDS, path);
  requireValue(['matched', 'dismissed'].includes(value.matchStatus), 'E_FORMAT', `${path}.matchStatus`,
    'Expected matched or dismissed');
  const ref = { matchStatus: value.matchStatus };
  // 缺省与显式 null 同义，统一写成 null：读取把「没填」收敛成一种形状，导出才可逐字节稳定。
  for (const key of VEHICLE_REF_IDS) {
    ref[key] = value[key] === null || value[key] === undefined ? null : text(value[key], `${path}.${key}`, 100);
  }
  const identified = VEHICLE_REF_IDS.some(key => ref[key] !== null);
  requireValue(ref.matchStatus === 'matched' ? identified : !identified, 'E_FORMAT', path,
    'A matched reference needs one library id and a dismissed one must not carry any');
  return independent(ref);
}

export function decodeRecord(value, path = 'record', layer = null) {
  const advanced = layer === 'advanced';
  fields(value, ['id', 'occurredOn', 'networkSnapshotId', 'fromStationId', 'toStationId', 'serviceLineIds', 'sectionIds', 'note', 'vehicle'],
    ['physicalLineId', 'vehicleDetails', 'vehicleRef', 'rideDetails'], path);
  const record = { id: text(value.id, `${path}.id`), occurredOn: day(value.occurredOn, `${path}.occurredOn`, EARLIEST_BUSINESS_DATE),
    networkSnapshotId: text(value.networkSnapshotId, `${path}.networkSnapshotId`),
    fromStationId: text(value.fromStationId, `${path}.fromStationId`), toStationId: text(value.toStationId, `${path}.toStationId`),
    serviceLineIds: array(value.serviceLineIds, `${path}.serviceLineIds`, 100).map(id => text(id, `${path}.serviceLineIds`)),
    sectionIds: array(value.sectionIds, `${path}.sectionIds`, 10000).map(id => text(id, `${path}.sectionIds`)),
    note: text(value.note, `${path}.note`, 2000, true), vehicle: text(value.vehicle, `${path}.vehicle`, 500, true) };
  if (Object.hasOwn(value, 'physicalLineId')) record.physicalLineId = text(value.physicalLineId, `${path}.physicalLineId`);
  if (Object.hasOwn(value, 'vehicleRef')) {
    requireValue(advanced, 'E_FORMAT', `${path}.vehicleRef`, 'Vehicle references are advanced metadata');
    record.vehicleRef = decodeVehicleRef(value.vehicleRef, `${path}.vehicleRef`);
  }
  if (Object.hasOwn(value, 'vehicleDetails')) {
    requireValue(advanced, 'E_FORMAT', `${path}.vehicleDetails`, 'Vehicle details are advanced metadata');
    fields(value.vehicleDetails, ['model', 'number', 'formation'], [], `${path}.vehicleDetails`);
    record.vehicleDetails = Object.fromEntries(['model', 'number', 'formation'].map(key =>
      [key, text(value.vehicleDetails[key], `${path}.vehicleDetails.${key}`, 100, true)]));
  }
  if (Object.hasOwn(value, 'rideDetails')) {
    requireValue(advanced, 'E_FORMAT', `${path}.rideDetails`, 'Ride details are advanced metadata');
    record.rideDetails = decodeRideDetails(value.rideDetails, `${path}.rideDetails`, record.occurredOn);
  }
  // 记录层只判结构、不判拓扑：进阶记录允许同站起终点（整圈）与重复区间（续圈），
  // 实际走法由日期视图按已存有序区间重放核验；基础记录是物理线路，单条记录内区间仍须唯一
  // （基础记录之间的重叠由保存时的扣除拆分避免，读取时容忍）。
  requireValue((record.fromStationId !== record.toStationId || record.physicalLineId || advanced) &&
    record.sectionIds.length > 0 &&
    (record.physicalLineId ? record.serviceLineIds.length === 0 : record.serviceLineIds.length > 0),
    'E_FORMAT', path, 'Record requires a complete physical path or distinct service endpoints');
  if (!advanced) unique(record.sectionIds, id => id, `${path}.sectionIds`);
  return independent(record);
}

function recordLayer(value, path) {
  requireValue(Array.isArray(value), 'E_FORMAT', path, 'Expected an array');
  requireValue(value.length <= MAX_RECORDS_PER_LAYER, 'E_FORMAT', path, 'Record count exceeds limit');
  return value;
}

export function decodeFacts(value) {
  fields(value, ['basic', 'advanced'], [], 'facts');
  const facts = Object.fromEntries(['basic', 'advanced'].map(layer => [layer,
    recordLayer(value[layer], `facts.${layer}`).map((row, index) => decodeRecord(row, `facts.${layer}[${index}]`, layer))]));
  requireValue(facts.advanced.every(row => !row.physicalLineId), 'E_FORMAT', 'facts.advanced', 'Advanced records require service paths');
  unique([...facts.basic, ...facts.advanced], row => row.id, 'facts.id');
  // 基础记录之间不再要求物理区间唯一：保存由 add 按未记录部分拆分保证，
  // 读取与备份导入则容忍历史数据或手工文件里的跨记录重叠，统计仍按区间去重。
  return independent(facts);
}

// 补录按物理覆盖扣除，不按乘车日期截断。只有涉及增站的行程需要跨新旧区间换算，
// 必须像统计一样核对整条行程与快照来源，不能让待处理记录挡住正常补录。
function basicCoverage(view, records, reviewed) {
  const covered = new Set();
  const network = networkForDateView(view);
  const insertions = records.length && network?.events?.some(event => event.kind === 'station-insertion')
    ? stationInsertions(indexSectionMappings(network), network.knowledgeThrough) : new Map();
  const related = new Set();
  for (const [original, parts] of insertions) {
    related.add(original);
    for (const id of parts ?? []) related.add(id);
  }
  const candidates = [];
  for (const record of records) {
    const ids = record?.sectionIds ?? [];
    if (related.size && ids.some(id => related.has(id))) {
      if (record.networkSnapshotId && record.serviceLineIds) candidates.push(record);
    } else {
      for (const id of ids) covered.add(id);
    }
  }
  if (!candidates.length) return covered;
  const { mappedFacts } = mapRecordFacts({ facts: { basic: candidates }, network, reviewed, onDate: network.knowledgeThrough });
  for (const fact of mappedFacts) {
    for (const { sectionId } of fact.sections) covered.add(sectionId);
  }
  // 回补开站前的原段，只有两段都记过才与原段完全重合。
  for (const [original, parts] of insertions) {
    if (parts?.every(id => covered.has(id))) covered.add(original);
  }
  return covered;
}

/**
 * 把一次基础录入按「本档案已有基础记录覆盖的区间」折算成未记录的连续段。
 * 沿 view.normalSections 从 view.fromStationId 走站链，取未覆盖段的最大连续
 * 切片；切片两端站即新记录的起终点，整圈等首尾同站由调用方按物理线路规则判断。
 * 站链不自洽（相邻区间没有公共端点或原地折返）说明视图不可用，按 E_PATH 拒绝。
 */
export function planBasicSplit(view, basicRecords, reviewed) {
  requireValue(view && typeof view === 'object' && typeof view.fromStationId === 'string' &&
    Array.isArray(view.normalSections), 'E_PATH', 'view', 'A station chain view is required');
  recordLayer(basicRecords, 'basicRecords');
  const covered = basicCoverage(view, basicRecords, reviewed);
  const stations = [view.fromStationId];
  for (const [index, section] of view.normalSections.entries()) {
    const cursor = stations[index];
    const next = section?.fromStationId === cursor ? section?.toStationId
      : section?.toStationId === cursor ? section?.fromStationId : null;
    requireValue(typeof next === 'string' && next !== cursor, 'E_PATH', `view.normalSections[${index}]`,
      'Sections must form one continuous station chain');
    stations.push(next);
  }
  const runs = [];
  for (let start = 0; start < view.normalSections.length;) {
    if (covered.has(view.normalSections[start].id)) { start += 1; continue; }
    let end = start;
    while (end + 1 < view.normalSections.length && !covered.has(view.normalSections[end + 1].id)) end += 1;
    runs.push({ fromStationId: stations[start], toStationId: stations[end + 1],
      sectionIds: view.normalSections.slice(start, end + 1).map(row => row.id) });
    start = end + 1;
  }
  const total = view.normalSections.length;
  return independent({ total, covered: total - runs.reduce((sum, run) => sum + run.sectionIds.length, 0), runs });
}

export function createRecordApplication(port, reviewedFor) {
  return Object.freeze({
    read: () => port.read(),
    async add(view, command) {
      fields(command, ['id', 'layer'], ['note', 'vehicle'], 'command');
      requireValue(['basic', 'advanced'].includes(command.layer), 'E_FORMAT', 'command.layer', 'Unknown record layer');
      requireValue(command.layer !== 'basic' || command.vehicle === undefined || command.vehicle === '',
        'E_FORMAT', 'command.vehicle', 'Basic records cannot set vehicle');
      requireValue(isDateView(view) && !view.empty && view.routeAvailable &&
        (!view.physicalLineId || command.layer === 'basic') &&
        [view.fromStationId, view.toStationId].every(id => view.stations.some(row => row.id === id && row.passengerAvailable)),
      'E_PATH', 'view', 'Record requires a validated available passenger route');
      const state = port.read();
      // 只有基础层做扣除；进阶记录可以重复覆盖同一区间，用空已记录集把整段合成一条。
      const split = command.layer === 'basic'
        ? planBasicSplit(view, state.facts.basic, reviewedFor?.(networkForDateView(view)))
        : planBasicSplit(view, []);
      const serviceLineIds = view.physicalLineId ? [] : [view.serviceLineId];
      const records = split.runs.map((run, index) => {
        const id = index === 0 ? command.id : `${command.id}-${index + 1}`;
        return decodeRecord({ id, occurredOn: view.onDate, networkSnapshotId: view.snapshotId,
          fromStationId: run.fromStationId, toStationId: run.toStationId, serviceLineIds: [...serviceLineIds],
          ...(view.physicalLineId ? { physicalLineId: view.physicalLineId } : {}),
          sectionIds: [...run.sectionIds], note: command.note ?? '',
          vehicle: command.vehicle ?? '' }, 'record', command.layer);
      });
      const plan = independent({ total: split.total, covered: split.covered,
        runs: split.runs.map((run, index) => ({ id: records[index].id, ...run })) });
      // 全部连续段一次原子提交；完全覆盖时不写库，revision 与事实保持不变。
      if (records.length === 0) return { state: port.read(), plan };
      return { state: await port.replace(state.revision, { ...state.facts,
        [command.layer]: [...state.facts[command.layer], ...records] }), plan };
    },
    async addAdvanced(input) {
      // 链式进阶记录已由会话层组装（读取可用径路、注入 id 与快照）；此处只做事实校验，
      // 绝不接受调用方自报 layer，也不接受 lengthMetres 等视图字段进入事实层。
      const record = decodeRecord(input, 'record', 'advanced');
      requireValue(!record.physicalLineId, 'E_FORMAT', 'record', 'Advanced records require service paths');
      const state = port.read();
      requireValue(![...state.facts.basic, ...state.facts.advanced].some(row => row.id === record.id),
        'E_DUPLICATE', 'record.id', 'Record id already exists');
      return port.replace(state.revision, { ...state.facts, advanced: [...state.facts.advanced, record] });
    },
    async remove(layer, id) {
      requireValue(['basic', 'advanced'].includes(layer), 'E_FORMAT', 'layer', 'Unknown record layer');
      const state = port.read();
      requireValue(state.facts[layer].some(row => row.id === id), 'E_REFERENCE', 'id', 'Unknown record');
      return port.replace(state.revision, { ...state.facts, [layer]: state.facts[layer].filter(row => row.id !== id) });
    },
    async editMetadata(layer, id, patch) {
      fields(patch, [], ['note', 'vehicle', 'vehicleDetails', 'vehicleRef', 'rideDetails'], 'metadata');
      requireValue(['basic', 'advanced'].includes(layer), 'E_FORMAT', 'layer', 'Unknown record layer');
      if (layer === 'basic') {
        requireValue(!Object.hasOwn(patch, 'vehicle'),
          'E_FORMAT', 'metadata.vehicle', 'Basic record editing only allows note updates');
        requireValue(!Object.hasOwn(patch, 'vehicleDetails'),
          'E_FORMAT', 'metadata.vehicleDetails', 'Vehicle details are advanced metadata');
        requireValue(!Object.hasOwn(patch, 'vehicleRef'), 'E_FORMAT', 'metadata.vehicleRef', 'Vehicle references are advanced metadata');
        requireValue(!Object.hasOwn(patch, 'rideDetails'),
          'E_FORMAT', 'metadata.rideDetails', 'Ride details are advanced metadata');
      }
      const state = port.read();
      requireValue(state.facts[layer].some(row => row.id === id), 'E_REFERENCE', 'id', 'Unknown record');
      return port.replace(state.revision, { ...state.facts,
        [layer]: state.facts[layer].map(row => row.id === id ? { ...row, ...patch } : row) });
    }
  });
}
