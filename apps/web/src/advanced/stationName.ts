import { active } from '../../../../packages/application/validation.mjs';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';

/**
 * 业务日期上的站名显示名，供进阶页的候选、径路与提示文案使用。
 * 未知站不回退内部 id：显示“未知车站”，由各自的校验路径决定是否中断。
 */
export function stationLabel(network: TransitNetwork, stationId: string, onDate: string): string {
  const named = network.names.find((row) => row.stationId === stationId && active(row, onDate));
  if (named) return named.name;
  return network.stations.find((row) => row.id === stationId)?.name ?? '未知车站';
}
