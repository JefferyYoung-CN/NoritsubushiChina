export const PRIVACY_NOTICE_VERSION = 'v1.1-aws-tokyo-draft';
export const PRIVACY_NOTICE_PARAGRAPHS = Object.freeze([
  '本网站的云端服务托管在 AWS 位于东京的服务器，用于向用户提供线网、车站和车辆数据，并保存用户的包括邮箱、乘车记录等行踪轨迹信息在内的个人信息。',
  '以上数据在传输和服务器上均采用加密保护，但并非端到端加密（运营方在必要排障时技术上可及）。',
  '用户可以使用本机保存的方式以避免向云端服务传输数据。',
  '如需撤回同意，可通过两步确认彻底删除全部云端记录。',
]);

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
