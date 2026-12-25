import { describe, expect, test } from 'vitest';
import { DEFAULT_FEEDBACK_REPO_URL, feedbackRepoUrl } from '../../src/feedback/config';
import {
  ABSENT, ISSUE_TEMPLATE_FILE, buildFeedbackBody, buildFeedbackTitle, buildIssueUrl, diagnosticRows, normalizeRepoUrl,
} from '../../src/feedback/issue';

const FULL = {
  version: '0.1.0-pilot.1',
  snapshotId: 'simulated-demo-0001',
  page: '乘车记录',
  errorCode: 'E_STORAGE',
};

describe('反馈预填的诊断字段', () => {
  test('四项按固定顺序列出，带实际值', () => {
    expect(diagnosticRows(FULL)).toEqual([
      { label: '应用版本', value: '0.1.0-pilot.1' },
      { label: '数据快照', value: 'simulated-demo-0001' },
      { label: '页面或操作', value: '乘车记录' },
      { label: '错误码', value: 'E_STORAGE' },
    ]);
  });

  test('快照与错误码缺失时写「无」，不丢字段也不阻塞', () => {
    const rows = diagnosticRows({ ...FULL, snapshotId: null, errorCode: null });
    expect(rows[1]?.value).toBe(ABSENT);
    expect(rows[3]?.value).toBe(ABSENT);
    expect(rows).toHaveLength(4);
  });

  test('正文含四个字段小节与三个提示小节，字段值原样带入', () => {
    const body = buildFeedbackBody(FULL);
    for (const heading of ['### 应用版本', '### 数据快照', '### 页面或操作', '### 错误码', '### 问题描述', '### 复现步骤', '### 其他补充']) {
      expect(body).toContain(heading);
    }
    expect(body).toContain('simulated-demo-0001');
    expect(body).toContain('E_STORAGE');
  });

  test('正文不含邮箱地址，也没有邮箱或账号字段小节', () => {
    const body = buildFeedbackBody(FULL);
    expect(body).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    expect(body).not.toMatch(/^### (邮箱|账号)/m);
  });

  test('标题先页面后定位项：有错误码用错误码，没有就用版本', () => {
    expect(buildFeedbackTitle(FULL)).toBe('[反馈] 乘车记录 · E_STORAGE');
    expect(buildFeedbackTitle({ ...FULL, errorCode: null })).toBe('[反馈] 乘车记录 · 0.1.0-pilot.1');
  });
});

describe('反馈 Issue 链接拼装', () => {
  test('链接指向新建 Issue，标题与正文经编码后能原样解回', () => {
    const body = buildFeedbackBody(FULL);
    const url = buildIssueUrl(DEFAULT_FEEDBACK_REPO_URL, buildFeedbackTitle(FULL), body);
    expect(url).toBeTruthy();
    const parsed = new URL(url as string);
    expect(parsed.origin + parsed.pathname).toBe(`${DEFAULT_FEEDBACK_REPO_URL}/issues/new`);
    expect(parsed.searchParams.get('template')).toBe(ISSUE_TEMPLATE_FILE);
    expect(parsed.searchParams.get('title')).toBe('[反馈] 乘车记录 · E_STORAGE');
    expect(parsed.searchParams.get('body')).toBe(body);
  });

  test('仓库地址尾斜杠与首尾空白先归一化', () => {
    expect(normalizeRepoUrl('  https://github.com/JefferyYoung-CN/NoritsubushiChina/  '))
      .toBe('https://github.com/JefferyYoung-CN/NoritsubushiChina');
  });

  test('非 GitHub、缺一段路径、非 https 的地址一律无效，宁可降级也不拼死链', () => {
    for (const value of [
      'https://gitlab.com/a/b',
      'https://github.com/only-owner',
      'http://github.com/a/b',
      'github.com/a/b',
      'https://github.com/a/b/c',
      '',
      null,
      undefined,
    ]) {
      expect(normalizeRepoUrl(value)).toBeNull();
      expect(buildIssueUrl(value as string, 't', 'b')).toBeNull();
    }
  });

  test('默认地址本身是有效仓库地址', () => {
    expect(normalizeRepoUrl(DEFAULT_FEEDBACK_REPO_URL)).toBe(DEFAULT_FEEDBACK_REPO_URL);
  });
});

describe('反馈仓库地址的配置覆盖', () => {
  test('未配置或空字符串退回默认地址', () => {
    expect(feedbackRepoUrl(undefined)).toBe(DEFAULT_FEEDBACK_REPO_URL);
    expect(feedbackRepoUrl('')).toBe(DEFAULT_FEEDBACK_REPO_URL);
    expect(feedbackRepoUrl('   ')).toBe(DEFAULT_FEEDBACK_REPO_URL);
  });

  test('配置了有效地址就以它为准，方便 fork 另指反馈仓', () => {
    expect(feedbackRepoUrl('https://github.com/example/fork')).toBe('https://github.com/example/fork');
  });

  test('配置写错时保持无效，让界面显示降级态而不是静默回落', () => {
    expect(feedbackRepoUrl('not-a-url')).toBeNull();
  });
});
