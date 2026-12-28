import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import type { MapCompletionSummary } from './completion-map-model';
import { buildMapScene } from './scene';
import { buildSectionPaths } from './dashed-runs';
import type { MapSectionInput, MapStationInput } from './types';

export const MAP_EXPORT_PRESETS = Object.freeze({
  standard: Object.freeze({ id: 'standard', label: '标准横版（1600×1200）', width: 1600, height: 1200 }),
  hd: Object.freeze({ id: 'hd', label: '高清横版（2400×1800）', width: 2400, height: 1800 }),
  portrait: Object.freeze({ id: 'portrait', label: '竖版分享（1440×1920）', width: 1440, height: 1920 }),
} as const);
export type MapExportPresetId = keyof typeof MAP_EXPORT_PRESETS;

export interface ExportMapPngInput {
  readonly network: TransitNetwork;
  readonly onDate: string;
  readonly scopeLabel: string;
  readonly includeRetired: boolean;
  readonly showStations?: boolean;
  readonly stations: readonly MapStationInput[];
  readonly sections: readonly MapSectionInput[];
  readonly sectionGeometry?: ReadonlyMap<string, readonly (readonly [number, number])[]> | null;
  readonly summary: MapCompletionSummary;
  readonly preset: MapExportPresetId;
  readonly sourceKind: string;
  readonly attribution: string;
  readonly snapshotId?: string;
}

export type PosterContext = Pick<CanvasRenderingContext2D,
  'save' | 'restore' | 'translate' | 'beginPath' | 'moveTo' | 'lineTo' | 'stroke' | 'fill'
  | 'arc' | 'roundRect' | 'clip' | 'fillRect' | 'fillText' | 'strokeText' | 'measureText'
  | 'setLineDash' | 'fillStyle' | 'strokeStyle' | 'lineWidth' | 'globalAlpha'
  | 'font' | 'textAlign' | 'textBaseline' | 'lineCap' | 'lineJoin'>;

const EMPTY_MESSAGE = '当前筛选范围没有可导出的线路或车站。';
const OSM_CREDIT = '© OpenStreetMap contributors · https://www.openstreetmap.org/copyright · ODbL 1.0';

export function drawCompletionMapPoster(ctx: PosterContext, input: ExportMapPngInput) {
  if (!input.summary.ready) throw new Error('完乘统计尚未就绪，请完成计算后再导出地图图片。');
  if (!input.stations.length || !input.sections.length) throw new Error(EMPTY_MESSAGE);
  const preset = MAP_EXPORT_PRESETS[input.preset];
  if (!preset || !Object.hasOwn(MAP_EXPORT_PRESETS, input.preset)) throw new Error('未知的地图导出尺寸。');
  const { width, height } = preset;
  const showStations = input.showStations ?? false;
  const s = Math.min(width, height) / 1200;
  const margin = 44 * s;
  const mapX = margin, mapY = 252 * s;
  const mapWidth = width - 2 * margin, mapHeight = height - mapY - 256 * s;
  const scene = buildMapScene({ ...input, width: mapWidth, height: mapHeight,
    padding: 36 * s, labelScale: width / 960 });
  if (!scene.available) throw new Error(scene.message);
  // 筛选可能移除所有废线或缺少端点的区间，此时同样不能输出空地图。
  if (!scene.sections.length) throw new Error(EMPTY_MESSAGE);

  const font = (size: number, bold = false) => {
    ctx.font = `${bold ? '600 ' : ''}${size * s}px "Noto Sans CJK SC", "Microsoft YaHei", sans-serif`;
  };
  const text = (value: string, x: number, y: number, size = 18, color = '#475569', maxWidth?: number) => {
    font(size);
    ctx.fillStyle = color;
    ctx.fillText(value, x, y, maxWidth);
  };
  const dot = (x: number, y: number, state: string) => {
    ctx.beginPath();
    ctx.arc(x, y, (state === 'visited' ? 5.5 : 3.8) * s, 0, 2 * Math.PI);
    ctx.fillStyle = state === 'visited' ? '#0f766e' : state === 'unvisited' ? '#ffffff' : '#475569';
    ctx.strokeStyle = state === 'visited' ? '#ffffff' : '#94a3b8';
    ctx.lineWidth = 1.6 * s;
    ctx.fill();
    ctx.stroke();
  };

  ctx.save();
  try {
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    font(38, true);
    ctx.fillStyle = '#0f172a';
    ctx.fillText('轨道交通完乘地图', margin, 70 * s);
    if (input.sourceKind === 'simulated') {
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(400 * s, 39 * s, 350 * s, 38 * s);
      text('模拟/重建数据 · 仅用于场景验证', 414 * s, 65 * s, 18, '#92400e');
    }
    text(`${input.scopeLabel} · 统计日期 ${input.onDate}`, margin, 108 * s, 20, '#475569', mapWidth);
    const summary = input.summary;
    const kpis = [
      ['里程进度', `${(summary.completedLengthMetres / 1000).toFixed(1)} / ${
        (summary.totalLengthMetres / 1000).toFixed(1)} km`, `完乘率 ${summary.mileagePercent?.toFixed(1) ?? '0.0'}%`],
      ['区间进度', `${summary.completedSections} / ${summary.totalSections} 段`, '按当前筛选范围统计'],
      showStations ? ['完站进度', summary.stationCompletionApplicable
        ? `${summary.visitedStations} / ${summary.totalStations} 站` : '补录口径不计完站', '以完乘统计结果为准']
        : ['真实线形覆盖', `${scene.geometrySummary.trackCount} / ${scene.geometrySummary.total} 段`, '按当前筛选范围统计'],
    ];
    const cardWidth = (mapWidth - 32 * s) / 3;
    kpis.forEach(([label, value, note], index) => {
      const x = margin + index * (cardWidth + 16 * s);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(x, 134 * s, cardWidth, 94 * s);
      text(label, x + 16 * s, 158 * s, 16);
      text(value, x + 16 * s, 189 * s, 25, '#0f172a', cardWidth - 32 * s);
      text(note, x + 16 * s, 215 * s, 15);
    });

    ctx.save();
    try {
      ctx.translate(mapX, mapY);
      ctx.beginPath();
      ctx.roundRect(0, 0, mapWidth, mapHeight, 16 * s);
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = s;
      ctx.fill();
      ctx.stroke();
      ctx.clip();
      for (const { visual, points, hidden } of buildSectionPaths(scene.sections, scene.geometrySummary.trackCount)) {
        if (hidden) continue;
        ctx.strokeStyle = visual.stroke;
        ctx.lineWidth = visual.width * s;
        ctx.lineCap = visual.dash ? 'butt' : 'round';
        ctx.globalAlpha = visual.opacity;
        ctx.setLineDash(visual.dash?.split(/\s+/).map(value => Number(value) * s) ?? []);
        ctx.beginPath();
        points.forEach((point, index) => {
          if (index === 0) ctx.moveTo(point.x, point.y);
          else ctx.lineTo(point.x, point.y);
        });
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
      ctx.lineCap = 'round';
      for (const station of showStations ? scene.stations : []) dot(station.point.x, station.point.y, station.completion);
      font(14);
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 4 * s;
      // 海报字号大于场景布局字号，按实际字体度量再排除重叠和越界标签。
      const occupied: { left: number; right: number; top: number; bottom: number }[] = [];
      for (const label of showStations ? scene.labels : []) {
        const w = ctx.measureText(label.text).width;
        const left = label.textX - (label.textAnchor === 'middle' ? w / 2 : label.textAnchor === 'end' ? w : 0);
        const box = { left, right: left + w, top: label.textY - 14 * s, bottom: label.textY + 4 * s };
        if (box.left < 8 * s || box.right > mapWidth - 8 * s || box.top < 8 * s
          || box.bottom > mapHeight - 8 * s || occupied.some(b =>
            box.left < b.right + 4 * s && box.right > b.left - 4 * s
            && box.top < b.bottom + 4 * s && box.bottom > b.top - 4 * s)) continue;
        occupied.push(box);
        ctx.textAlign = label.textAnchor === 'middle' ? 'center' : label.textAnchor === 'end' ? 'right' : 'left';
        ctx.strokeText(label.text, label.textX, label.textY);
        ctx.fillText(label.text, label.textX, label.textY);
      }
    } finally { ctx.restore(); }

    ctx.textAlign = 'left';
    const legend: { label: string; color: string; width: number; dash?: number[]; state?: string }[] = [
      { label: '已乘坐（线路色）', color: scene.sections.find(row => row.completion === 'completed')?.lineColor ?? '#0f766e', width: 3.2 },
      { label: '未乘坐', color: '#cbd5e1', width: 1.6 },
    ];
    if (scene.sections.some(row => row.status === 'temporary'))
      legend.push({ label: '临时停运', color: '#b45309', width: 2, dash: [7, 5] });
    if (scene.sections.some(row => row.status === 'retired'))
      legend.push({ label: '废线', color: '#64748b', width: 2, dash: [4, 4] });
    if (scene.geometrySummary.fallbackCount)
      legend.push({ label: '端点直连兜底', color: '#64748b', width: 2 });
    if (showStations && summary.stationCompletionApplicable) legend.push(
      { label: '已完站', color: '#0f766e', width: 0, state: 'visited' },
      { label: '未完站', color: '#94a3b8', width: 0, state: 'unvisited' },
    );
    let lx = margin, ly = mapY + mapHeight + 32 * s;
    for (const item of legend) {
      font(16);
      const itemWidth = ctx.measureText(item.label).width + 72 * s;
      if (lx + itemWidth > width - margin) { lx = margin; ly += 34 * s; }
      ctx.setLineDash(item.dash?.map(value => value * s) ?? []);
      ctx.lineCap = item.dash?.length ? 'butt' : 'round';
      if (item.state) dot(lx + 16 * s, ly - 5 * s, item.state);
      else {
        ctx.beginPath();
        ctx.strokeStyle = item.color;
        ctx.lineWidth = item.width * s;
        ctx.moveTo(lx, ly - 5 * s);
        ctx.lineTo(lx + 32 * s, ly - 5 * s);
        ctx.stroke();
      }
      text(item.label, lx + 44 * s, ly, 16);
      lx += itemWidth;
    }
    ctx.setLineDash([]);
    const { trackCount, total } = scene.geometrySummary;
    const osm = input.attribution.includes('OpenStreetMap');
    text(trackCount > 0 ? `${osm ? '无底图真实线形' : '无底图模拟线形'} · ${trackCount}/${total} 段 ${osm ? 'OSM ' : ''}轨道折线`
      : '无底图示意 · 端点直连', margin, mapY + mapHeight + 110 * s, 17);

    const footerY = height - 112 * s;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, footerY, width, 112 * s);
    text(osm ? OSM_CREDIT : `模拟数据（仅用于场景验证） · 来源：${input.attribution}`,
      margin, footerY + 40 * s, 16, '#f8fafc', mapWidth);
    const note = osm && input.sourceKind === 'simulated' ? '重建/模拟数据（非真实运营）'
      : `统计日期 ${input.onDate} · ${input.includeRetired ? '包含废线' : '不含废线'}`;
    text(note, margin, footerY + 78 * s, 17, '#cbd5e1', mapWidth);
    return Object.freeze({ width, height, trackSections: trackCount, totalSections: total });
  } finally { ctx.restore(); }
}

export async function exportCompletionMapPng(input: ExportMapPngInput) {
  const preset = MAP_EXPORT_PRESETS[input.preset];
  if (!preset || !Object.hasOwn(MAP_EXPORT_PRESETS, input.preset)) throw new Error('未知的地图导出尺寸。');
  const canvas = document.createElement('canvas');
  canvas.width = preset.width;
  canvas.height = preset.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 Canvas 2D 绘图上下文，请使用支持的浏览器。');
  const metadata = drawCompletionMapPoster(ctx, input);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(value => value ? resolve(value) : reject(new Error('地图 PNG 图片生成失败，请重试。')), 'image/png');
  });
  return Object.freeze({ blob, filename: `railrecochina-map-${input.onDate}-${input.preset}.png`, ...metadata });
}
