import { ref } from 'vue';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { decodeVehicleLibrary } from '../../../../packages/application/vehicle-library.mjs';
import { sha256 } from '../../../../packages/application/validation.mjs';
import { useVehicleLibrary } from '../../src/advanced/useVehicleLibrary';

const train = { id: 'train', formation: '11+12', validFrom: '2020-01-01', validTo: '2022-02-01',
  cars: [{ id: 'car', number: 'A11' }] };
const changed = { ...train, formation: '021+022', validFrom: '2022-02-01', validTo: null,
  cars: [{ id: 'car', number: 'B021' }] };
const fixture = JSON.stringify({
  schemaVersion: 'noritsubushi.vehicle-library.v1', city: '示例', asOf: '2025-01-01', source: '示例',
  models: [{ id: 'model', name: 'X1型', manufacturer: '示例厂', trains: [train, changed] }],
});
const asset = vi.hoisted(() => ({ url: 'test.json', sha256: '' }));
const beijingAsset = vi.hoisted(() => ({ url: 'beijing.json', sha256: '' }));
vi.mock('../../.generated/input-asset', () => ({ vehicleAssets: { '020': asset, '010': beijingAsset } }));
beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  asset.sha256 = await sha256(fixture);
});
afterEach(() => vi.unstubAllGlobals());

test('按日期切换号码，保留身份，允许部分引用且拒绝矛盾引用', async () => {
  const library = await decodeVehicleLibrary(fixture, asset.sha256);
  expect(library.suggest('2019-12-31', 'model', '')).toEqual([]);
  const [choice] = library.suggest('2022-01-31', 'number', 'ｘ１ a11');
  expect(choice.number).toBe('A11');
  const date = '2022-02-01';
  expect(library.suggest(date, 'number', 'A11')).toEqual([]);
  expect(library.suggest(date, 'number', 'B021')[0].ref).toEqual(choice.ref);
  expect(library.resolve(date, { ...choice.ref, trainId: null, modelId: null })?.number).toBe('B021');
  expect(library.resolve(date, { ...choice.ref, trainId: 'other' })).toBeNull();
  expect(library.resolve(date, { ...choice.ref, carId: 'missing' })).toBeNull();
  expect(library.resolve(date, { ...choice.ref, carId: null })?.formation).toBe('021+022');
  expect(library.resolve(date, { ...choice.ref, carId: null, trainId: null })?.model).toBe('X1型');
});

test('三个输入框只返回对应级别，完整车号优先，同编组优先但可以改选', async () => {
  const data = JSON.parse(fixture);
  data.models[0].trains.push({ ...changed, id: 'other', formation: '003+004', cars: [
    { id: 'other-1', number: 'B02' }, { id: 'other-2', number: 'B022' },
  ] });
  const raw = JSON.stringify(data);
  const library = await decodeVehicleLibrary(raw, await sha256(raw));
  const date = '2023-10-01';
  const [model] = library.suggest(date, 'model', 'ｘ１');
  expect(model.ref).toMatchObject({ modelId: 'model', trainId: null, carId: null });
  const [formation] = library.suggest(date, 'formation', '００３＋');
  expect(formation.ref).toMatchObject({ trainId: 'other', carId: null });
  expect(library.suggest(date, 'number', 'ｂ０２', formation.ref).map(c => c.number))
    .toEqual(['B02', 'B022', 'B021']);
  expect(library.suggest(date, 'number', '003+004')).toEqual([]);
  expect(library.suggest(date, 'formation', 'B02')).toEqual([]);
  expect(library.suggest(date, 'number', '')).toHaveLength(3);
  expect(library.suggest('', 'number', 'B')).toEqual([]);
});

test('拒绝校验失败、非法日期、重叠身份和未知字段', async () => {
  await expect(decodeVehicleLibrary(fixture + ' ', asset.sha256)).rejects.toMatchObject({ code: 'E_CHECKSUM' });
  for (const invalid of [
    fixture.replace('2020-01-01', '2020-02-30'),
    fixture.replace('2022-02-01', '2022-02-02'),
    fixture.replace('"city"', '"extra":1,"city"'),
  ]) {
    await expect(decodeVehicleLibrary(invalid, await sha256(invalid))).rejects.toThrow();
  }
});

test('按需读取，多个视图共享请求，校验失败可以重试', async () => {
  const request = vi.fn().mockResolvedValueOnce(new Response('invalid')).mockResolvedValueOnce(new Response(fixture));
  vi.stubGlobal('fetch', request);
  const first = useVehicleLibrary('020'), second = useVehicleLibrary('020');
  expect(request).not.toHaveBeenCalled();
  await Promise.all([first.load(), second.load()]);
  expect(request).toHaveBeenCalledTimes(1);
  expect(first.state.value).toBe('error');
  await second.load();
  expect(first.state.value).toBe('ready');
  expect(first.library.value?.city).toBe('示例');
  await first.load();
  expect(request).toHaveBeenCalledTimes(2);
});


test('city libraries load lazily and remain isolated when car numbers collide', async () => {
  const raw = JSON.stringify({ ...JSON.parse(fixture), city: 'Beijing',
    models: [{ ...JSON.parse(fixture).models[0], name: 'Beijing X1' }] });
  beijingAsset.sha256 = await sha256(raw);
  vi.resetModules();
  const { useVehicleLibrary } = await import('../../src/advanced/useVehicleLibrary');
  const request = vi.fn((url: string) => Promise.resolve(new Response(url.endsWith('beijing.json') ? raw : fixture)));
  vi.stubGlobal('fetch', request);
  const city = ref<string | null>('020');
  const view = useVehicleLibrary(city);
  await view.load();
  request.mockClear();
  const guangzhou = view.library.value;
  expect(guangzhou?.suggest('2023-01-01', 'number', 'B021')[0].model).toBe(JSON.parse(fixture).models[0].name);
  city.value = '010';
  expect(view.available.value).toBe(true);
  expect(view.library.value).toBeNull();
  expect(request).not.toHaveBeenCalled();
  await view.load();
  expect(request.mock.calls[0][0]).toBe('/beijing.json');
  expect(view.library.value?.suggest('2023-01-01', 'number', 'B021')[0].model).toBe('Beijing X1');
  city.value = '0757';
  expect(view.available.value).toBe(false);
  expect(view.library.value).toBeNull();
  await view.load();
  city.value = null;
  expect(view.available.value).toBe(false);
  city.value = '020';
  expect(view.library.value).toBe(guangzhou);
  expect(request).toHaveBeenCalledTimes(1);
});
