import { mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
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

afterEach(() => vi.unstubAllEnvs());

async function registerPanel(environment?: string) {
  vi.resetModules();
  vi.stubEnv('VITE_APP_ENV', environment);
  const { default: Component } = await import('../../src/cloud/CloudAccountPanel.vue');
  const panel = mount(Component, { props: accountProps });
  await panel.get('[aria-pressed="false"]').trigger('click');
  return panel;
}

it.each(['dev', 'unknown', undefined])('uses internal Ohio notices for %s', async environment => {
  const panel = await registerPanel(environment);
  const server = 'AWS 俄亥俄测试服务器（仅内部开发测试）';
  expect(panel.get('form .info').text()).toContain(server);
  expect(panel.findAll('label.choice')[1].text()).toContain(server);
  expect(panel.text()).not.toMatch(/东京|tokyo/);
});

it('requires both privacy consents independently before production registration', async () => {
  const panel = await registerPanel('production');
  expect(panel.get('form .info').text()).toContain('v1.1-aws-tokyo-draft');
  expect(panel.findAll('form .info p').map(p => p.text())).toEqual([
    '本网站的云端服务托管在 AWS 位于东京的服务器，用于向用户提供线网、车站和车辆数据，并保存用户的包括邮箱、乘车记录等行踪轨迹信息在内的个人信息。',
    '以上数据在传输和服务器上均采用加密保护，但并非端到端加密（运营方在必要排障时技术上可及）。',
    '用户可以使用本机保存的方式以避免向云端服务传输数据。',
    '如需撤回同意，可通过两步确认彻底删除全部云端记录。',
  ]);
  expect(panel.get('form .info').text()).not.toContain('/n');
  expect(panel.findAll('label.choice').map(label => label.text())).toEqual([
    '我已阅读并同意隐私告知摘要。',
    '我明确知悉并同意将乘车记录发送至 AWS 位于东京的服务器并加密保存（非端到端加密，运营方技术上可及）。',
  ]);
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
  expect(panel.get('.info strong').text()).toBe('建议先导出备份');
  await panel.get('.info button').trigger('click');
  expect(panel.emitted('export')).toEqual([[]]);
});

it('requires a requested six-digit code and explicit replacement consent', async () => {
  const panel = mount(CloudDataActions, { props: { ...dataProps, importPreview: {
    existingRecords: 3, incomingRecords: 2, expectedRevision: 1, warning: '导入将覆盖云端全部现有记录，无法撤销。',
  } } });
  const form = panel.get('form');
  expect(form.get('.warning').text()).toBe('导入将覆盖云端全部现有记录，无法撤销。');
  expect(form.text()).not.toContain(PLAINTEXT_WARNING);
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
  const warning = '确认后立即彻底删除，无法恢复。全部设备将退出登录，账号保留。';
  expect(panel.text()).not.toContain(warning);
  await panel.get('button.danger').trigger('click');
  expect(panel.emitted('request-delete-all')).toEqual([[]]);
  const requestId = 'demo-request';
  const confirmText = 'A9F2R7XB';
  await panel.setProps({ deleteChallenge: { requestId, confirmText, expiresAt, recordCount: 3 } });
  const form = panel.get('form');
  expect(panel.get('article:last-of-type .warning').text()).toBe(warning);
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
  await panel.setProps({ deleteChallenge: null });
  expect(panel.text()).not.toContain(warning);
});
