import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import FeedbackLink from '../../src/feedback/FeedbackLink.vue';
import { APP_VERSION } from '../../src/feedback/app-version';

const wrappers: ReturnType<typeof mount>[] = [];
const mounted = (props: Partial<InstanceType<typeof FeedbackLink>['$props']> = {}) => {
  const wrapper = mount(FeedbackLink, {
    props: {
      page: '乘车记录',
      errorCode: 'E_STORAGE',
      ...props,
    },
    attachTo: document.body,
  });
  wrappers.push(wrapper);
  return wrapper;
};

beforeEach(() => {
  vi.stubEnv('VITE_FEEDBACK_REPO_URL', '');
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(async () => {}) },
  });
});
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount());
  vi.unstubAllEnvs();
  document.body.innerHTML = '';
});

describe('页脚反馈入口', () => {
  test('默认收起，只有一行摘要', () => {
    const wrapper = mounted();
    expect(wrapper.get('summary').text()).toBe('反馈问题');
    expect(wrapper.get('details').attributes('open')).toBeUndefined();
  });

  test('展开后先列出将带入的三项信息，并说明反馈会公开', () => {
    const wrapper = mounted();
    const text = wrapper.text();
    for (const label of ['应用版本', '页面或操作', '错误码']) expect(text).toContain(label);
    expect(text).not.toContain('数据快照');
    expect(text).not.toContain('snapshotId');
    expect(text).toContain(APP_VERSION);
    expect(text).toContain('E_STORAGE');
    expect(text).toContain('公开显示');
  });

  test('链接指向 GitHub 新建 Issue，并在新标签打开且隔离来源页', () => {
    const wrapper = mounted();
    const link = wrapper.get('a');
    expect(link.attributes('href')).toContain('/issues/new?');
    expect(link.attributes('href')).toContain('template=bug_report.md');
    expect(link.attributes('target')).toBe('_blank');
    expect(link.attributes('rel')).toContain('noopener');
    expect(link.attributes('rel')).toContain('noreferrer');
  });

  test('错误码缺失时仍可提交，字段写「无」且正文不含数据快照', () => {
    const wrapper = mounted({ errorCode: null });
    const body = new URL(wrapper.get('a').attributes('href') as string).searchParams.get('body');
    expect(body).toBeTruthy();
    expect(body).not.toContain('数据快照');
    expect(body).not.toContain('snapshotId');
    expect(body).toContain('### 错误码\n无');
  });

  test('仓库地址无效时显示降级提示且保留复制入口，并报出配置错误', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('VITE_FEEDBACK_REPO_URL', 'not-a-url');
    const wrapper = mounted();
    expect(wrapper.find('a').exists()).toBe(false);
    expect(wrapper.get('[role="alert"]').text()).toContain('反馈入口暂不可用');
    expect(wrapper.text()).toContain('复制诊断信息');
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('反馈仓库地址无效'));
    spy.mockRestore();
  });

  test('复制成功在 status 里给出口径，不改变链接', async () => {
    const wrapper = mounted();
    await wrapper.get('button').trigger('click');
    await Promise.resolve();
    expect(navigator.clipboard.writeText).toHaveBeenCalledOnce();
    expect(wrapper.get('[role="status"]').text()).toContain('已复制');
    expect(wrapper.get('a').attributes('href')).toContain('/issues/new?');
  });

  test('浏览器拒绝写剪贴板时给出可手动复制的只读文本', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async () => { throw new Error('denied'); }) },
    });
    const wrapper = mounted();
    await wrapper.get('button').trigger('click');
    await Promise.resolve();
    expect(wrapper.get('[role="status"]').text()).toContain('无法自动复制');
    const textarea = wrapper.get('textarea');
    expect(textarea.attributes('readonly')).toBeDefined();
    expect((textarea.element as HTMLTextAreaElement).value).toContain('### 应用版本');
  });
});
