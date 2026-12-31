import type { ScreenPoint } from './projection';
import type { SceneSection } from './scene';
import { sectionVisual } from './styles';

export interface SectionPath {
  readonly section: SceneSection;
  readonly visual: ReturnType<typeof sectionVisual>;
  points: readonly ScreenPoint[];
  hidden: boolean;
}

const pointKey = (point: ScreenPoint): string => `${point.x},${point.y}`;

/** 同线同样式的虚线一次起笔，避免短区间重置虚线或留下抗锯齿接缝。
 * 每个区间仍有独立返回项，供 SVG 保留 data-section-id 和原始区间属性。
 */
export function buildSectionPaths(sections: readonly SceneSection[], trackCount: number): SectionPath[] {
  const paths = sections.map(section => ({ section, visual: sectionVisual(section, trackCount),
    points: section.points, hidden: false }));
  const groups = new Map<string, number[]>();
  paths.forEach(({ section, visual }, index) => {
    if (!visual.dash) return;
    const key = JSON.stringify([section.lineId, visual.dash, visual.stroke, visual.width, visual.opacity]);
    const group = groups.get(key) ?? [];
    group.push(index);
    groups.set(key, group);
  });
  for (const indices of groups.values()) {
    const endpoints = new Map<string, number[]>();
    for (const index of indices) {
      const points = paths[index].points;
      for (const point of [points[0], points[points.length - 1]]) {
        const key = pointKey(point), adjacent = endpoints.get(key) ?? [];
        adjacent.push(index);
        endpoints.set(key, adjacent);
      }
    }
    const used = new Set<number>();
    for (const index of indices) {
      if (used.has(index)) continue;
      used.add(index);
      const points = [...paths[index].points];
      for (const prepend of [false, true]) {
        while (true) {
          const key = pointKey(points[prepend ? 0 : points.length - 1]);
          const adjacent = endpoints.get(key)!;
          // 分岔处不猜测应接续哪条支线。
          if (adjacent.length !== 2) break;
          const next = adjacent.find(candidate => !used.has(candidate));
          if (next === undefined) break;
          used.add(next);
          const incoming = [...paths[next].points];
          if (pointKey(incoming[prepend ? incoming.length - 1 : 0]) !== key) incoming.reverse();
          if (prepend) points.unshift(...incoming.slice(0, -1));
          else points.push(...incoming.slice(1));
          paths[next].hidden = true;
        }
      }
      paths[index].points = points;
    }
  }
  return paths;
}
