export const APP_VERSION = 'alpha.02';
export const DATA_VERSION = '2026.12.02';

export function formatDataVersion(sourceKind: string, snapshotAsOf?: string): string {
  if (sourceKind !== 'simulated') return DATA_VERSION;
  return snapshotAsOf && /^\d{4}-\d{2}-\d{2}$/.test(snapshotAsOf)
    ? `模拟（${snapshotAsOf.slice(0, 7).replace('-', '.')}）`
    : '模拟数据';
}
