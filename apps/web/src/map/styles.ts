import type { SectionStatus } from './types';
import type { SceneSection } from './scene';

/**
 * 区间与车站的视觉编码集中在一处，组件与图例共用，避免两套样式漂移。
 *
 * 非颜色唯一编码：运营与临时停运由实线/虚线区分，颜色只是辅助；高亮用线宽表达。
 * 废线只进入统计，不提供地图样式。
 */
export interface SectionVisual {
  readonly stroke: string;
  readonly dash: string;
  readonly width: number;
  /** 图例文字，同时是非颜色编码的可读说明。 */
  readonly description: string;
}

export const SECTION_STYLE: Readonly<Record<Exclude<SectionStatus, 'retired'>, SectionVisual>> = {
  operated: { stroke: '#334155', dash: 'none', width: 2, description: '运营区间（实线）' },
  temporary: { stroke: '#b45309', dash: '7 5', width: 2, description: '临时停运（虚线）' },
};

export const HIGHLIGHT_STROKE = '#0f766e';
export const RETIRED_SECTION_STYLE = {
  stroke: '#64748b', dash: '4 4', width: 2, description: '废线区间（短虚线）',
} as const;
export const UNCOMPLETED_STROKE = '#cbd5e1';
export const VISITED_STATION_FILL = '#0f766e';
export const UNVISITED_STATION_FILL = '#ffffff';
export const HIGHLIGHT_WIDTH = 4;
export const STATION_FILL = '#0f172a';
export const STATION_RING = '#0f766e';
export const STATION_LABEL = '#1e293b';

export function validLineColor(value: unknown): string | null {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : null;
}

export function sectionVisual(section: SceneSection, trackCount: number) {
  const base = section.status === 'retired' ? RETIRED_SECTION_STYLE : SECTION_STYLE[section.status];
  const fallback = trackCount > 0 && section.geometryState === 'fallback-straight' && section.status === 'operated';
  const dash = base.dash === 'none' ? undefined : base.dash;
  if (section.highlighted && section.completion !== 'neutral') {
    return { stroke: HIGHLIGHT_STROKE, width: 4.2, dash, opacity: 1 };
  }
  if (section.completion === 'completed') {
    return { stroke: validLineColor(section.lineColor) ?? '#0f766e', width: 3.2, dash, opacity: 1 };
  }
  if (section.completion === 'uncompleted') {
    return { stroke: UNCOMPLETED_STROKE, width: 1.6, dash,
      opacity: section.status === 'retired' ? 0.65 : 0.78 };
  }
  return {
    stroke: section.highlighted ? HIGHLIGHT_STROKE : validLineColor(section.lineColor) ?? base.stroke,
    width: section.highlighted ? HIGHLIGHT_WIDTH : base.width,
    dash: fallback ? '2 5' : base.dash === 'none' ? undefined : base.dash,
    opacity: fallback ? 0.55 : 1,
  };
}
