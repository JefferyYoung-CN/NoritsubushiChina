import type { VehicleDetails, VehicleRef } from '../../../../packages/application/records.mjs';
import type { VehicleChoice } from '../../../../packages/application/vehicle-library.mjs';

type Row = Record<string, unknown>;
function object(value: unknown, keys: readonly string[]): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== keys.length || !keys.every(key => key in value)) {
    throw new Error('车辆查询响应格式不正确');
  }
  return value as Row;
}
function text(value: unknown): string {
  if (typeof value !== 'string' || value.length > 100) throw new Error('车辆查询响应格式不正确');
  return value;
}
function choice(value: unknown): VehicleChoice {
  const row = object(value, ['ref', 'model', 'manufacturer', 'formation', 'number']);
  const ref = object(row.ref, ['matchStatus', 'modelId', 'trainId', 'carId']);
  if (ref.matchStatus !== 'matched') throw new Error('车辆查询响应格式不正确');
  const identifier = (value: unknown) => {
    if (value === null) return null;
    const id = text(value);
    if (!id) throw new Error('车辆查询响应缺少车辆身份');
    return id;
  };
  const checked = { matchStatus: 'matched' as const, modelId: identifier(ref.modelId),
    trainId: identifier(ref.trainId), carId: identifier(ref.carId) };
  if (![checked.modelId, checked.trainId, checked.carId].some(Boolean)) {
    throw new Error('车辆查询响应缺少车辆身份');
  }
  return Object.freeze({ ref: Object.freeze(checked), model: text(row.model),
    manufacturer: text(row.manufacturer), formation: text(row.formation), number: text(row.number) });
}

async function post(path: string, body: unknown, signal: AbortSignal): Promise<unknown> {
  const response = await fetch('/internal/transit/vehicles/' + path, {
    method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error('车辆查询暂时无法完成');
  return response.json();
}
function versionMatches(value: unknown, version: string) {
  if (value !== version || !/^[a-f0-9]{64}$/.test(version)) throw new Error('车辆数据版本不一致');
}

export async function searchVehicles(input: { version: string; date: string; field: keyof VehicleDetails;
  query: string; selected?: VehicleRef }, signal: AbortSignal) {
  const row = object(await post('search', input, signal), ['version', 'items', 'truncated']);
  versionMatches(row.version, input.version);
  if (!Array.isArray(row.items) || row.items.length > 20 || typeof row.truncated !== 'boolean') {
    throw new Error('车辆查询响应格式不正确');
  }
  return Object.freeze({ items: Object.freeze(row.items.map(choice)), truncated: row.truncated });
}

export async function resolveVehicle(input: { version: string; date: string; ref: VehicleRef }, signal: AbortSignal) {
  const row = object(await post('resolve', input, signal), ['version', 'item']);
  versionMatches(row.version, input.version);
  const item = row.item === null ? null : choice(row.item);
  if (item && (['modelId', 'trainId', 'carId'] as const)
    .some(key => input.ref[key] !== null && input.ref[key] !== item.ref[key])) {
    throw new Error('车辆查询响应与已保存关联不一致');
  }
  return item;
}
