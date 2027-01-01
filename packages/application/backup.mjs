import { BoundaryError, canonical, day, EARLIEST_BUSINESS_DATE, fields, independent, requireValue, sha256, text } from './validation.mjs';
import { decodeFacts, decodeRecord, FARE_CURRENCIES, MAX_RECORDS_PER_LAYER, RIDE_DETAIL_KEYS } from './records.mjs';

export const BACKUP_VERSION = 'backup-package.v1';
export const REPLACEMENT_WARNING = '导入备份将清空目前设备上保存的全部记录';
export const PLAINTEXT_WARNING = '文件为明文，请妥善保管';
export const MAX_BACKUP_BYTES = 50 * 1024 * 1024;
export const MAX_RECORD_BYTES = 64 * 1024;
export const MAX_LEGACY_BACKUP_BYTES = 5 * 1024 * 1024;

export const MAX_LAYER = MAX_RECORDS_PER_LAYER;
const RECORD_ID = /^[A-Za-z0-9_-]{1,128}$/;
const RFC3339_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?Z$/;
const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const FARE_AMOUNT = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;
const MANIFEST_FIELDS = ['formatVersion', 'exportedOn', 'source', 'counts', 'checksum'];
const RECORD_REQUIRED = [
  'id', 'occurredOn', 'networkSnapshotId', 'fromStationId', 'toStationId',
  'serviceLineIds', 'sectionIds', 'note', 'vehicle',
];
const RECORD_OPTIONAL = ['physicalLineId', 'vehicleDetails', 'vehicleRef', 'rideDetails'];
const VEHICLE_REF_IDS = ['modelId', 'trainId', 'carId'];

/**
 * 读取口径按版本集中登记，新增历史兼容门只改这里：
 * - physicalLineId / vehicleDetails / vehicleRef：仅对应历史版本起允许，更早版本出现按 E_FORMAT 整份拒绝。
 * - rideDetails：phase1.user-backup.v5 已永久冻结，只允许出现在 backup-package.v1；任何历史 v1–v5 携带均按 E_FORMAT 拒绝。
 * - relaxedAdvanced：进阶记录允许同站起终点（整圈）与重复区间（续圈），自 v4 起放宽。
 */
const LEGACY_FIELD_GATES = {
  physicalLineId: 'Physical line records require backup v2',
  vehicleDetails: 'Structured vehicle details require backup v3',
  vehicleRef: 'Vehicle library references require backup v5',
  rideDetails: 'Ride details require backup-package.v1',
};
const LEGACY_VERSIONS = new Map([
  ['phase1.user-backup.v1', { physicalLineId: false, vehicleDetails: false, vehicleRef: false, rideDetails: false, relaxedAdvanced: false }],
  ['phase1.user-backup.v2', { physicalLineId: true, vehicleDetails: false, vehicleRef: false, rideDetails: false, relaxedAdvanced: false }],
  ['phase1.user-backup.v3', { physicalLineId: true, vehicleDetails: true, vehicleRef: false, rideDetails: false, relaxedAdvanced: false }],
  ['phase1.user-backup.v4', { physicalLineId: true, vehicleDetails: true, vehicleRef: false, rideDetails: false, relaxedAdvanced: true }],
  ['phase1.user-backup.v5', { physicalLineId: true, vehicleDetails: true, vehicleRef: true, rideDetails: false, relaxedAdvanced: true }],
]);

const encoder = new TextEncoder();
const tickets = new WeakMap();
const utf8Bytes = value => encoder.encode(value).length;
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// backup-package.v1 (R3/R10/R11) 要求缺/多字段定位到具体字段路径（如 $.records.advanced[0].rideDetails.trainOrigin），
// 而 manifest / counts 在对象层报错（R3/R6）；validation.mjs:fields 统一报在对象层以服务内部仓储与冻结历史 v1-v5。
function expectFieldWhitelist(value, required, optional, path) {
  requireValue(isPlainObject(value), 'E_FORMAT', path, 'Expected an object');
  for (const key of required) {
    requireValue(Object.hasOwn(value, key), 'E_FORMAT', `${path}.${key}`, `Missing field ${key}`);
  }
  for (const key of Object.keys(value)) {
    requireValue(required.includes(key) || optional.includes(key), 'E_FORMAT', `${path}.${key}`, `Unsupported field ${key}`);
  }
}

function expectExactFields(value, required, path) {
  requireValue(isPlainObject(value), 'E_FORMAT', path, 'Expected an object');
  const keys = Object.keys(value);
  requireValue(keys.length === required.length && required.every(key => Object.hasOwn(value, key)),
    'E_FORMAT', path, 'Field set mismatch');
}

function expectUtcTimestamp(value, path) {
  const match = typeof value === 'string' ? RFC3339_UTC.exec(value) : null;
  requireValue(match !== null, 'E_DATE', path, 'Expected RFC 3339 UTC timestamp');
  const [, year, month, dayNum, hour, minute, second] = match.map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, dayNum, hour, minute, second));
  requireValue(
    parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === dayNum && parsed.getUTCHours() === hour &&
      parsed.getUTCMinutes() === minute && parsed.getUTCSeconds() === second,
    'E_DATE', path, 'Invalid UTC timestamp',
  );
  return value;
}

function normalizeExportTimestamp(exportedOn) {
  if (exportedOn === undefined) return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  return expectUtcTimestamp(exportedOn, '$.manifest.exportedOn');
}

function parseJsonObject(input, path, maxBytes) {
  requireValue(typeof input === 'string' && !input.startsWith('\uFEFF'), 'E_FORMAT', path, 'Expected UTF-8 JSON text without BOM');
  requireValue(utf8Bytes(input) <= maxBytes, 'E_TOO_LARGE', path, 'Backup exceeds size limit');
  let parsed;
  try {
    parsed = JSON.parse(input);
  } catch {
    throw new BoundaryError('E_FORMAT', path, 'Invalid JSON');
  }
  requireValue(isPlainObject(parsed), 'E_FORMAT', path, 'Expected an object');
  return parsed;
}

// 独立于 records.mjs:decodeRecord 的理由：backup-package.v1 契约要求严格 id 字符集、字段级 $ JSONPath 错误定位，
// 以及单条 basic 重复 sectionIds 报 E_FORMAT（而非 legacy v4 既定测试依赖的 E_DUPLICATE）。末行再交 decodeRecord 产出标准冻结领域对象。
function validateV1Record(row, path, layer) {
  const advanced = layer === 'advanced';
  expectFieldWhitelist(row, RECORD_REQUIRED, RECORD_OPTIONAL, path);
  text(row.id, `${path}.id`, 128);
  requireValue(RECORD_ID.test(row.id), 'E_FORMAT', `${path}.id`, 'Record id must match [A-Za-z0-9_-]{1,128}');
  day(row.occurredOn, `${path}.occurredOn`, EARLIEST_BUSINESS_DATE);
  text(row.networkSnapshotId, `${path}.networkSnapshotId`);
  text(row.fromStationId, `${path}.fromStationId`);
  text(row.toStationId, `${path}.toStationId`);
  requireValue(Array.isArray(row.serviceLineIds) && row.serviceLineIds.length <= 100, 'E_FORMAT', `${path}.serviceLineIds`, 'Expected bounded array');
  row.serviceLineIds.forEach((id, index) => text(id, `${path}.serviceLineIds[${index}]`));
  requireValue(Array.isArray(row.sectionIds) && row.sectionIds.length <= 10000, 'E_FORMAT', `${path}.sectionIds`, 'Expected bounded array');
  row.sectionIds.forEach((id, index) => text(id, `${path}.sectionIds[${index}]`));
  text(row.note, `${path}.note`, 2000, true);
  text(row.vehicle, `${path}.vehicle`, 500, true);
  if (Object.hasOwn(row, 'physicalLineId')) {
    text(row.physicalLineId, `${path}.physicalLineId`);
  }
  if (Object.hasOwn(row, 'vehicleDetails')) {
    requireValue(advanced, 'E_FORMAT', `${path}.vehicleDetails`, 'Basic records cannot carry vehicleDetails');
    expectFieldWhitelist(row.vehicleDetails, ['model', 'number', 'formation'], [], `${path}.vehicleDetails`);
    for (const key of ['model', 'number', 'formation']) {
      text(row.vehicleDetails[key], `${path}.vehicleDetails.${key}`, 100, true);
    }
  }
  if (Object.hasOwn(row, 'vehicleRef')) {
    requireValue(advanced, 'E_FORMAT', `${path}.vehicleRef`, 'Basic records cannot carry vehicleRef');
    expectFieldWhitelist(row.vehicleRef, ['matchStatus'], VEHICLE_REF_IDS, `${path}.vehicleRef`);
    requireValue(['matched', 'dismissed'].includes(row.vehicleRef.matchStatus), 'E_FORMAT', `${path}.vehicleRef.matchStatus`, 'Expected matched or dismissed');
    let identified = false;
    for (const key of VEHICLE_REF_IDS) {
      const value = row.vehicleRef[key];
      if (value !== undefined && value !== null) {
        text(value, `${path}.vehicleRef.${key}`, 100, false);
        identified = true;
      }
    }
    requireValue(row.vehicleRef.matchStatus === 'matched' ? identified : !identified, 'E_FORMAT', `${path}.vehicleRef`, 'Invalid vehicleRef ids');
  }
  if (Object.hasOwn(row, 'rideDetails')) {
    requireValue(advanced, 'E_FORMAT', `${path}.rideDetails`, 'Basic records cannot carry rideDetails');
    expectFieldWhitelist(row.rideDetails, [], RIDE_DETAIL_KEYS, `${path}.rideDetails`);
    for (const key of Object.keys(row.rideDetails)) {
      if (key === 'alightingDate') {
        day(row.rideDetails.alightingDate, `${path}.rideDetails.alightingDate`, row.occurredOn);
      } else if (key === 'boardingTime' || key === 'alightingTime') {
        const time = text(row.rideDetails[key], `${path}.rideDetails.${key}`, 5, true);
        requireValue(time === '' || CLOCK_TIME.test(time), 'E_FORMAT', `${path}.rideDetails.${key}`, 'Expected 24-hour HH:MM time');
      } else if (key === 'fare') {
        const farePath = `${path}.rideDetails.fare`;
        expectFieldWhitelist(row.rideDetails.fare, ['amount', 'currency'], [], farePath);
        requireValue(typeof row.rideDetails.fare.amount === 'string' && FARE_AMOUNT.test(row.rideDetails.fare.amount),
          'E_FORMAT', `${farePath}.amount`, 'Expected non-negative decimal fare amount with up to 2 fractional digits');
        requireValue(typeof row.rideDetails.fare.currency === 'string' && FARE_CURRENCIES.includes(row.rideDetails.fare.currency),
          'E_FORMAT', `${farePath}.currency`, 'Expected fare currency in CNY, HKD, MOP');
      } else {
        text(row.rideDetails[key], `${path}.rideDetails.${key}`, 100, true);
      }
    }
  }
  requireValue(row.sectionIds.length > 0, 'E_FORMAT', `${path}.sectionIds`, 'sectionIds cannot be empty');
  requireValue(!(advanced && Object.hasOwn(row, 'physicalLineId')), 'E_FORMAT', `${path}.physicalLineId`, 'Advanced records cannot carry physicalLineId');
  requireValue(row.fromStationId !== row.toStationId || Object.hasOwn(row, 'physicalLineId') || advanced,
    'E_FORMAT', `${path}.toStationId`, 'Same-endpoint basic record requires physicalLineId');
  requireValue(Object.hasOwn(row, 'physicalLineId') ? row.serviceLineIds.length === 0 : row.serviceLineIds.length > 0,
    'E_FORMAT', `${path}.serviceLineIds`, 'physicalLineId and serviceLineIds are mutually exclusive');
  if (!advanced) {
    requireValue(new Set(row.sectionIds).size === row.sectionIds.length, 'E_FORMAT', `${path}.sectionIds`, 'Basic record sectionIds must be unique');
  }
  return decodeRecord(row, path, layer);
}

async function parseBackupPackageObject(payload) {
  const topKeys = Object.keys(payload).sort();
  requireValue(topKeys.length === 2 && topKeys[0] === 'manifest' && topKeys[1] === 'records',
    'E_FORMAT', '$', 'Top-level must contain exactly manifest and records');
  const { manifest, records: rawRecords } = payload;
  requireValue(isPlainObject(manifest) && manifest.formatVersion === BACKUP_VERSION,
    'E_SCHEMA', '$.manifest.formatVersion', `Only ${BACKUP_VERSION} is supported`);
  expectExactFields(manifest, MANIFEST_FIELDS, '$.manifest');
  expectUtcTimestamp(manifest.exportedOn, '$.manifest.exportedOn');
  requireValue(manifest.source === 'server' || manifest.source === 'local', 'E_FORMAT', '$.manifest.source', 'source must be server or local');
  expectExactFields(manifest.counts, ['basic', 'advanced', 'total'], '$.manifest.counts');
  for (const key of ['basic', 'advanced', 'total']) {
    const count = manifest.counts[key];
    const maximum = key === 'total' ? MAX_LAYER * 2 : MAX_LAYER;
    requireValue(Number.isInteger(count) && count >= 0, 'E_FORMAT', `$.manifest.counts.${key}`, 'Invalid count');
    requireValue(count <= maximum, 'E_FORMAT', `$.manifest.counts.${key}`, 'Record count exceeds limit');
  }
  requireValue(manifest.counts.total === manifest.counts.basic + manifest.counts.advanced, 'E_FORMAT', '$.manifest.counts.total', 'Total count mismatch');
  requireValue(typeof manifest.checksum === 'string' && /^[0-9a-f]{64}$/.test(manifest.checksum), 'E_FORMAT', '$.manifest.checksum', 'Invalid checksum format');
  const { checksum, ...manifestRest } = manifest;
  requireValue(checksum === await sha256(canonical({ manifest: manifestRest, records: rawRecords })), 'E_CHECKSUM', '$.manifest.checksum', 'Backup digest differs');

  requireValue(isPlainObject(rawRecords), 'E_FORMAT', '$.records', 'Expected records object');
  const layers = Object.keys(rawRecords).sort();
  requireValue(layers.length === 2 && layers[0] === 'advanced' && layers[1] === 'basic', 'E_FORMAT', '$.records', 'Expected basic and advanced arrays');
  // 规则按 R1–R13 顺序执行（R8 先于 R9）：先校验两层 records 数组与条数上限，再核对 manifest.counts。
  for (const layer of ['basic', 'advanced']) {
    requireValue(Array.isArray(rawRecords[layer]), 'E_FORMAT', `$.records.${layer}`, 'Expected a record array');
    requireValue(rawRecords[layer].length <= MAX_LAYER, 'E_FORMAT', `$.records.${layer}`, 'Record count exceeds limit');
  }
  for (const layer of ['basic', 'advanced']) {
    requireValue(manifest.counts[layer] === rawRecords[layer].length, 'E_FORMAT', `$.manifest.counts.${layer}`, 'Count does not match records length');
  }
  requireValue(manifest.counts.total === rawRecords.basic.length + rawRecords.advanced.length, 'E_FORMAT', '$.manifest.counts.total', 'Total count mismatch');

  const decoded = {
    basic: rawRecords.basic.map((row, index) => validateV1Record(row, `$.records.basic[${index}]`, 'basic')),
    advanced: rawRecords.advanced.map((row, index) => validateV1Record(row, `$.records.advanced[${index}]`, 'advanced')),
  };
  const seen = new Set();
  for (const layer of ['basic', 'advanced']) {
    rawRecords[layer].forEach((row, index) => {
      requireValue(!seen.has(row.id), 'E_DUPLICATE', `$.records.${layer}[${index}].id`, 'Duplicate id in backup');
      seen.add(row.id);
    });
  }
  for (const layer of ['basic', 'advanced']) {
    rawRecords[layer].forEach((row, index) => {
      requireValue(utf8Bytes(JSON.stringify(row)) <= MAX_RECORD_BYTES, 'E_TOO_LARGE', `$.records.${layer}[${index}]`, 'Record exceeds 64 KiB limit');
    });
  }
  return independent({ manifest, records: decoded });
}

async function decodeLegacyBackupObject(backup, byteLength) {
  // 版本判断先于字段、摘要与记录校验：未知版本即使其余内容也坏，也只报版本不支持。
  const rules = LEGACY_VERSIONS.get(backup.formatVersion);
  requireValue(rules !== undefined, 'E_SCHEMA', 'backup.formatVersion', 'Unsupported backup version');
  requireValue(byteLength <= MAX_LEGACY_BACKUP_BYTES, 'E_TOO_LARGE', 'backup', 'Legacy backup exceeds 5 MiB limit');
  fields(backup, ['formatVersion', 'exportedOn', 'facts', 'sha256'], [], 'backup');
  const exportedOn = day(backup.exportedOn, 'backup.exportedOn');
  const { sha256: digest, ...payload } = backup;
  requireValue(digest === await sha256(canonical(payload)), 'E_CHECKSUM', 'backup.sha256', 'Backup digest differs');
  // 字段门先于记录校验：旧版本里带新字段时给出「需要更高版本」而不是笼统的未知字段，可诊断。
  for (const [key, message] of Object.entries(LEGACY_FIELD_GATES)) {
    if (rules[key]) continue;
    requireValue(['basic', 'advanced'].every(layer => Array.isArray(backup.facts?.[layer]) &&
      backup.facts[layer].every(row => row && !Object.hasOwn(row, key))),
    'E_FORMAT', 'backup.facts', message);
  }
  const facts = decodeFacts(backup.facts);
  if (!rules.relaxedAdvanced) {
    // v1–v3 是整圈/续圈规则发布前的口径：进阶记录必须起点≠终点且 sectionIds 不重复。
    requireValue(facts.advanced.every(row => row.fromStationId !== row.toStationId &&
      new Set(row.sectionIds).size === row.sectionIds.length),
    'E_FORMAT', 'backup.facts.advanced', 'Same-station or repeated-section advanced records require backup v4');
  }
  return { formatVersion: backup.formatVersion, exportedOn, facts };
}

export async function encodeBackup(facts, exportedOn) {
  const timestamp = normalizeExportTimestamp(exportedOn);
  const decoded = decodeFacts(facts);
  for (const layer of ['basic', 'advanced']) {
    decoded[layer].forEach((row, index) => {
      requireValue(RECORD_ID.test(row.id), 'E_FORMAT', `$.records.${layer}[${index}].id`, 'Record id must match [A-Za-z0-9_-]{1,128}');
      requireValue(utf8Bytes(JSON.stringify(row)) <= MAX_RECORD_BYTES, 'E_TOO_LARGE', `$.records.${layer}[${index}]`, 'Record exceeds 64 KiB limit');
    });
  }
  const manifestRest = {
    formatVersion: BACKUP_VERSION,
    exportedOn: timestamp,
    source: 'local',
    counts: { basic: decoded.basic.length, advanced: decoded.advanced.length, total: decoded.basic.length + decoded.advanced.length },
  };
  const checksum = await sha256(canonical({ manifest: manifestRest, records: decoded }));
  const result = canonical({ manifest: { ...manifestRest, checksum }, records: decoded });
  requireValue(utf8Bytes(result) <= MAX_BACKUP_BYTES, 'E_TOO_LARGE', '$', 'Backup exceeds 50 MiB limit');
  return result;
}

export async function parseBackupPackageV1(input) {
  return parseBackupPackageObject(parseJsonObject(input, '$', MAX_BACKUP_BYTES));
}

async function convertLegacyObject(parsed, byteLength, exportedOn) {
  const legacy = await decodeLegacyBackupObject(parsed, byteLength);
  return encodeBackup(legacy.facts, exportedOn ?? `${legacy.exportedOn}T00:00:00Z`);
}

export async function convertLegacyBackup(input, exportedOn) {
  const parsed = parseJsonObject(input, 'backup', MAX_BACKUP_BYTES);
  return convertLegacyObject(parsed, utf8Bytes(input), exportedOn);
}

export async function decodeBackup(input) {
  const parsed = parseJsonObject(input, '$', MAX_BACKUP_BYTES);
  if (Object.hasOwn(parsed, 'manifest') || Object.hasOwn(parsed, 'records')) {
    return (await parseBackupPackageObject(parsed)).records;
  }
  if (Object.hasOwn(parsed, 'formatVersion')) {
    // 历史 v1–v5 经无损转换统一进入 backup-package.v1 校验，使 R1–R13（含 id 字符集与单条 64 KiB 上限）同样生效。
    const converted = await convertLegacyObject(parsed, utf8Bytes(input));
    return (await parseBackupPackageV1(converted)).records;
  }
  throw new BoundaryError('E_FORMAT', '$', 'Expected backup-package.v1 {manifest, records}');
}

export async function prepareImport(port, input) {
  // Capture before asynchronous validation so changes while parsing cannot be
  // silently replaced after the user has reviewed a stale record count.
  const state = port.read();
  const facts = await decodeBackup(input);
  const preview = independent({
    warning: REPLACEMENT_WARNING,
    existingRecords: state.facts.basic.length + state.facts.advanced.length,
    incomingRecords: facts.basic.length + facts.advanced.length,
    expectedRevision: state.revision,
  });
  tickets.set(preview, { port, facts, revision: state.revision });
  return preview;
}

export async function finishImport(port, preview, confirmed, options = {}) {
  const ticket = tickets.get(preview);
  requireValue(ticket?.port === port && typeof confirmed === 'boolean', 'E_IMPORT', 'preview', 'Import requires a current scoped preview and explicit decision');
  tickets.delete(preview);
  if (!confirmed) return { status: 'cancelled', state: port.read() };
  return { status: 'imported', state: await port.replace(ticket.revision, ticket.facts, { ...options, forceRecalculate: true }) };
}
