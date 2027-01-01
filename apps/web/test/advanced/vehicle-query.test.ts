import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import VehicleFields from '../../src/advanced/VehicleFields.vue';
import VehicleAssociation from '../../src/advanced/VehicleAssociation.vue';
import { searchVehicles } from '../../src/advanced/vehicle-pilot-client';

vi.mock('../../src/transit-pilot', () => ({ getVehicleVersion: (cityId?: string | null) => cityId === '020' ? 'a'.repeat(64) : null }));
vi.mock('../../src/advanced/useVehicleLibrary', async () => {
  const { shallowRef, ref } = await import('vue');
  return { useVehicleLibrary: () => ({ available: true, library: shallowRef(null), state: ref('idle'), load: vi.fn() }) };
});
const version = 'a'.repeat(64);
const choice = { ref: { matchStatus: 'matched' as const, modelId: 'm', trainId: 't', carId: 'c' },
  model: '示例车型', number: 'EX001', formation: '001+002', manufacturer: '示例厂' };
const request = vi.fn();
const wrappers: ReturnType<typeof mount>[] = [];
const response = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
function fields() {
  const wrapper = mount(VehicleFields, { props: { cityId: '020', occurredOn: '2025-01-01', vehicleRef: choice.ref,
    modelValue: { model: '', number: '手填原值', formation: '' } } });
  wrappers.push(wrapper);
  return wrapper;
}
beforeEach(() => {
  vi.stubEnv('VITE_TRANSIT_PILOT', '1');
  vi.stubEnv('VITE_TRANSIT_REMOTE', '1');
  vi.useFakeTimers();
  request.mockReset();
  vi.stubGlobal('fetch', request);
});
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test('查车无需登录或许可操作，挂载即回显旧引用并保留手填', async () => {
  request.mockImplementation((url: string) => Promise.resolve(response(url.endsWith('resolve')
    ? { version, item: choice } : { version, items: [choice], truncated: false })));
  const wrapper = fields();
  await flushPromises();
  expect(wrapper.text()).toContain('EX001');
  expect(wrapper.text()).not.toContain('Cloudflare');
  expect(wrapper.text()).not.toContain('东京');
  expect(wrapper.find('input[type="checkbox"], .vehicle-query-notice').exists()).toBe(false);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.every(([, options]) => options.credentials === 'omit')).toBe(true);
  expect((wrapper.get('input[id$="-number"]').element as HTMLInputElement).value).toBe('手填原值');
  expect(wrapper.emitted('update:vehicleRef')).toBeUndefined();
  const direct = await searchVehicles({ version, date: '2025-01-01', field: 'number', query: 'EX' },
    new AbortController().signal);
  expect(direct.items).toEqual([choice]);
});

test('主动点选远程候选后回填车辆信息并更新关联', async () => {
  request.mockImplementation((url: string) => Promise.resolve(response(url.endsWith('resolve')
    ? { version, item: choice } : { version, items: [choice], truncated: false })));
  const wrapper = fields();
  await flushPromises();
  const input = wrapper.get('input[id$="-number"]');
  await input.trigger('focus');
  await input.setValue('EX');
  await vi.advanceTimersByTimeAsync(250);
  await flushPromises();
  expect(wrapper.get('[role="option"]').text()).toContain('EX001');
  await wrapper.get('[role="option"]').trigger('mousedown');
  await wrapper.get('[role="option"]').trigger('click');
  expect(wrapper.emitted('update:vehicleRef')?.at(-1)).toEqual([choice.ref]);
  expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([{ model: '示例车型', number: 'EX001', formation: '001+002' }]);
});

test('卸载取消在途查询与解析，迟到结果不再回写引用', async () => {
  const pending: { signal: AbortSignal; finish: (value: Response) => void; url: string }[] = [];
  request.mockImplementation((url: string, options: RequestInit) => new Promise<Response>(finish => {
    pending.push({ signal: options.signal as AbortSignal, finish, url });
  }));
  const wrapper = fields();
  await wrapper.get('input[id$="-number"]').trigger('focus');
  await vi.advanceTimersByTimeAsync(250);
  expect(pending.length).toBeGreaterThan(1);
  wrapper.unmount();
  wrappers.pop();
  expect(pending.every(row => row.signal.aborted)).toBe(true);
  for (const row of pending) row.finish(response(row.url.endsWith('resolve')
    ? { version, item: choice } : { version, items: [choice], truncated: false }));
  await flushPromises();
  expect(wrapper.emitted('update:vehicleRef')).toBeUndefined();
});

test('旧记录滚入可视区后直接回显车辆，无需额外确认', async () => {
  let visible!: (entries: { isIntersecting: boolean }[]) => void;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof visible) { visible = callback; }
    observe() {}
    disconnect() {}
  });
  request.mockResolvedValue(response({ version, item: choice }));
  const association = mount(VehicleAssociation, { props: { vehicleRef: choice.ref,
    cityId: '020', occurredOn: '2025-01-01', lazy: true } });
  wrappers.push(association);
  await flushPromises();
  expect(request).not.toHaveBeenCalled();
  visible([{ isIntersecting: true }]);
  await flushPromises();
  expect(request).toHaveBeenCalledTimes(1);
  expect(association.text()).toContain('EX001');
  expect(association.find('input[type="checkbox"]').exists()).toBe(false);
});

test.each(['', '1'])('普通构建和本机试点不显示远程查车说明（试点 %s）', pilot => {
  vi.stubEnv('VITE_TRANSIT_PILOT', pilot);
  vi.stubEnv('VITE_TRANSIT_REMOTE', '');
  const wrapper = mount(VehicleFields, { props: { modelValue: { model: '', number: '', formation: '' } } });
  wrappers.push(wrapper);
  expect(wrapper.find('.vehicle-query-notice').exists()).toBe(false);
  expect(wrapper.text()).not.toContain('查车会将');
  expect(wrapper.findAll('.vehicle-grid input')).toHaveLength(3);
});
