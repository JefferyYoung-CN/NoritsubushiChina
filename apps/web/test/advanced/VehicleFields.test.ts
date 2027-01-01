import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { ref, shallowRef } from 'vue';
import VehicleFields from '../../src/advanced/VehicleFields.vue';
import VehicleAssociation from '../../src/advanced/VehicleAssociation.vue';
import type { VehicleDetails, VehicleRef } from '../../../../packages/application/records.mjs';
import type { VehicleChoice } from '../../src/advanced/useVehicleLibrary';

const mock = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));
vi.mock('../../src/advanced/useVehicleLibrary', () => ({ useVehicleLibrary: () => mock.context }));
const modelRef: VehicleRef = { matchStatus: 'matched', modelId: 'model', trainId: null, carId: null };
const trainRef: VehicleRef = { ...modelRef, trainId: 'train' };
const carRef: VehicleRef = { ...trainRef, carId: 'car' };
const dismissed: VehicleRef = { matchStatus: 'dismissed', modelId: null, trainId: null, carId: null };
const details = { model: '手填车型', number: '手填车号', formation: '手填编成' };
const ON = '2025-01-01';
const choices: VehicleChoice[] = [
  { ref: modelRef, model: '示例车型', manufacturer: '示例厂', formation: '', number: '' },
  { ref: trainRef, model: '示例车型', manufacturer: '示例厂', formation: '001+002', number: '' },
  { ref: carRef, model: '示例车型', manufacturer: '示例厂', formation: '001+002', number: 'EX001' },
];
const implementation = (_on: string, key: keyof VehicleDetails, q: string): readonly VehicleChoice[] =>
  choices.filter(c => key === 'number' ? Boolean(c.number)
    : key === 'formation' ? Boolean(c.formation) && !c.number : !c.formation)
    .filter(c => c[key].toLowerCase().includes(q.toLowerCase()));
const suggest = vi.fn(implementation);
const load = vi.fn(async () => {});
const resolve = vi.fn((_on: string, r: VehicleRef) => choices.find(c =>
  JSON.stringify(c.ref) === JSON.stringify(r)) ?? null);
const library = shallowRef({ city: '示例市', asOf: ON, suggest, resolve });
const state = ref<'idle' | 'loading' | 'ready' | 'error'>('ready');
const wrappers: ReturnType<typeof mount>[] = [];
function setup(props: Record<string, unknown> = {}) {
  const wrapper = mount(VehicleFields, { props: {
    modelValue: { ...details }, occurredOn: ON, ...props,
    'onUpdate:modelValue': (value: VehicleDetails) => { void wrapper.setProps({ modelValue: value }); },
    'onUpdate:vehicleRef': (value: VehicleRef) => { void wrapper.setProps({ vehicleRef: value }); },
  } });
  wrappers.push(wrapper);
  return wrapper;
}
function button(wrapper: ReturnType<typeof mount>, name: string) {
  return wrapper.findAll('button').find(b => b.text() === name)!;
}
beforeEach(() => {
  load.mockClear(); suggest.mockReset(); suggest.mockImplementation(implementation); resolve.mockClear();
  state.value = 'ready';
  library.value = { city: '示例市', asOf: ON, suggest, resolve };
  mock.context = { available: true, library, state, load };
});
afterEach(() => wrappers.splice(0).forEach(w => w.unmount()));

test.each([
  ['model', '示例', modelRef, { ...details, model: '示例车型' }],
  ['number', 'EX', carRef, { number: 'EX001', model: '示例车型', formation: '001+002' }],
  ['formation', '001', trainRef, { ...details, model: '示例车型', formation: '001+002' }],
] as const)('%s 框选择后只回填候选提供的字段，仍可手改', async (key, query, expected, filled) => {
  const wrapper = setup();
  expect(wrapper.text()).not.toContain('从车辆库选择');
  expect(load).not.toHaveBeenCalled();
  const input = wrapper.get(`input[id$="-${key}"]`);
  await input.trigger('focus');
  expect(load).toHaveBeenCalledTimes(1);
  await input.setValue(query);
  expect(wrapper.emitted('update:vehicleRef')).toBeUndefined();
  await wrapper.get('[role="option"]').trigger('click');
  expect(wrapper.emitted('update:vehicleRef')?.at(-1)).toEqual([expected]);
  expect(wrapper.emitted('update:modelValue')).toEqual([[{ ...details, [key]: query }], [filled]]);
  expect(wrapper.findAll('.vehicle-grid input').map(i => (i.element as HTMLInputElement).value))
    .toEqual([filled.number, filled.model, filled.formation]);
  expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
  await input.setValue('手动修改');
  await input.trigger('focusout');
  expect((input.element as HTMLInputElement).value).toBe('手动修改');
  expect(wrapper.emitted('update:vehicleRef')).toEqual([[expected]]);
  expect(wrapper.text()).toContain('已选车辆');
});

test('车辆组默认折叠，有内容时展开，清空最后一项保持展开', async () => {
  const empty = { model: '', number: '', formation: '' };
  const wrapper = setup({ modelValue: empty });
  const group = wrapper.get<HTMLDetailsElement>('details.ride-group');
  expect(group.element.open).toBe(false);
  expect(group.get('summary').text()).toBe('车辆信息 已填 0/3 项');
  expect(group.get('[data-ride-group="vehicle"] legend.sr-only').text()).toBe('车辆信息');
  await wrapper.setProps({ modelValue: { ...empty, formation: '001+002', number: ' ' } });
  expect(group.element.open).toBe(true);
  expect(group.get('summary').text()).toBe('车辆信息 已填 1/3 项');
  await wrapper.get('input[id$="-formation"]').setValue('');
  expect(group.get('summary').text()).toBe('车辆信息 已填 0/3 项');
  expect(group.element.open).toBe(true);
});

test('键盘确认和输入法回车分开处理，关联信息显示在车辆卡片，手填框占位符留空', async () => {
  const wrapper = setup({ modelValue: { model: '', number: '', formation: '' } });
  await wrapper.get('summary').trigger('click');
  const fields = wrapper.findAll('.vehicle-grid input');
  expect(fields.map(field => field.attributes('placeholder'))).toEqual(['', '', '']);
  for (const field of fields) expect(field.attributes('aria-describedby')).toBe(`${field.attributes('id')}-hint`);
  const input = wrapper.get('input[id$="-number"]');
  await input.trigger('focus');
  await input.setValue('EX');
  input.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
  expect(wrapper.emitted('update:vehicleRef')).toBeUndefined();
  await input.trigger('keydown', { key: 'ArrowDown' });
  const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  input.element.dispatchEvent(enter);
  await flushPromises();
  expect(enter.defaultPrevented).toBe(true);
  expect(wrapper.emitted('update:vehicleRef')?.at(-1)).toEqual([carRef]);
  expect((input.element as HTMLInputElement).value).toBe('EX001');
  expect(wrapper.get('summary').text()).toBe('车辆信息 已填 3/3 项');
  expect(input.attributes('placeholder')).toBe('');
  expect(wrapper.get('.vehicle-association').text()).toContain('EX001');
  await input.trigger('focus');
  expect(input.attributes('placeholder')).toBe('');
  await button(wrapper, '解除车辆关联').trigger('click');
  expect(wrapper.emitted('update:vehicleRef')?.at(-1)).toEqual([dismissed]);
  expect(input.attributes('placeholder')).toBe('');
  expect(wrapper.get('.vehicle-association').text()).toContain('已解除车辆关联');
});

test('自由输入、失焦、清空与日期变化均保留旧关联', async () => {
  const wrapper = setup({ vehicleRef: carRef });
  const input = wrapper.get('input[id$="-number"]');
  await input.trigger('focus');
  await input.setValue('未知车');
  expect(wrapper.text()).toContain('可保留手填内容');
  expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([{ ...details, number: '未知车' }]);
  await wrapper.setProps({ occurredOn: '2022-06-01' });
  expect(suggest).toHaveBeenCalledWith('2022-06-01', 'number', '未知车', carRef);
  await input.trigger('keydown', { key: 'Escape' });
  expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
  expect((input.element as HTMLInputElement).value).toBe('未知车');
  await wrapper.get('button[aria-label="清空车号"]').trigger('click');
  expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([{ ...details, number: '' }]);
  expect(wrapper.emitted('update:vehicleRef')).toBeUndefined();
});

test('加载失败可重试，输入和关联均保留', async () => {
  state.value = 'loading';
  const wrapper = setup();
  await wrapper.get('input[id$="-model"]').trigger('focus');
  expect(wrapper.text()).toContain('正在加载车辆库');
  state.value = 'error';
  await flushPromises();
  await button(wrapper, '重试车辆库加载').trigger('click');
  expect(load).toHaveBeenCalledTimes(2);
  expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  expect(wrapper.emitted('update:vehicleRef')).toBeUndefined();
});

test('车厢关联会标记所属车型与编组，重新输入时从首项显示', async () => {
  const wrapper = setup({ vehicleRef: carRef, modelValue: { model: '', number: '', formation: '' } });
  expect(wrapper.get<HTMLDetailsElement>('details').element.open).toBe(true);
  expect(wrapper.get('summary').text()).toBe('车辆信息 已填 0/3 项');
  for (const field of ['model', 'formation']) {
    const input = wrapper.get(`input[id$="-${field}"]`);
    await input.trigger('focus');
    expect(wrapper.get('[role="option"]').attributes('aria-selected')).toBe('true');
    const list = wrapper.get<HTMLElement>('[role="listbox"]');
    list.element.scrollTop = 120;
    await input.setValue(field === 'model' ? '示例' : '001');
    await flushPromises();
    expect(list.element.scrollTop).toBe(0);
    await input.trigger('keydown', { key: 'Tab' });
  }
  expect(wrapper.emitted('update:vehicleRef')).toBeUndefined();
});

test('长列表初始只渲染一批，滚动可选到后续结果', async () => {
  suggest.mockReturnValue(Array.from({ length: 70 }, (_, i) => ({
    ...choices[0], ref: { ...modelRef, modelId: `synthetic-${i}` }, model: `示例车型${i}`,
  })));
  const wrapper = setup();
  await wrapper.get('input[id$="-model"]').trigger('focus');
  expect(wrapper.findAll('[role="option"]')).toHaveLength(50);
  await wrapper.get('[role="listbox"]').trigger('scroll');
  expect(wrapper.findAll('[role="option"]')).toHaveLength(70);
  await wrapper.findAll('[role="option"]')[69].trigger('click');
  expect(wrapper.emitted('update:vehicleRef')?.at(-1)).toEqual([{ ...modelRef, modelId: 'synthetic-69' }]);
});

test('无车辆包直接手填，禁用时不选择或解除', async () => {
  mock.context.available = false;
  const plain = setup();
  expect(plain.findAll('input')).toHaveLength(3);
  expect(plain.text()).not.toContain('候选');
  await plain.findAll('input')[0].setValue('新手填车号');
  expect(plain.emitted('update:modelValue')?.at(-1)).toEqual([{ ...details, number: '新手填车号' }]);
  expect(load).not.toHaveBeenCalled();
  mock.context.available = true;
  const wrapper = setup({ disabled: true, vehicleRef: carRef });
  expect(wrapper.get('fieldset').attributes('disabled')).toBeDefined();
  await button(wrapper, '解除车辆关联').trigger('click');
  await wrapper.get('input[id$="-model"]').trigger('focus');
  expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
  expect(wrapper.emitted('update:vehicleRef')).toBeUndefined();
});

test('失效引用仅提示保留，解除后不再加载', async () => {
  const wrapper = mount(VehicleAssociation, { props: { vehicleRef: { ...carRef, carId: 'missing-id' }, occurredOn: ON } });
  wrappers.push(wrapper);
  await flushPromises();
  expect(load).toHaveBeenCalledTimes(1);
  expect(wrapper.text()).toContain('未能匹配该日期的车辆');
  expect(wrapper.text()).not.toContain('missing-id');
  expect(wrapper.emitted()).toEqual({});
  await wrapper.setProps({ vehicleRef: dismissed });
  expect(load).toHaveBeenCalledTimes(1);
  expect(wrapper.text()).toContain('已解除车辆关联');
});
