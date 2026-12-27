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
  await wrapper.get('form').trigger('submit');
  await wrapper.setProps({ feedback: { ok: true, message: '车辆与乘车信息已保存' } });
  await flushPromises();
  expect(wrapper.get(saveStatus).element).toBe(status.element);
  expect(status.text()).toBe('车辆与乘车信息已保存');
  await wrapper.setProps({ feedback: { ok: false, message: '保存失败' } });
  await flushPromises();
  expect(alert.text()).toBe('保存失败');
  await wrapper.get('[data-ride-key="fareAmount"]').setValue('-1');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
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
