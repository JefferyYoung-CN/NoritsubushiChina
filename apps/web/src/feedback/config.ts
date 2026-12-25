/**
 * 反馈仓库地址的唯一来源：公开仓承载 Issue，模板随公开仓代码走（`frontend/.github/ISSUE_TEMPLATE/`）。
 * 用 `VITE_FEEDBACK_REPO_URL` 覆盖，便于 fork 或试用站另指自建反馈仓。
 */
import { normalizeRepoUrl } from './issue';

export const DEFAULT_FEEDBACK_REPO_URL = 'https://github.com/JefferyYoung-CN/NoritsubushiChina';

/**
 * 环境变量只在「有值」时覆盖默认地址：空值退回默认，写错的值保持无效，
 * 由界面显示降级态，而不是悄悄忽略一次配置错误。
 */
export function feedbackRepoUrl(configured: string | undefined = import.meta.env.VITE_FEEDBACK_REPO_URL): string | null {
  const raw = configured?.trim();
  return normalizeRepoUrl(raw ? raw : DEFAULT_FEEDBACK_REPO_URL);
}
