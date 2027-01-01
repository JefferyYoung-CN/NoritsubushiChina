import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import VehicleFields from '../../src/advanced/VehicleFields.vue';
import VehicleAssociation from '../../src/advanced/VehicleAssociation.vue';
import { resolveVehicle, searchVehicles } from '../../src/advanced/vehicle-pilot-client';
import type { VehicleChoice } from '../../src/advanced/useVehicleLibrary';

const version = 'a'.repeat(64);
vi.mock('../../src/transit-pilot', () => ({ getVehicleVersion: (cityId?: string | null) => cityId === '020' ? 'a'.repeat(64) : cityId === '010' ? 'b'.repeat(64) : null }));
const local = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('../../src/advanced/useVehicleLibrary', async () => {
  const { shallowRef, ref } = await import('vue');
  return { useVehicleLibrary: () => ({ available: true, library: shallowRef(null), state: ref('idle'), load: local.load }) };
});
const choice: VehicleChoice = { ref: { matchStatus: 'matched', modelId: 'example-model',
  trainId: 'example-train', carId: 'example-car' }, model: '示例车型', formation: '001+002', number: 'EX001', manufacturer: '示例厂' };
const details = { model: '', formation: '', number: '' };
const request = vi.fn();
const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const results = (items = [choice], truncated = false) => ({ version, items, truncated });
const wrappers: ReturnType<typeof mount>[] = [];
test('历史关联滚动到可视区后查询，卸载清理观察器', async () => {
  const observers: { callback: (entries: { isIntersecting: boolean }[]) => void; disconnect: ReturnType<typeof vi.fn> }[] = [];
  vi.stubGlobal('IntersectionObserver', class {
    disconnect = vi.fn();
    constructor(public callback: (entries: { isIntersecting: boolean }[]) => void) { observers.push(this); }
    observe = vi.fn();
  });
  request.mockImplementation(() => Promise.resolve(response({ version, item: choice })));
  for (let index = 0; index < 3; index++) wrappers.push(mount(VehicleAssociation,
    { props: { vehicleRef: choice.ref, cityId: '020', occurredOn: '2025-01-01', lazy: true } }));
  await flushPromises();
  expect(request).not.toHaveBeenCalled();
  observers[0]!.callback([{ isIntersecting: false }]);
  await flushPromises();
  expect(request).not.toHaveBeenCalled();
  observers[0]!.callback([{ isIntersecting: true }]);
  await flushPromises();
  expect(request).toHaveBeenCalledTimes(1);
  expect(wrappers[0]!.text()).toContain('EX001');
  observers[1]!.callback([{ isIntersecting: true }]);
  await flushPromises();
  expect(request).toHaveBeenCalledTimes(2);
  wrappers.splice(0).forEach(wrapper => wrapper.unmount());
  expect(observers.every(observer => observer.disconnect.mock.calls.length > 0)).toBe(true);
});

test('无观察器的历史条目及编辑表单立即读取关联', async () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  request.mockImplementation(() => Promise.resolve(response({ version, item: choice })));
  wrappers.push(mount(VehicleAssociation, { props: { vehicleRef: choice.ref, cityId: '020', occurredOn: '2025-01-01', lazy: true } }));
  wrappers.push(mount(VehicleAssociation, { props: { vehicleRef: choice.ref, cityId: '020', occurredOn: '2025-01-01' } }));
  await flushPromises();
  expect(request).toHaveBeenCalledTimes(2);
});
function fields(props: Record<string, unknown> = {}) {
  const wrapper = mount(VehicleFields, { props: { modelValue: details, cityId: '020', occurredOn: '2025-01-01', ...props } });
  wrappers.push(wrapper);
  return wrapper;
}
async function debounce() { await vi.advanceTimersByTimeAsync(250); await flushPromises(); }
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('VITE_TRANSIT_PILOT', '1');
  vi.stubGlobal('fetch', request);
  request.mockReset();
  local.load.mockClear();
});
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount());
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('试点输入防抖，仅主动选择才写入引用并回填，不读取静态车辆库', async () => {
  request.mockResolvedValue(response(results()));
  const wrapper = fields();
  const input = wrapper.get('input[id$="-number"]');
  await input.trigger('focus');
  await input.setValue('E');
  await input.setValue('EX');
  expect(request).not.toHaveBeenCalled();
  await debounce();
  expect(request).toHaveBeenCalledTimes(1);
  const [url, options] = request.mock.calls[0];
  expect(url).toBe('/internal/transit/vehicles/search');
  expect(options).toMatchObject({ method: 'POST', credentials: 'omit', cache: 'no-store' });
  expect(JSON.parse(options.body)).toEqual({ version, date: '2025-01-01', field: 'number', query: 'EX' });
  expect(wrapper.emitted('update:vehicleRef')).toBeUndefined();
  await wrapper.get('[role="option"]').trigger('click');
  expect(wrapper.emitted('update:vehicleRef')).toEqual([[choice.ref]]);
  expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([{ number: 'EX001', model: '示例车型', formation: '001+002' }]);
  expect(local.load).not.toHaveBeenCalled();
});

test('新查询取消旧请求，较迟完成的旧结果不会替换候选', async () => {
  let finishOld!: (value: Response) => void;
  request.mockImplementationOnce(() => new Promise<Response>(resolve => { finishOld = resolve; }))
    .mockResolvedValueOnce(response(results([{ ...choice, number: 'EX002' }], true)));
  const wrapper = fields();
  const input = wrapper.get('input[id$="-number"]');
  await input.trigger('focus');
  await input.setValue('OLD');
  await debounce();
  const oldSignal: AbortSignal = request.mock.calls[0][1].signal;
  await input.setValue('EX');
  expect(oldSignal.aborted).toBe(true);
  await debounce();
  expect(wrapper.get('[role="option"]').text()).toContain('EX002');
  expect(wrapper.text()).toContain('前 20 个候选');
  finishOld(response(results([{ ...choice, number: 'OLD' }])));
  await flushPromises();
  expect(wrapper.get('[role="option"]').text()).toContain('EX002');
});

test('响应版本不符显示错误，重试后空结果可继续手填', async () => {
  request.mockResolvedValueOnce(response({ ...results(), version: 'b'.repeat(64) }))
    .mockResolvedValueOnce(response(results([])));
  const wrapper = fields();
  const input = wrapper.get('input[id$="-number"]');
  await input.trigger('focus');
  await input.setValue('自行填写');
  await debounce();
  expect(wrapper.find('[role="option"]').exists()).toBe(false);
  expect(wrapper.text()).toContain('车辆库加载失败');
  await wrapper.findAll('button').find(button => button.text() === '重试车辆库加载')!.trigger('click');
  await flushPromises();
  expect(wrapper.text()).toContain('没有找到该日期可选的车辆');
  expect((input.element as HTMLInputElement).value).toBe('自行填写');
  expect(wrapper.emitted('update:vehicleRef')).toBeUndefined();
});

test('车辆关联按乘车日回查，日期变化保留 ID，失败可重试', async () => {
  request.mockResolvedValueOnce(response({ version, item: choice }))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(response({ version, item: { ...choice, number: 'EX101' } }));
  const wrapper = mount(VehicleAssociation, { props: { vehicleRef: choice.ref, cityId: '020', occurredOn: '2021-01-01' } });
  wrappers.push(wrapper);
  await flushPromises();
  expect(wrapper.text()).toContain('EX001');
  await wrapper.setProps({ occurredOn: '2022-01-01' });
  await flushPromises();
  expect(wrapper.text()).toContain('已保存的关联会保留');
  await wrapper.get('button').trigger('click');
  await flushPromises();
  expect(wrapper.text()).toContain('EX101');
  expect(JSON.parse(request.mock.calls[2][1].body)).toEqual({ version, date: '2022-01-01', ref: choice.ref });
  expect(wrapper.emitted('update:vehicleRef')).toBeUndefined();
});

test('查询超时进入可重试状态，移除组件后取消请求', async () => {
  request.mockImplementation((_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  const wrapper = fields();
  await wrapper.get('input[id$="-number"]').trigger('focus');
  await debounce();
  await vi.advanceTimersByTimeAsync(15_000);
  await flushPromises();
  expect(wrapper.text()).toContain('车辆库加载失败');
  await wrapper.findAll('button').find(button => button.text() === '重试车辆库加载')!.trigger('click');
  const signal: AbortSignal = request.mock.calls.at(-1)![1].signal;
  wrapper.unmount();
  wrappers.pop();
  expect(signal.aborted).toBe(true);
});

test('拒绝超量候选、无身份候选和与已存引用不符的解析结果', async () => {
  const input = { version, date: '2025-01-01', field: 'number' as const, query: 'EX' };
  const signal = new AbortController().signal;
  request.mockResolvedValueOnce(response(results(Array.from({ length: 21 }, () => choice))))
    .mockResolvedValueOnce(response(results([{ ...choice, ref: { matchStatus: 'matched', modelId: null, trainId: null, carId: null } }])))
    .mockResolvedValueOnce(response({ version, item: { ...choice, ref: { ...choice.ref, carId: 'other' } } }));
  await expect(searchVehicles(input, signal)).rejects.toThrow();
  await expect(searchVehicles(input, signal)).rejects.toThrow();
  await expect(resolveVehicle({ version, date: input.date, ref: choice.ref }, signal)).rejects.toThrow();
});


test('switching cities cancels old searches and missing libraries preserve the saved reference', async () => {
  let finishOld!: (value: Response) => void;
  request.mockImplementationOnce(() => new Promise<Response>(resolve => { finishOld = resolve; }))
    .mockResolvedValueOnce(response({ version: 'b'.repeat(64), items: [{ ...choice, model: 'Beijing' }], truncated: false }));
  const wrapper = fields();
  await wrapper.get('input[id$="-number"]').trigger('focus');
  await debounce();
  const oldSignal = request.mock.calls[0][1].signal as AbortSignal;
  await wrapper.setProps({ cityId: '010' });
  expect(oldSignal.aborted).toBe(true);
  await debounce();
  expect(JSON.parse(request.mock.calls[1][1].body).version).toBe('b'.repeat(64));
  expect(wrapper.get('[role="option"]').text()).toContain('Beijing');
  finishOld(response(results()));
  await flushPromises();
  expect(wrapper.get('[role="option"]').text()).toContain('Beijing');
  await wrapper.setProps({ cityId: '0757', vehicleRef: choice.ref });
  await flushPromises();
  expect(wrapper.find('[role="combobox"]').exists()).toBe(false);
  expect(wrapper.findAll('.vehicle-grid input')).toHaveLength(3);
  expect(wrapper.findComponent(VehicleAssociation).props('vehicleRef')).toEqual(choice.ref);
  expect(wrapper.emitted('update:vehicleRef')).toBeUndefined();
  expect(request).toHaveBeenCalledTimes(2);
});
