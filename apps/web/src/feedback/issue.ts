/**
 * 反馈 Issue 的预填内容与链接拼装。
 *
 * 预填只带四类诊断信息：应用版本、数据快照标识、页面或操作、错误码；邮箱、账号标识与
 * 记录内容不进预填，因为 Issue 公开可见。字段缺失时如实写「无」而不阻塞提交。
 * 这里是纯函数，界面与跳转在 FeedbackLink.vue。
 */
export interface FeedbackDiagnostics {
  readonly version: string;
  readonly snapshotId: string | null;
  readonly page: string;
  readonly errorCode: string | null;
}

export interface DiagnosticRow {
  readonly label: string;
  readonly value: string;
}

/** 字段缺失时的占位，与 Issue 模板里的同名小节保持字面一致。 */
export const ABSENT = '无';

/**
 * 预填正文与模板共用的小节名：模板给出结构，`?body=` 给出已填内容。
 * 两者字段名必须一致，否则用户打开 GitHub 会看到字段错位。
 */
const PROMPT_SECTIONS: readonly (readonly [string, string])[] = [
  ['问题描述', '<!-- 发生了什么：期望看到什么，实际看到什么。 -->'],
  ['复现步骤', '1. '],
  ['其他补充', '<!-- 截图可选；请勿写入姓名、邮箱、账号或乘车记录内容。 -->'],
];

export const ISSUE_TEMPLATE_FILE = 'bug_report.md';

/** GitHub 仓库地址：只接受 https 与两段路径，避免拼出打不开或指向别处的链接。 */
const REPO_URL_PATTERN = /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]+$/;

export function normalizeRepoUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/\/+$/, '');
  return REPO_URL_PATTERN.test(trimmed) ? trimmed : null;
}

export function diagnosticRows(diagnostics: FeedbackDiagnostics): readonly DiagnosticRow[] {
  return [
    { label: '应用版本', value: diagnostics.version || ABSENT },
    { label: '数据快照', value: diagnostics.snapshotId || ABSENT },
    { label: '页面或操作', value: diagnostics.page || ABSENT },
    { label: '错误码', value: diagnostics.errorCode || ABSENT },
  ];
}

export function buildFeedbackBody(diagnostics: FeedbackDiagnostics): string {
  const fields = diagnosticRows(diagnostics).map(row => `### ${row.label}\n${row.value}`);
  const prompts = PROMPT_SECTIONS.map(([heading, hint]) => `### ${heading}\n${hint}`);
  return `${[...fields, ...prompts].join('\n\n')}\n`;
}

/** 标题先写页面，再写最能把问题分开的那一项：有错误码用错误码，否则用版本。 */
export function buildFeedbackTitle(diagnostics: FeedbackDiagnostics): string {
  const detail = diagnostics.errorCode || diagnostics.version || ABSENT;
  return `[反馈] ${diagnostics.page || ABSENT} · ${detail}`;
}

/** 仓库地址不合法时返回 null，由界面显示降级态而不是拼一条打不开的链接。 */
export function buildIssueUrl(repoUrl: string, title: string, body: string): string | null {
  const repo = normalizeRepoUrl(repoUrl);
  if (repo === null) return null;
  const query = new URLSearchParams({ template: ISSUE_TEMPLATE_FILE, title, body });
  return `${repo}/issues/new?${query.toString()}`;
}
