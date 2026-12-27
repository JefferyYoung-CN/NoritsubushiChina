import { mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import { PLAINTEXT_WARNING } from '../../../../packages/application/backup.mjs';
import CloudAccountPanel from '../../src/cloud/CloudAccountPanel.vue';
import CloudDataActions from '../../src/cloud/CloudDataActions.vue';

const email = 'rider@example.test';
const code = '012345';
const expiresAt = '2099-01-01T00:00:00Z';
const accountProps = {
  mode: 'local' as const, account: null, expiresAt: null, busy: false, statusMessage: '', errorMessage: '',
};
const dataProps = {
  existingCount: 3, today: '2026-01-01', busy: false, importPreview: null, deleteChallenge: null,
  message: '', errorMessage: '',
};

it('requires both privacy consents independently before registration', async () => {
  const panel = mount(CloudAccountPanel, { props: accountProps });
  await panel.get('[aria-pressed="false"]').trigger('click');
  const registrationCode = 'RC-1234-ABCD';
  await panel.get('input[type=email]').setValue(email);
  await panel.get('input[placeholder]').setValue(registrationCode);
  const boxes = panel.findAll('input[type=checkbox]');
  expect(boxes).toHaveLength(2);
  const submit = panel.get<HTMLButtonElement>('button[type=submit]');
  expect(submit.text()).toBe('提交注册');
  for (const box of boxes) {
    await box.setValue(true);
    expect(submit.element.disabled).toBe(true);
    await panel.get('form').trigger('submit');
    expect(panel.emitted('register')).toBeUndefined();
    await box.setValue(false);
  }
  for (const box of boxes) await box.setValue(true);
  expect(submit.element.disabled).toBe(false);
  await panel.get('form').trigger('submit');
  expect(panel.emitted('register')).toEqual([[{ email, registrationCode }]]);
});

it('requests a login code and submits six digits with the email', async () => {
  const panel = mount(CloudAccountPanel, { props: accountProps });
  await panel.get('input[type=email]').setValue(email);
  const [send, login] = panel.findAll('form');
  await send!.trigger('submit');
  expect(panel.emitted('send-login-code')).toEqual([[email]]);
  await login!.get('input').setValue(code);
  expect(login!.get('button').element.disabled).toBe(false);
  await login!.trigger('submit');
  expect(panel.emitted('login')).toEqual([[{ email, code }]]);
});

it('shows independent storage modes, logout and email change for the signed-in account', async () => {
  const panel = mount(CloudAccountPanel, { props: { ...accountProps, expiresAt, mode: 'cloud',
    account: { email, accountId: 'demo', createdAt: '2026-01-01T00:00:00Z' } } });
  expect(panel.get('legend').text()).toBe(email);
  expect(panel.text()).toContain('相互独立，切换不会自动合并');
  const modes = panel.findAll('.buttons button');
  expect(modes.map(button => button.text())).toEqual(['本机保存（方式 B）', '云端保存（方式 A）']);
  for (const button of modes) await button.trigger('click');
  expect(panel.emitted('switch-mode')).toEqual([['local'], ['cloud']]);
  expect(panel.get('details summary').text()).toBe('更换邮箱');
  expect(panel.findAll('details form')).toHaveLength(2);
  await panel.get('fieldset > button').trigger('click');
  expect(panel.emitted('logout')).toEqual([[]]);
});

it('warns about plaintext and offers export before import', async () => {
  const panel = mount(CloudDataActions, { props: dataProps });
  expect(panel.text()).toContain(PLAINTEXT_WARNING);
  expect(panel.text()).toContain('建议导入前先导出');
  await panel.get('.info button').trigger('click');
  expect(panel.emitted('export')).toEqual([[]]);
});

it('requires a requested six-digit code and explicit replacement consent', async () => {
  const panel = mount(CloudDataActions, { props: { ...dataProps, importPreview: {
    existingRecords: 3, incomingRecords: 2, expectedRevision: 1, warning: '将覆盖云端记录',
  } } });
  const form = panel.get('form');
  await form.get('button').trigger('click');
  expect(panel.emitted('send-import-code')).toEqual([[]]);
  const input = form.get('input[inputmode=numeric]');
  const submit = form.get<HTMLButtonElement>('button[type=submit]');
  await input.setValue(code);
  expect(submit.element.disabled).toBe(true);
  await form.trigger('submit');
  await input.setValue('12345');
  await form.get('input[type=checkbox]').setValue(true);
  expect(submit.element.disabled).toBe(true);
  await form.trigger('submit');
  expect(panel.emitted('confirm-import')).toBeUndefined();
  await input.setValue(code);
  expect(submit.element.disabled).toBe(false);
  await form.trigger('submit');
  expect(panel.emitted('confirm-import')).toEqual([[code]]);
});

it('requests deletion then requires the exact eight-character challenge and six digits', async () => {
  const panel = mount(CloudDataActions, { props: dataProps });
  await panel.get('button.danger').trigger('click');
  expect(panel.emitted('request-delete-all')).toEqual([[]]);
  const requestId = 'demo-request';
  const confirmText = 'A9F2R7XB';
  await panel.setProps({ deleteChallenge: { requestId, confirmText, expiresAt, recordCount: 3 } });
  const form = panel.get('form');
  expect(form.get('strong').text()).toBe(confirmText);
  const submit = form.get<HTMLButtonElement>('button[type=submit]');
  const input = form.get('input[maxlength="8"]');
  await input.setValue(confirmText);
  expect(submit.element.disabled).toBe(true);
  await input.setValue('A9F2R7XA');
  await form.get('input[inputmode=numeric]').setValue(code);
  await form.trigger('submit');
  expect(submit.element.disabled).toBe(true);
  expect(panel.emitted('confirm-delete-all')).toBeUndefined();
  await input.setValue(confirmText);
  expect(submit.element.disabled).toBe(false);
  await form.trigger('submit');
  expect(panel.emitted('confirm-delete-all')).toEqual([[{ requestId, confirmText, code }]]);
});
