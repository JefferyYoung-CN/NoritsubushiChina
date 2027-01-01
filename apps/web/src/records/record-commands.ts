/**
 * 记录命令的纯逻辑：草稿校验、命令构造与列表摘要。
 *
 * 真实业务校验仍由 `createRecordApplication(port).add` 执行（它要求
 * `buildDateView` 产出的可用径路）；这里只做提交前的可诊断检查，避免把
 * 无效草稿送进持久化层，也保证组件不复制领域规则。
 */
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import { MAX_RECORDS_PER_LAYER } from '../../../../packages/application/records.mjs';
import type { RideDetails, VehicleDetails, VehicleRef } from '../../../../packages/application/records.mjs';
import { active } from '../../../../packages/application/validation.mjs';

export type RecordLayer = 'basic' | 'advanced';

const RECORD_COUNT_PATHS = new Set([
  'facts.basic', 'facts.advanced', 'basicRecords', 'mapping.facts.basic', 'mapping.facts.advanced',
  '$.records.basic', '$.records.advanced', '$.manifest.counts.basic', '$.manifest.counts.advanced', '$.manifest.counts.total',
]);

export function recordLimitMessage(error: unknown, operation?: string): string | undefined {
  if (typeof error !== 'object' || error === null || !('path' in error) || typeof error.path !== 'string'
    || !RECORD_COUNT_PATHS.has(error.path)) return;
  // 单条保存请求没有 records 字段，只有超限才会返回整层路径；导入仍需核对错误消息。
  const saveLimit = (operation === 'save-basic' || operation === 'save-advanced')
    && (error.path === '$.records.basic' || error.path === '$.records.advanced');
  if (!saveLimit && !('message' in error && error.message === 'Record count exceeds limit')) return;
  return `单层记录数超出上限（每层最多 ${MAX_RECORDS_PER_LAYER.toLocaleString('en-US')} 条），本次操作未生效。`;
}

export interface RecordDraft {
  readonly layer: RecordLayer;
  readonly onDate: string;
  readonly fromStationId: string;
  readonly toStationId: string;
  readonly serviceLineId: string | null;
  readonly physicalLineId?: string;
  readonly note: string;
  readonly vehicle: string;
}

export interface RecordCommand {
  readonly id: string;
  readonly layer: RecordLayer;
  readonly note: string;
  readonly vehicle: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 提交前检查；返回空数组表示可以提交。 */
export function draftProblems(draft: RecordDraft): string[] {
  const problems: string[] = [];
  if (!DATE.test(draft.onDate)) problems.push('请选择有效日期（YYYY-MM-DD）。');
  if (!['basic', 'advanced'].includes(draft.layer)) problems.push('记录层次无效。');
  if (draft.fromStationId.trim().length === 0 || draft.toStationId.trim().length === 0) {
    problems.push('请选择起点和终点。');
  } else if (draft.fromStationId === draft.toStationId && !(draft.layer === 'basic' && draft.physicalLineId)) {
    problems.push('起点与终点必须不同。');
  }
  if (!draft.physicalLineId && (draft.serviceLineId === null || draft.serviceLineId.trim().length === 0)) {
    problems.push('请选择乘车线路。');
  }
  return problems;
}

/** 生成命令；id 由调用方提供，保证重试时幂等展示同一条记录。 */
export function commandFromDraft(draft: RecordDraft, id: string): RecordCommand {
  return {
    id,
    layer: draft.layer,
    note: draft.note.trim(),
    vehicle: draft.layer === 'basic' ? '' : draft.vehicle.trim(),
  };
}

/** 新记录使用 128 位密码学安全随机标识。 */
export function newRecordId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * 记录列表展示模型。
 * 基础记录保持原语义：名称缺失时保留 id，避免伪造站名或线路名；
 * 进阶记录不向用户显示内部 id，缺失时用“未知车站/未知线路”占位。
 */
export interface RecordSummary {
  readonly vehicleDetails?: VehicleDetails;
  readonly vehicleRef?: VehicleRef;
  readonly rideDetails?: RideDetails;
  readonly id: string;
  readonly layer: RecordLayer;
  readonly onDate: string;
  readonly cityId: string | null;
  readonly endpoints: string;
  readonly lineNames: readonly string[];
  readonly note: string;
  readonly vehicle: string;
  /** 进阶记录的只读路径细节：按已存区间还原里程与途经站；基础记录没有。 */
  readonly details?: AdvancedDetails;
}

export interface AdvancedDetails {
  /** 存入区间的长度合计（米）；任一区间缺长度时保持 null，不拿部分数据冒充全程。 */
  readonly mileageMetres: number | null;
  /** 起终点之间的途经站显示名；区间顺序对不上时为空，不猜路径。 */
  readonly viaStations: readonly string[];
}

function stationNameOnDate(network: TransitNetwork, stationId: string, onDate: string): string | undefined {
  return network.names.find(row => row.stationId === stationId && active(row, onDate))?.name
    ?? network.stations.find(station => station.id === stationId)?.name;
}

/** 由有序区间还原里程与途经站：只认事实层里已经存下的 sectionIds，不重新选径。 */
function advancedDetails(network: TransitNetwork, record: RecordSummaryInput): AdvancedDetails {
  const sections = (record.sectionIds ?? [])
    .map((id) => network.sections.find((row) => row.id === id))
    .filter((row): row is NonNullable<typeof row> => Boolean(row));
  const complete = sections.length === (record.sectionIds ?? []).length && sections.length > 0;
  const mileageMetres = complete && sections.every((row) => typeof row.lengthMetres === 'number')
    ? sections.reduce((sum, row) => sum + (row.lengthMetres ?? 0), 0)
    : null;
  const viaStations: string[] = [];
  let current = record.fromStationId;
  for (const section of sections) {
    if (section.fromStationId === current) current = section.toStationId;
    else if (section.toStationId === current) current = section.fromStationId;
    else return { mileageMetres, viaStations: [] };
    if (current !== record.toStationId) {
      const name = stationNameOnDate(network, current, record.occurredOn);
      if (name) viaStations.push(name);
    }
  }
  return { mileageMetres, viaStations };
}

/** Prefer the operating city's library, including cross-city services such as GFL. */
export function resolveRecordCityId(network: TransitNetwork,
  record: Pick<RecordSummaryInput, 'serviceLineIds' | 'fromStationId' | 'toStationId'>): string | null {
  for (const serviceId of record.serviceLineIds ?? []) {
    const service = network.services.find(row => row.id === serviceId);
    const cityId = network.operators.find(row => row.id === service?.operatorId)?.cityId;
    if (cityId?.trim()) return cityId;
  }
  for (const stationId of [record.fromStationId, record.toStationId]) {
    const cityId = network.stations.find(row => row.id === stationId)?.cityId;
    if (cityId?.trim()) return cityId;
  }
  return null;
}

export function summarizeRecords(
  facts: { readonly basic: readonly RecordSummaryInput[]; readonly advanced: readonly RecordSummaryInput[] },
  network: TransitNetwork,
): RecordSummary[] {
  const physicalNames = new Map(network.lines.map(line => [line.id, line.name]));
  const serviceNames = new Map(network.services.map(service => [service.id, service.name]));
  const stationName = (id: string, layer: RecordLayer, onDate: string) =>
    stationNameOnDate(network, id, onDate) ?? (layer === 'advanced' ? '未知车站' : id);
  const lineName = (id: string, layer: RecordLayer) =>
    serviceNames.get(id) ?? (layer === 'advanced' ? '未知线路' : id);
  return (['basic', 'advanced'] as const).flatMap((layer) =>
    facts[layer].map((record) => ({
      id: record.id,
      layer,
      onDate: record.occurredOn,
      cityId: resolveRecordCityId(network, record),
      endpoints: `${stationName(record.fromStationId, layer, record.occurredOn)} → ${stationName(record.toStationId, layer, record.occurredOn)}`,
      lineNames: record.physicalLineId
        ? [physicalNames.get(record.physicalLineId) ?? (layer === 'advanced' ? '未知线路' : record.physicalLineId)]
        : (record.serviceLineIds ?? []).map(id => lineName(id, layer)),
      note: record.note,
      vehicle: record.vehicle,
      ...(record.vehicleRef ? { vehicleRef: { ...record.vehicleRef } } : {}),
      ...(record.vehicleDetails ? { vehicleDetails: { ...record.vehicleDetails } } : {}),
      ...(record.rideDetails ? { rideDetails: { ...record.rideDetails } } : {}),
      ...(layer === 'advanced' ? { details: advancedDetails(network, record) } : {}),
    })),
  );
}

export interface RecordSummaryInput {
  readonly networkSnapshotId?: string;
  readonly vehicleDetails?: VehicleDetails;
  readonly vehicleRef?: VehicleRef;
  readonly rideDetails?: RideDetails;
  readonly sectionIds?: readonly string[];
  readonly physicalLineId?: string;
  readonly id: string;
  readonly occurredOn: string;
  readonly fromStationId: string;
  readonly toStationId: string;
  readonly note: string;
  readonly vehicle: string;
  readonly serviceLineIds?: readonly string[];
}
