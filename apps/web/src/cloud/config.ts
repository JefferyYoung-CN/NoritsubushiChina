export const PRIVACY_NOTICE_VERSION = 'v1.1-aws-tokyo-draft';
export const PRIVACY_NOTICE_SUMMARY =
  '云端服务托管于 AWS 东京，保存邮箱、乘车记录及行踪轨迹信息，含 15 项可选乘车信息。' +
  '数据非端到端加密。你可以随时导出明文备份，或通过两步确认彻底删除全部记录。';

export function resolveApiBaseUrl(raw: string = import.meta.env.VITE_API_BASE_URL ?? ''): string | null {
  const value = raw.trim();
  if (!/^https?:\/\/[^/]/i.test(value) || /[?#\\@\s]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(value)) return null;
    return url.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}
