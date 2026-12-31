import { afterEach, describe, expect, it, vi } from 'vitest';
import { drawCompletionMapPoster, exportCompletionMapPng, MAP_EXPORT_PRESETS,
  type ExportMapPngInput, type PosterContext } from '../../src/map/export-map-png';
import { makeNetwork, makeStation } from './fixtures';

function mockContext() {
  const texts: { value: string; x: number; y: number; color: unknown }[] = [];
  const strokes: { points: number[][]; cap: string; dash: number[]; color: unknown }[] = [];
  let path: number[][] = [];
  let dash: number[] = [];
  const ctx: PosterContext = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, font: '',
    textAlign: 'left', textBaseline: 'alphabetic', lineCap: 'butt', lineJoin: 'miter',
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), clip: vi.fn(),
    beginPath: vi.fn(() => { path = []; }),
    moveTo: vi.fn((x, y) => { path.push([x, y]); }),
    lineTo: vi.fn((x, y) => { path.push([x, y]); }),
    stroke: vi.fn(() => {
      strokes.push({ points: [...path], cap: ctx.lineCap, dash: [...dash], color: ctx.strokeStyle });
    }), fill: vi.fn(), arc: vi.fn(),
    roundRect: vi.fn(), fillRect: vi.fn(), setLineDash: vi.fn(value => { dash = [...value]; }), strokeText: vi.fn(),
    fillText: vi.fn((value, x, y) => { texts.push({ value, x, y, color: ctx.fillStyle }); }),
    measureText: value => ({ width: value.length * 12 } as TextMetrics),
  };
  return { ctx, texts, strokes, content: () => texts.map(row => row.value).join('\n') };
}

function input(overrides: Partial<ExportMapPngInput> = {}): ExportMapPngInput {
  const network = makeNetwork({ stations: [
    makeStation('a', '演示起点', 'A', 10, 20),
    makeStation('b', '演示终点', 'B', 10.1, 20.1),
  ] });
  return {
    network, onDate: '2024-04-01', scopeLabel: '演示全网', includeRetired: false,
    stations: network.stations.map((row, index) => ({ ...row, completion: index ? 'unvisited' : 'visited' })),
    sections: [{ id: 'ab', lineId: 'demo-line', fromStationId: 'a', toStationId: 'b',
      completion: 'completed', status: 'operated', lineColor: '#123456' }],
    sectionGeometry: new Map([['ab', [[20, 10], [20.02, 10.08], [20.07, 10.03], [20.1, 10.1]]]]),
    summary: { ready: true, completedSections: 1, totalSections: 1,
      completedLengthMetres: 1234, totalLengthMetres: 2468, mileagePercent: 50,
      visitedStations: 1, totalStations: 2, stationCompletionApplicable: true,
      retiredSectionCount: 0, temporarySectionCount: 0, trackSectionCount: 1 },
    preset: 'standard', sourceKind: 'real-regression', attribution: '© OpenStreetMap contributors',
    ...overrides,
  };
}

afterEach(() => vi.restoreAllMocks());

function shortRetiredChain(): ExportMapPngInput {
  const stations = Array.from({ length: 10 }, (_, index) => ({ id: `short-${index}`, latitude: 10,
    longitude: 20 + index * 0.0007 }));
  return input({ includeRetired: true, sectionGeometry: null,
    stations: [...stations, { id: 'frame', latitude: 10, longitude: 20.2 }],
    sections: stations.slice(1).map((station, index) => ({ id: `short-section-${index}`, lineId: 'retired-line',
      fromStationId: stations[index].id, toStationId: station.id, status: 'retired', lineColor: '#654321' })),
  });
}

describe('Canvas completion map poster', () => {
  it('draws nine short retired sections with one continuous butt-capped dash pattern', () => {
    const mock = mockContext();
    const result = drawCompletionMapPoster(mock.ctx, shortRetiredChain());
    const tracks = mock.strokes.filter(stroke => stroke.color === '#654321');
    expect(tracks).toHaveLength(1);
    expect(tracks[0].cap).toBe('butt');
    expect(tracks[0].dash).toEqual([4, 4]);
    expect(tracks[0].points).toHaveLength(10);
    for (let index = 1; index < tracks[0].points.length; index++) {
      const [x, y] = tracks[0].points[index], [px, py] = tracks[0].points[index - 1];
      expect(Math.hypot(x - px, y - py)).toBeGreaterThanOrEqual(3);
      expect(Math.hypot(x - px, y - py)).toBeLessThanOrEqual(7);
    }
    expect(result.totalSections).toBe(9);
  });

  it('keeps connected retired chains separate across line and completion-style changes', () => {
    const data = shortRetiredChain(), mock = mockContext();
    drawCompletionMapPoster(mock.ctx, { ...data, sections: data.sections.map((section, index) => ({
      ...section, lineId: index < 3 ? 'first-line' : 'second-line',
      completion: index < 6 ? 'neutral' : 'uncompleted',
    })) });
    const tracks = mock.strokes.filter(stroke => stroke.dash.length && stroke.points.length > 2);
    expect(tracks).toHaveLength(3);
    expect(tracks.map(stroke => stroke.points.length)).toEqual([4, 4, 4]);
    expect(tracks.every(stroke => stroke.cap === 'butt')).toBe(true);
  });

  it.each([['standard', 1600, 1200], ['hd', 2400, 1800], ['portrait', 1440, 1920]] as const)(
    'draws %s at the requested resolution', (preset, width, height) => {
      const mock = mockContext();
      const result = drawCompletionMapPoster(mock.ctx, input({ preset }));
      expect(result).toEqual({ width, height, trackSections: 1, totalSections: 1 });
      expect(MAP_EXPORT_PRESETS[preset]).toMatchObject({ id: preset, width, height });
      expect(mock.ctx.fillRect).toHaveBeenCalledWith(0, 0, width, height);
      expect(mock.texts.every(row => row.x >= 0 && row.x < width && row.y > 0 && row.y < height)).toBe(true);
      expect(mock.content()).toContain('轨道交通完乘地图');
      expect(mock.content()).toContain('1.2 / 2.5 km');
      expect(mock.content()).toContain('完乘率 50.0%');
    });

  it('puts the full OSM credit and license in the dark footer', () => {
    const mock = mockContext();
    drawCompletionMapPoster(mock.ctx, input());
    const credit = mock.texts.find(row => row.value.includes('© OpenStreetMap contributors'));
    expect(credit?.value).toBe('© OpenStreetMap contributors · https://www.openstreetmap.org/copyright · ODbL 1.0');
    expect(credit?.color).toBe('#f8fafc');
    expect(credit?.y).toBeGreaterThan(1088);
    expect(mock.texts.filter(row => row.y > 1088)).toEqual([credit]);
    expect(mock.ctx.fillRect).toHaveBeenCalledWith(0, 1088, 1600, 112);
  });

  it('keeps the OSM credit without a simulated data badge or footer note', () => {
    const mock = mockContext();
    drawCompletionMapPoster(mock.ctx, input({ sourceKind: 'simulated' }));
    expect(mock.content()).not.toContain('模拟/重建数据 · 仅用于场景验证');
    expect(mock.content()).not.toContain('重建/模拟数据（非真实运营）');
    expect(mock.content()).toContain('https://www.openstreetmap.org/copyright');
  });

  it('credits synthetic demo data without claiming OSM attribution', () => {
    const mock = mockContext();
    drawCompletionMapPoster(mock.ctx, input({ sourceKind: 'simulated', attribution: '合成演示数据' }));
    expect(mock.content()).toContain('模拟数据（仅用于场景验证） · 来源：合成演示数据');
    expect(mock.content()).not.toMatch(/OpenStreetMap|OSM/);
    expect(mock.content()).not.toContain('无底图模拟线形');
  });

  it('strokes all four projected track points in one path and omits stations by default', () => {
    const mock = mockContext();
    drawCompletionMapPoster(mock.ctx, input());
    const track = mock.strokes.find(stroke => stroke.points.length === 4);
    expect(track?.points).toHaveLength(4);
    expect(track?.cap).toBe('round');
    expect(new Set(track?.points.map(point => point.join(','))).size).toBe(4);
    expect(mock.ctx.lineTo).toHaveBeenCalledTimes(5); // 三段轨道折线及两条线路图例。
    expect(mock.ctx.translate).toHaveBeenCalledWith(44, 252);
    expect(mock.ctx.arc).not.toHaveBeenCalled();
    expect(mock.ctx.strokeText).not.toHaveBeenCalled();
    expect(mock.content()).toContain('车站乘降\n1 / 2 站\n完站率 50.0%');
    expect(mock.content()).not.toContain('真实线形覆盖');
    expect(mock.content()).not.toMatch(/无底图真实线形|按当前筛选范围统计/);
  });

  it.each(['not-ready', 'empty-sections', 'empty-stations', 'filtered-sections', 'missing-coordinate'])(
    'rejects %s before drawing anything', kind => {
      const data = input();
      const changed = kind === 'not-ready' ? { summary: { ...data.summary, ready: false } }
        : kind === 'empty-sections' ? { sections: [] }
        : kind === 'empty-stations' ? { stations: [] }
        : kind === 'filtered-sections' ? { sections: data.sections.map(row => ({ ...row, status: 'retired' as const })) }
        : { stations: data.stations.map(row => ({ ...row, latitude: null })) };
      const mock = mockContext();
      expect(() => drawCompletionMapPoster(mock.ctx, { ...data, ...changed })).toThrow(
        kind === 'not-ready' ? '完乘统计尚未就绪，请完成计算后再导出地图图片。'
          : kind === 'missing-coordinate' ? '当前地图暂不可导出。' : '当前筛选范围没有可导出的线路或车站。');
      expect(mock.ctx.fillRect).not.toHaveBeenCalled();
      expect(mock.ctx.stroke).not.toHaveBeenCalled();
    });

  it('explicitly excludes station completion for basic records when showStations is enabled', () => {
    const data = input(), mock = mockContext();
    drawCompletionMapPoster(mock.ctx, { ...data, showStations: true, summary: { ...data.summary, stationCompletionApplicable: false } });
    expect(mock.ctx.arc).toHaveBeenCalled();
    expect(mock.ctx.strokeText).toHaveBeenCalled();
    expect(mock.content()).toContain('车站乘降\n—\n补录不计完站');
    expect(mock.content()).not.toMatch(/真实线形覆盖|完站率/);
    expect(mock.content()).not.toMatch(/补录口径不计完站|已乘降|未乘降/);
    expect(mock.content()).not.toContain('1 / 2 站');
  });

  it('uses the page legend for station completion and missing track geometry', () => {
    const mock = mockContext();
    drawCompletionMapPoster(mock.ctx, input({ showStations: true, sectionGeometry: null }));
    for (const text of ['暂按车站直连绘制', '已乘降', '未乘降', '1 / 2 站']) expect(mock.content()).toContain(text);
    expect(mock.content()).not.toMatch(/无底图示意|以完乘统计结果为准/);
  });

  it('exports a PNG blob with dimensions and a deterministic filename', async () => {
    const mock = mockContext(), blob = new Blob(['png'], { type: 'image/png' });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mock.ctx as CanvasRenderingContext2D);
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback) {
      expect(this.width).toBe(1600);
      expect(this.height).toBe(1200);
      callback(blob);
    });
    expect(await exportCompletionMapPng(input())).toEqual({ blob,
      filename: 'railrecochina-map-2024-04-01-standard.png', width: 1600, height: 1200,
      trackSections: 1, totalSections: 1 });
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png');
  });

  it('rejects missing Canvas 2D support', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    await expect(exportCompletionMapPng(input())).rejects.toThrow('无法创建 Canvas 2D');
  });

  it('rejects null PNG blobs instead of silently succeeding', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockContext().ctx as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(null));
    await expect(exportCompletionMapPng(input())).rejects.toThrow('地图 PNG 图片生成失败，请重试。');
  });
});
