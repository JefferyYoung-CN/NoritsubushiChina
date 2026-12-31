import type { ScreenPoint } from './projection';

export type StationVisibility = {
  readonly viewport: 'empty' | 'crowded' | 'clear';
  readonly fullMapClear: boolean;
};

export function mapScaleCompensation(scale: number): number {
  return 1 / Math.pow(scale, 0.7);
}

// 未乘降圆点直径 6.4 加描边约为 8；少量同址换乘点不应让整个范围一直锁定。
const MIN_STATION_SPACING = 8;
const MAX_CROWDED_RATIO = 0.2;

/** 传入当前视口内的投影坐标；间距随视口缩放，圆点按 scale^-0.7 补偿。 */
export function canShowStations(
  stations: readonly { readonly point: ScreenPoint }[],
  scale: number,
): boolean {
  if (stations.length === 0 || !Number.isFinite(scale) || scale <= 0) return false;
  const minimumDistance = MIN_STATION_SPACING * mapScaleCompensation(scale);
  const minimumDistanceSquared = minimumDistance * minimumDistance;
  // 平移时也要重新判断。按横坐标排序，只比较可能相交的邻站，每站只计一次。
  const points = stations.map(station => station.point).sort((a, b) => a.x - b.x);
  const crowded = new Set<number>();
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      const dx = points[j].x - points[i].x;
      if (dx >= minimumDistance) break;
      if (dx * dx + (points[j].y - points[i].y) ** 2 >= minimumDistanceSquared) continue;
      crowded.add(i);
      crowded.add(j);
      if (crowded.size > stations.length * MAX_CROWDED_RATIO) return false;
    }
  }
  return true;
}
