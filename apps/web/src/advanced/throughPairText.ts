/**
 * 直通线路对的用户可见说明（进阶页）。内部线路 id 只用于查名，不进入文案：
 * 线路已从快照中移除时显示“未知线路”，而不是退回 id。
 */
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import { normalizeThroughPair } from '../../../../packages/application/topology-mapping.mjs';
import type { ThroughServicePair } from '../../../../packages/application/topology-mapping.mjs';
import { serviceLabel } from './chain';

export const NO_THROUGH_PAIRS_TEXT = '当前快照未提供已复核的直通线路对；直通候选保持待处理，不能根据共享车站推断。';

function previousCalendarDay(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function periodSuffix(validFrom: string | null, validTo: string | null): string {
  if (validFrom && validTo) return `（${validFrom} 至 ${previousCalendarDay(validTo)}）`;
  if (validFrom) return `（${validFrom} 起）`;
  if (validTo) return `（截至 ${previousCalendarDay(validTo)}）`;
  return '';
}

export function throughPairText(
  network: TransitNetwork | null,
  pairs: readonly ThroughServicePair[],
): string {
  if (!network || pairs.length === 0) return NO_THROUGH_PAIRS_TEXT;
  const labels = pairs.map((pair) => {
    const normalized = normalizeThroughPair(pair);
    const base = normalized.services.map((id) => serviceLabel(network, id)).join(' ↔ ');
    return `${base}${periodSuffix(normalized.validFrom, normalized.validTo)}`;
  });
  return `当前快照已复核的直通线路对：${labels.join('、')}`;
}
