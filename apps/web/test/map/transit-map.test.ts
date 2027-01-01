import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import TransitMap from '../../src/map/TransitMap.vue';
import type { SectionStatus } from '../../src/map/types';
import { makeNetwork, makeStation, twoStationNetwork } from './fixtures';

type MapProps = InstanceType<typeof TransitMap>['$props'];

const mountMap = (props: Partial<MapProps> = {}) => mount(TransitMap, { props: { network: twoStationNetwork(), ...props } });

function pointerMap(toLocal = (x: number, y: number) => ({ x, y })) {
  const wrapper = mountMap();
  const svg = wrapper.get('svg.transit-map__canvas').element as SVGSVGElement;
  svg.getScreenCTM = (() => ({ inverse: () => ({}) })) as unknown as SVGSVGElement['getScreenCTM'];
  svg.createSVGPoint = (() => {
    const point = { x: 0, y: 0, matrixTransform: () => toLocal(point.x, point.y) };
    return point;
  }) as unknown as SVGSVGElement['createSVGPoint'];
  const captured = new Set<number>();
  svg.setPointerCapture = id => { captured.add(id); };
  svg.hasPointerCapture = id => captured.has(id);
  svg.releasePointerCapture = id => { captured.delete(id); };
  const pointer = async (type: string, id: number, x: number, y: number, target: Element = svg) => {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
    Object.defineProperty(event, 'pointerId', { value: id });
    target.dispatchEvent(event);
    await wrapper.vm.$nextTick();
  };
  const transform = () => (wrapper.get('.transit-map__viewport').attributes('transform')!
    .match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi) ?? []).map(Number);
  const pinch = async () => {
    await pointer('pointerdown', 1, 100, 100);
    await pointer('pointerdown', 2, 200, 100);
    await pointer('pointermove', 1, 50, 100);
    await pointer('pointermove', 2, 250, 100);
  };
  const click = async () => {
    wrapper.get('.map-station').element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await wrapper.vm.$nextTick();
  };
  return { wrapper, pointer, transform, pinch, click };
}

describe('双指地图手势', () => {
  it('跨区域视图可用按钮与滚轮放大到 64 倍，收窄投影后恢复 12 倍上限', async () => {
    const map = pointerMap();
    await map.wrapper.setProps({ network: twoStationNetwork({ latitudesLongitudes: [[23, 113], [40, 116]] }) });
    const zoomIn = map.wrapper.get('button');
    for (let index = 0; index < 9; index++) await zoomIn.trigger('click');
    expect(map.transform()[2]).toBeGreaterThan(12);
    const svg = map.wrapper.get('svg').element;
    svg.dispatchEvent(new WheelEvent('wheel', { cancelable: true, deltaY: -5000, clientX: 100, clientY: 100 }));
    await map.wrapper.vm.$nextTick();
    expect(map.transform()[2]).toBe(64);
    expect(zoomIn.attributes('disabled')).toBeDefined();
    await map.wrapper.setProps({ network: twoStationNetwork() });
    expect(map.transform()[2]).toBe(12);
    expect(zoomIn.attributes('disabled')).toBeDefined();
  });

  it('跨区域视图双指缩放同样遵守 64 倍上限', async () => {
    const map = pointerMap();
    await map.wrapper.setProps({ network: twoStationNetwork({ latitudesLongitudes: [[23, 113], [40, 116]] }) });
    await map.pinch();
    await map.pointer('pointermove', 2, 10000, 100);
    expect(map.transform()[2]).toBe(64);
  });

  it('双指拉开放大并保持两指中点对应的地图位置', async () => {
    const map = pointerMap();
    await map.pinch();
    const [x, y, scale] = map.transform();
    expect(scale).toBeCloseTo(2);
    expect(x + 150 * scale).toBeCloseTo(150);
    expect(y + 100 * scale).toBeCloseTo(100);
  });

  it('双指捏合缩小并遵守原有缩放上下界', async () => {
    const map = pointerMap();
    await map.pinch();
    await map.pointer('pointermove', 1, 100, 100);
    await map.pointer('pointermove', 2, 200, 100);
    expect(map.transform()[2]).toBeCloseTo(1);
    await map.pointer('pointermove', 1, 145, 100);
    expect(map.transform()[2]).toBe(1);
    await map.pointer('pointermove', 2, 10000, 100);
    expect(map.transform()[2]).toBe(12);
  });

  it('将中点从屏幕坐标转换到 SVG viewBox 后再锚定缩放', async () => {
    const map = pointerMap((x, y) => ({ x: (x - 20) * 2, y: (y - 30) * 2 }));
    await map.pinch();
    const [x, y, scale] = map.transform();
    expect(scale).toBeCloseTo(2);
    expect(x + 260 * scale).toBeCloseTo(260);
    expect(y + 140 * scale).toBeCloseTo(140);
  });

  it('双指中点移动会同时平移地图', async () => {
    const map = pointerMap();
    await map.pointer('pointerdown', 1, 100, 100);
    await map.pointer('pointerdown', 2, 200, 100);
    await map.pointer('pointermove', 2, 220, 130);
    const [tx, ty, zoom] = map.transform();
    expect(tx + 150 * zoom).toBeCloseTo(160);
    expect(ty + 100 * zoom).toBeCloseTo(115);
    await map.pointer('pointermove', 1, 120, 130);
    const [x, y, scale] = map.transform();
    expect(scale).toBeCloseTo(1);
    expect(x).toBeCloseTo(20);
    expect(y).toBeCloseTo(30);
  });

  it('双指结束后两次指针点击都不会误选站点，后续正常点击可选', async () => {
    const map = pointerMap();
    await map.pinch();
    await map.pointer('pointerup', 2, 250, 100);
    await map.click();
    await map.pointer('pointerup', 1, 50, 100);
    await map.click();
    expect(map.wrapper.emitted('select')).toBeUndefined();
    await map.pointer('pointerdown', 3, 100, 100);
    await map.pointer('pointermove', 3, 104, 100);
    await map.pointer('pointerup', 3, 104, 100);
    await map.click();
    expect(map.wrapper.emitted('select')).toEqual([['s1']]);
  });

  it('鼠标拖拽结束不会误选车站，键盘和下一次正常点击仍可选', async () => {
    const map = pointerMap();
    const hit = map.wrapper.get('.map-station__hit').element;
    await map.pointer('pointerdown', 1, 100, 100, hit);
    await map.pointer('pointermove', 1, 120, 115);
    await map.pointer('pointerup', 1, 120, 115);
    expect(map.transform()).toEqual([20, 15, 1]);
    await map.click();
    expect(map.wrapper.emitted('select')).toBeUndefined();
    await map.wrapper.get('.map-station').trigger('keydown', { key: 'Enter' });
    expect(map.wrapper.emitted('select')).toEqual([['s1']]);
    await map.pointer('pointerdown', 2, 120, 115, hit);
    await map.pointer('pointerup', 2, 120, 115);
    await map.click();
    expect(map.wrapper.emitted('select')).toEqual([['s1'], ['s1']]);
  });

  it.each(['pointerup', 'pointercancel', 'lostpointercapture'])('%s 后剩余一指原地不跳变，再移动可继续拖拽', async type => {
    const map = pointerMap();
    await map.pinch();
    const before = map.transform();
    await map.pointer(type, 1, 50, 100);
    await map.pointer('pointermove', 1, 0, 0);
    expect(map.transform()).toEqual(before);
    await map.pointer('pointermove', 2, 250, 100);
    expect(map.transform()).toEqual(before);
    await map.pointer('pointermove', 2, 260, 110);
    expect(map.transform()[0]).toBeCloseTo(before[0] + 10);
    expect(map.transform()[1]).toBeCloseTo(before[1] + 10);
    expect(map.transform()[2]).toBeCloseTo(before[2]);
    await map.pointer(type, 2, 260, 110);
    const ended = map.transform();
    await map.pointer('pointermove', 2, 300, 150);
    expect(map.transform()).toEqual(ended);
  });

  it('子元素交出隐式捕获时不丢失双指，单指仍保留 5px 点击阈值', async () => {
    const map = pointerMap();
    const hit = map.wrapper.get('.map-station__hit').element;
    await map.pointer('pointerdown', 1, 100, 100, hit);
    await map.pointer('pointermove', 1, 104, 100);
    expect(map.transform()).toEqual([0, 0, 1]);
    await map.pointer('pointermove', 1, 105, 100);
    expect(map.transform()).toEqual([5, 0, 1]);
    await map.pointer('pointerdown', 2, 205, 100, hit);
    await map.pointer('lostpointercapture', 1, 105, 100, hit);
    await map.pointer('lostpointercapture', 2, 205, 100, hit);
    await map.pointer('pointermove', 2, 305, 100);
    expect(map.transform()[2]).toBeCloseTo(2);
  });
});

describe('相连区间的虚线', () => {
  // 90px 画布扣除两端各 24px 留白，九段分别长 3–7px，模拟整网视图下的高明线。
  const stations = [0, 3, 8, 12, 19, 22, 28, 32, 37, 42].map((longitude, i) =>
    ({ id: `s${i}`, longitude, latitude: 10 }));
  const sections = stations.slice(1).map((to, i) => ({
    id: `r${i}`, lineId: 'tram', fromStationId: stations[i].id, toStationId: to.id, status: 'retired' as const,
    coordinates: [[stations[i].longitude, 10], [to.longitude, 10]] as const,
  }));
  const props = { stations, width: 90, includeRetired: true, showStations: false };

  it('乱序短区间只起笔一次，保留每段身份、线型和原区间数', () => {
    const wrapper = mountMap({ ...props, sections: [7, 2, 4, 6, 0, 1, 3, 5, 8].map(i => sections[i]) });
    for (const { id } of sections) {
      const path = wrapper.get(`path[data-section-id="${id}"]`);
      expect(path.attributes('stroke-linecap')).toBe('butt');
      expect(path.attributes('stroke-dasharray')).toBe('4 4');
    }
    const paths = wrapper.findAll('.transit-map__section:not([display="none"])');
    expect(paths).toHaveLength(1);
    const d = paths[0].attributes('d')!;
    expect(d.match(/M/g)).toHaveLength(1);
    const xs = [...d.matchAll(/[ML] ([\d.]+)/g)].map(match => Math.round(Number(match[1])));
    if (xs[0] > xs.at(-1)!) xs.reverse();
    expect(xs).toEqual(stations.map(station => 24 + station.longitude));
    expect(wrapper.get('desc').text()).toContain('9 个区间');
  });

  it('跨线路、完成样式变化、端点不相接时分别起笔，实线仍用圆头', () => {
    const wrapper = mountMap({ ...props, sections: [
      { ...sections[0], lineId: 'other', completion: 'uncompleted' }, { ...sections[1], completion: 'uncompleted' },
      { ...sections[2], completion: 'completed' }, { ...sections[4], completion: 'completed' },
      { ...sections[5], status: 'operated' },
    ] });
    expect(wrapper.findAll('.transit-map__section:not([display="none"])')).toHaveLength(5);
    expect(wrapper.get('[data-section-id="r5"]').attributes('stroke-linecap')).toBe('round');
  });
});

describe('可访问性与语义结构', () => {
  it('svg 带 role=img 与 title/desc，并互相通过 aria-labelledby 关联', () => {
    const wrapper = mountMap();
    const svg = wrapper.find('svg');
    expect(svg.exists()).toBe(true);
    expect(svg.attributes('role')).toBe('img');
    const titleId = svg.find('title').attributes('id');
    const descId = svg.find('desc').attributes('id');
    expect(titleId).toBeTruthy();
    expect(descId).toBeTruthy();
    expect(svg.attributes('aria-labelledby')).toBe(`${titleId} ${descId}`);
    expect(svg.find('title').text()).toBe('线路示意图');
    expect(svg.find('desc').text()).toContain('2 个车站');
    expect(svg.find('desc').text()).toContain('无底图');
  });

  it('每个车站都是可聚焦按钮并带可读名称', () => {
    const wrapper = mountMap();
    const stations = wrapper.findAll('g.map-station');
    expect(stations).toHaveLength(2);
    for (const station of stations) {
      expect(station.attributes('tabindex')).toBe('0');
      expect(station.attributes('role')).toBe('button');
      expect(station.attributes('aria-label')).toBeTruthy();
    }
    expect(stations[1].attributes('aria-label')).toContain('新宿');
  });

  it('选中态同时用 aria-pressed 与额外圆环表达，不只靠颜色', () => {
    const wrapper = mountMap({ selectedStationId: 's2' });
    const selected = wrapper.find('.map-station--selected');
    expect(selected.attributes('data-station-id')).toBe('s2');
    expect(selected.attributes('aria-pressed')).toBe('true');
    expect(selected.attributes('aria-label')).toContain('已选中');
    expect(selected.find('.map-station__ring').exists()).toBe(true);
  });

  it('图例用线型（非颜色）区分区间状态', () => {
    const wrapper = mountMap();
    expect(wrapper.findAll('.map-legend__item')).toHaveLength(3);
    const dashFor = (status: SectionStatus): string | undefined =>
      wrapper.find(`.map-legend__item[data-status="${status}"] line`).attributes('stroke-dasharray');
    expect(dashFor('operated')).toBeUndefined();
    expect(dashFor('temporary')).toBe('7 5');
    expect(wrapper.find('.map-legend__item[data-status="retired"]').exists()).toBe(false);
    expect(wrapper.find('desc').text()).not.toContain('废线');
  });

  it('临时停运区间本身带虚线，颜色不是唯一编码', () => {
    const network = twoStationNetwork({
      policies: {
        noMileageSections: [], closures: [],
        suspensions: [{ lineId: 'l1', sectionIds: ['sec1'], from: '2020-01-01', until: '2099-01-01' }],
      },
    });
    const wrapper = mountMap({ network });
    const path = wrapper.find('.transit-map__section');
    expect(path.attributes('data-status')).toBe('temporary');
    expect(path.attributes('stroke-dasharray')).toBe('7 5');
  });

  it('显示坐标来源署名且链接可点击', () => {
    const wrapper = mountMap();
    expect(wrapper.find('.transit-map__note').exists()).toBe(false);
    expect(wrapper.get('.transit-map__attribution').text()).toContain('坐标及线形来源：Wikipedia / OpenStreetMap（WGS-84） ·');
    const link = wrapper.find('.transit-map__attribution a');
    expect(link.attributes('href')).toBe('https://www.openstreetmap.org/copyright');
    expect(link.text()).toBe('© OpenStreetMap contributors');
  });
});

describe('交互', () => {
  it('平移到稀疏区域后只按视口内的车站解锁，海报仍按密集整图判断', async () => {
    const map = pointerMap();
    await map.wrapper.setProps({ stations: [0, 0.005, 1].map((longitude, i) => ({
      id: `p${i}`, latitude: 10, longitude,
    })) });
    const visibility = () => map.wrapper.emitted('stationVisibility')?.at(-1)?.[0];
    expect(visibility()).toEqual({ viewport: 'crowded', fullMapClear: false });
    await map.pointer('pointerdown', 1, 100, 100);
    await map.pointer('pointermove', 1, 60, 100);
    await map.pointer('pointerup', 1, 60, 100);
    expect(visibility()).toEqual({ viewport: 'clear', fullMapClear: false });
  });

  it('点击车站触发 select 事件', async () => {
    const wrapper = mountMap();
    await wrapper.find('.map-station').trigger('click');
    expect(wrapper.emitted('select')).toEqual([['s1']]);
  });

  it('回车与空格都能选中，键盘与鼠标等价', async () => {
    const wrapper = mountMap();
    const stations = wrapper.findAll('.map-station');
    await stations[0].trigger('keydown', { key: 'Enter' });
    await stations[1].trigger('keydown', { key: ' ' });
    expect(wrapper.emitted('select')).toEqual([['s1'], ['s2']]);
  });

  it('一次选择只通知 onSelect 一次', async () => {
    const onSelect = vi.fn();
    const wrapper = mountMap({ onSelect });
    await wrapper.find('.map-station').trigger('click');
    expect(onSelect).toHaveBeenCalledWith('s1');
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('select')).toEqual([['s1']]);
  });

  it('高亮区间用更粗的线宽表达，仍是同一状态线型', () => {
    const wrapper = mountMap({ highlightSectionIds: ['sec1'] });
    const path = wrapper.find('.transit-map__section');
    expect(path.attributes('stroke-width')).toBe('4');
    expect(path.attributes('stroke')).toBe('#0f766e');
  });
});

describe('降级与空状态', () => {
  it('缺坐标时禁用地图，不画任何图形或显示空提示', () => {
    const network = twoStationNetwork({
      latitudesLongitudes: [
        [35.681236, 139.767125],
        [null, null],
      ],
    });
    const wrapper = mountMap({ network });
    expect(wrapper.find('svg').exists()).toBe(false);
    expect(wrapper.find('.transit-map__stations').exists()).toBe(false);
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    expect(wrapper.find('.transit-map').exists()).toBe(false);
  });

  it('空站点子集显示空状态说明', () => {
    const wrapper = mountMap({ stations: [] });
    expect(wrapper.find('svg').exists()).toBe(false);
    expect(wrapper.get('[role="status"]').text()).toBe('当前选择范围内无可展示内容。');
  });

  it('拆分站按目标身份分别渲染标签', () => {
    const network = makeNetwork({
      stations: [makeStation('s1', '新宿', 'SJK-A', 35.69, 139.7), makeStation('s2', '新宿', 'SJK-B', 35.6, 139.7)],
    });
    const wrapper = mountMap({ network });
    const texts = wrapper.findAll('.transit-map__label').map(label => label.text());
    expect(texts).toContain('新宿（SJK-A）');
    expect(texts).toContain('新宿（SJK-B）');
  });

  it('同坐标的站各渲染一个标签，不触发省略提示', () => {
    const network = makeNetwork({
      stations: [makeStation('s1', '甲', 'A', 35.68, 139.76), makeStation('s2', '乙', 'B', 35.68, 139.76)],
    });
    const wrapper = mountMap({ network });
    // 同一点放不下两个同侧标签：第二个退到另一侧，因此两个都渲染、没有省略。
    expect(wrapper.findAll('.transit-map__label')).toHaveLength(2);
    expect(wrapper.find('.map-legend__note').exists()).toBe(false);
  });
});

describe('尺寸与响应式', () => {
  it('不写死像素宽高，靠 viewBox 等比缩放，窄屏不会横向撑破', () => {
    const wrapper = mountMap({ width: 390, height: 260 });
    const svg = wrapper.find('svg');
    expect(svg.attributes('width')).toBeUndefined();
    expect(svg.attributes('height')).toBeUndefined();
    expect(svg.attributes('viewBox')).toBe('0 0 390 260');
    expect(svg.attributes('preserveAspectRatio')).toBe('xMidYMid meet');
    expect(wrapper.find('.transit-map__canvas').exists()).toBe(true);
  });

  it('投影类型可注入，切换后同一网络仍能渲染', () => {
    const wrapper = mountMap({ projection: 'equirectangular' });
    expect(wrapper.find('svg').exists()).toBe(true);
    expect(wrapper.findAll('.map-station')).toHaveLength(2);
  });
});

it('renders multi-point track color, fallback geometry and zoom/reset controls', async () => {
  const base = twoStationNetwork();
  const network = { ...base, lines: base.lines.map(line => ({ ...line, color: '#123456' })) };
  const wrapper = mountMap({ network, sectionGeometry: new Map([['sec1', [[10, 20], [10.5, 21], [11, 20]] as const]]) });
  const path = wrapper.get('.transit-map__section');
  expect(path.attributes('data-geometry')).toBe('osm-track');
  expect(path.attributes('stroke')).toBe('#123456');
  expect(path.attributes('d')!.match(/L/g)).toHaveLength(2);
  const viewport = wrapper.get('.transit-map__viewport');
  const initial = viewport.attributes('transform');
  const buttons = wrapper.findAll('button');
  await buttons[0].trigger('click');
  expect(viewport.attributes('transform')).not.toBe(initial);
  await buttons[1].trigger('click');
  expect(viewport.attributes('transform')).toBe(initial);
  await buttons[0].trigger('click');
  await buttons[2].trigger('click');
  expect(viewport.attributes('transform')).toBe(initial);
  await wrapper.setProps({ sectionGeometry: null });
  expect(path.attributes('data-geometry')).toBe('fallback-straight');
});


describe('completion rendering', () => {
  it('renders visible paths without section hit targets', () => {
    const wrapper = mountMap();
    expect(wrapper.findAll('.transit-map__sections path')).toHaveLength(1);
    expect(wrapper.find('.transit-map__section-hit').exists()).toBe(false);
    expect(wrapper.find('.transit-map__section-hits').exists()).toBe(false);
  });

  it('renders completion legends only when requested', async () => {
    const wrapper = mountMap({ showCompletionLegend: true, showStationCompletionLegend: true, includeRetired: true });
    const legend = wrapper.get('.map-legend');
    for (const text of ['已乘坐区间（线路色粗线）', '未乘坐区间（浅灰细线）', '已乘降（实心青绿点）',
      '未乘降（白底灰边点）', '临时停运（虚线）', '废线区间（点线）']) expect(legend.text()).toContain(text);
    await wrapper.setProps({ showStationCompletionLegend: false, includeRetired: false });
    expect(legend.text()).not.toContain('已乘降');
    expect(legend.text()).not.toContain('未乘降');
    expect(legend.text()).not.toContain('废线区间');
    await wrapper.setProps({ showCompletionLegend: false });
    expect(legend.findAll('.map-legend__item')).toHaveLength(3);
  });

  it('distinguishes visited and unvisited stations while preserving neutral appearance', async () => {
    const wrapper = mountMap({ stations: [
      { id: 's1', latitude: 10, longitude: 20, completion: 'visited' },
      { id: 's2', latitude: 11, longitude: 21, completion: 'unvisited' },
      { id: 'synthetic-neutral', latitude: 12, longitude: 22 },
    ] });
    const dots = wrapper.findAll('.map-station__dot');
    expect(dots.map(dot => [dot.attributes('r'), dot.attributes('fill'), dot.attributes('stroke')]))
      .toEqual([['5', '#0f766e', '#ffffff'], ['3.2', '#ffffff', '#94a3b8'], ['4', '#0f172a', '#0f766e']]);
    await wrapper.setProps({ selectedStationId: 's1', highlightStationId: 's2' });
    expect(dots[0].attributes('r')).toBe('6');
    expect(dots[1].attributes('r')).toBe('5');
  });

  it('hides stations, labels, and station legend items when showStations is false', () => {
    const wrapper = mountMap({ showStations: false, showCompletionLegend: true, showStationCompletionLegend: true });
    expect(wrapper.findAll('.map-station')).toHaveLength(0);
    expect(wrapper.findAll('.transit-map__label')).toHaveLength(0);
    expect(wrapper.get('.map-legend').text()).not.toContain('车站');
    expect(wrapper.get('.map-legend').text()).not.toContain('已乘降');
    expect(wrapper.get('svg desc').text()).not.toContain('个车站');
  });

  it('keeps finite pan/zoom transforms after pointer drag when DOMPoint uses prototype getters', async () => {
    const wrapper = mountMap({ showStations: false });
    const svg = wrapper.get('svg.transit-map__canvas').element as SVGSVGElement;
    const makeDomPoint = (x: number, y: number) => Object.create({
      get x() { return x; },
      get y() { return y; },
      matrixTransform() { return makeDomPoint(x, y); },
    });
    svg.getScreenCTM = (() => ({ inverse: () => ({}) })) as unknown as SVGSVGElement['getScreenCTM'];
    svg.createSVGPoint = (() => {
      let px = 0, py = 0;
      return {
        get x() { return px; }, set x(v: number) { px = v; },
        get y() { return py; }, set y(v: number) { py = v; },
        matrixTransform() { return makeDomPoint(px, py); },
      };
    }) as unknown as SVGSVGElement['createSVGPoint'];
    svg.setPointerCapture = () => {};
    svg.hasPointerCapture = () => false;
    svg.releasePointerCapture = () => {};

    const dispatchPointer = (type: string, clientX: number, clientY: number) => {
      const event = new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      svg.dispatchEvent(event);
    };
    dispatchPointer('pointerdown', 100, 100);
    dispatchPointer('pointermove', 140, 120);
    dispatchPointer('pointerup', 140, 120);
    svg.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120, deltaMode: 0, clientX: 200, clientY: 160 }));
    await wrapper.vm.$nextTick();

    const transform = wrapper.get('.transit-map__viewport').attributes('transform') ?? '';
    expect(transform).not.toContain('NaN');
    expect(transform).toMatch(/^translate\(-?\d+(?:\.\d+)? -?\d+(?:\.\d+)?\) scale\((?!1\))\d+(?:\.\d+)?\)$/);
  });
});
