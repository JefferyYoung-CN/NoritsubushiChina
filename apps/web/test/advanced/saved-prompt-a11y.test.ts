import { afterEach, expect, test } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import SavedPrompt from '../../src/advanced/SavedPrompt.vue';
import RideDetailsFields from '../../src/advanced/RideDetailsFields.vue';
import { emptyRideDetailsForm } from '../../src/advanced/ride-details';

const wrappers: ReturnType<typeof mount>[] = [];
afterEach(() => wrappers.splice(0).forEach(wrapper => wrapper.unmount()));

test('保存提示常驻且成功、失败与重复提交更新播报，校验失败只播报一次', async () => {
  const wrapper = mount(SavedPrompt, { attachTo: document.body, props: {
    saved: { recordId: 'r1', message: '本次乘车已保存。', occurredOn: '2026-10-15' },
  } });
  wrappers.push(wrapper);
  // With a vehicle library each dropdown has its own live region before the save feedback.
  const saveStatus = '.form-actions > [role="status"][aria-live="polite"]';
  const status = wrapper.get(saveStatus);
  const alert = wrapper.get('[role="alert"]');
  expect(status.text()).toBe('');
  expect(alert.text()).toBe('');
  await wrapper.findAll('button').find(node => node.text() === '填写车辆与乘车信息')!.trigger('click');
  await flushPromises();
  expect(document.activeElement).toBe(wrapper.get('summary').element);
  await wrapper.get('form').trigger('submit');
  await wrapper.setProps({ feedback: { ok: true, message: '车辆与乘车信息已保存' } });
  await flushPromises();
  expect(wrapper.get(saveStatus).element).toBe(status.element);
  expect(status.text()).toBe('车辆与乘车信息已保存');
  await wrapper.setProps({ feedback: { ok: false, message: '保存失败' } });
  await flushPromises();
  expect(alert.text()).toBe('保存失败');
  const seating = wrapper.get('[data-ride-group="seating"]').element.closest('details')!;
  const summary = seating.querySelector('summary')!;
  summary.click();
  await wrapper.get('[data-ride-key="fareAmount"]').setValue('-1');
  const closed = new Promise(resolve => seating.addEventListener('toggle', resolve, { once: true }));
  summary.click();
  await closed;
  expect(seating.open).toBe(false);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(seating.open).toBe(true);
  expect(alert.text()).toContain('实付票价仅允许填写非负数字');
  expect(wrapper.get('form').findAll('[role="alert"]').filter(node => node.text())).toHaveLength(1);
  const input = wrapper.get('[data-ride-key="fareAmount"]');
  expect(input.attributes('aria-invalid')).toBe('true');
  expect(document.getElementById(input.attributes('aria-describedby')!)?.textContent).toContain('实付票价仅允许填写非负数字');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(alert.text()).toContain('实付票价仅允许填写非负数字');
});

test('乘降和票价错误关联有效且跨实例唯一的说明元素，不另发 alert', () => {
  const errors = { boardingTime: '上车时间错误', alightingDate: '下车日期错误', alightingTime: '下车时间错误', fareCurrency: '币种错误', fareAmount: '金额错误' };
  const ids: string[] = [];
  const root = mount({
    components: { RideDetailsFields },
    setup: () => ({ model: emptyRideDetailsForm('2026-10-15'), errors }),
    template: '<div><RideDetailsFields :model-value="model" :errors="errors" /><RideDetailsFields :model-value="model" :errors="errors" /></div>',
  }, { attachTo: document.body });
  wrappers.push(root);
  for (const wrapper of root.findAllComponents(RideDetailsFields)) {
    for (const key of Object.keys(errors)) {
      const field = wrapper.get(`[data-ride-key="${key}"]`);
      expect(field.attributes('aria-invalid')).toBe('true');
      const id = field.attributes('aria-describedby')!;
      expect(id).toBeTruthy();
      expect(document.getElementById(id)?.textContent).toContain(errors[key as keyof typeof errors]);
      ids.push(id);
    }
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  }
  expect(new Set(ids).size).toBe(4);
});

test('默认日期和币种不展开空组，已填组显示项数，空组报错时自动展开', async () => {
  const occurredOn = '2026-10-15';
  const model = emptyRideDetailsForm(occurredOn);
  const wrapper = mount(RideDetailsFields, { props: { modelValue: model, occurredOn } });
  wrappers.push(wrapper);
  const group = (id: string) => wrapper.get(`[data-ride-group="${id}"]`).element.closest('details')!;
  expect(wrapper.findAll('details')).toHaveLength(3);
  expect(wrapper.find('details[open]').exists()).toBe(false);
  expect(wrapper.findAll('summary').map(node => node.text())).toEqual([
    '乘降信息 已填 0/5 项', '运行信息 已填 0/6 项', '乘车席位 已填 0/4 项',
  ]);
  await wrapper.setProps({ modelValue: { ...model, trainNumber: 'G1', destination: '示例南站' } });
  expect(group('operation').open).toBe(true);
  expect(group('operation').querySelector('summary')?.textContent).toContain('已填 2/6 项');
  await wrapper.setProps({ errors: { boardingTime: '上车时间错误' } });
  expect(group('boarding').open).toBe(true);
  expect(group('seating').open).toBe(false);
  await wrapper.setProps({ modelValue: { ...model, alightingDate: '2026-10-16',
    seatClass: '一等', carNumber: '05', seatNumber: '12F', fareAmount: '0' } });
  expect(group('boarding').querySelector('summary')?.textContent).toContain('已填 1/5 项');
  expect(group('seating').querySelector('summary')?.textContent).toContain('已填 4/4 项');
});
