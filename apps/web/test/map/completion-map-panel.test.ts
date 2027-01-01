import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildStatistics, type CompletionResult } from '../../../../packages/application/completion.mjs';
import CompletionMapPanel from '../../src/map/CompletionMapPanel.vue';
import type { exportCompletionMapPng } from '../../src/map/export-map-png';
import { makeNetwork, makeSection, makeStation } from './fixtures';

const network = makeNetwork({
  cities: [{ id: 'c1', name: '演示甲城' }, { id: 'c2', name: '演示乙城' }],
  operators: [{ id: 'o1', cityId: 'c1', name: '演示城轨', category: 'urban' },
    { id: 'o2', cityId: 'c2', name: '演示国铁', category: 'national' }],
  services: ['o1', 'o2'].map((operatorId, i) => ({ id: `service-${i}`, operatorId,
    name: `演示运营线路${i}`, directions: [], from: '2000-01-01', until: null })),
  memberships: ['hidden-section-a', 'hidden-section-b'].map((sectionId, i) => ({ sectionId,
    serviceId: `service-${i}`, sequence: 1, from: '2000-01-01', until: i === 1 ? '2023-01-01' : null })),
  stations: [0, 1, 2, 3].map(i => makeStation(`hidden-station-${i}`, `演示站${i}`, `SECRET${i}`, 10 + i / 10, 20 + i / 10, i < 2 ? 'c1' : 'c2')),
  lines: ['l1', 'l2'].map((id, i) => ({ id, name: `演示线路${i}`, isLoop: false, directions: [], from: '2000-01-01', until: null })),
  sections: [makeSection('hidden-section-a', 'l1', 'hidden-station-0', 'hidden-station-1'),
    makeSection('hidden-section-b', 'l2', 'hidden-station-2', 'hidden-station-3')],
  policies: { noMileageSections: [], closures: [{ lineId: 'l2', closedOn: '2023-01-01' }], suspensions: [] },
});
const advanced = [{ sectionId: 'hidden-section-a', firstCompletedOn: '2024-01-01' }];
// 合成坐标刻意拉开站距，让全景和单城都能直接开启车站图层。
const twoMetros = makeNetwork({
  cities: [{ id: '010', name: '北京' }, { id: '0316', name: '廊坊' },
    { id: '020', name: '广州' }, { id: '0757', name: '佛山' }],
  stations: [
    makeStation('b1', '动物园', 'B1', 40, 116, '010'),
    makeStation('b2', '北站', 'B2', 40, 116.5, '010'),
    makeStation('l', '东站', 'L', 40, 117, '0316'),
    makeStation('g1', '动物园', 'G1', 23, 113.5, '020'),
    makeStation('g2', '南站', 'G2', 23, 113, '020'),
    makeStation('f', '西站', 'F', 23, 112.5, '0757'),
  ],
  sections: [makeSection('bj', 'l1', 'b1', 'b2'), makeSection('bl', 'l1', 'b2', 'l'),
    makeSection('gz', 'l1', 'g1', 'g2'), makeSection('gf', 'l1', 'g2', 'f')],
});
const derived: CompletionResult = { advanced, basic: [], overall: advanced,
  stations: [{ stationId: 'hidden-station-0', firstCompletedOn: '2024-01-01' }], pending: [], contributions: [],
  statistics: buildStatistics(network, ['hidden-section-a'], ['hidden-station-0'], '2024-04-01') };
type Props = InstanceType<typeof CompletionMapPanel>['$props'];
const wrappers: ReturnType<typeof mountPanel>[] = [];
function mountPanel(overrides: Partial<Props> = {}) {
  return mount(CompletionMapPanel, { props: { network, onDate: '2024-04-01', minDate: '2000-01-01', maxDate: '2025-01-01',
    busy: false, derived, calculation: { kind: 'ready', message: '统计已就绪', retryable: true,
      showsOldResult: false, resultOnDate: '2024-04-01', resultSnapshotId: 'fixture' },
    cityNames: new Map(network.cities.map(row => [row.id, row.name])), sourceKind: 'simulated', attribution: '合成演示数据',
    sectionGeometry: new Map([['hidden-section-a', [[20, 10], [20.1, 10.1]] as const]]), ...overrides } });
}
function setup(overrides: Partial<Props> = {}) { const wrapper = mountPanel(overrides); wrappers.push(wrapper); return wrapper; }
// 两端定出整图范围，中间两站间距约 4 个画布单位，在第 3 次放大时解锁。
const denseNetwork = makeNetwork({ ...network, stations: network.stations.map((station, index) => ({
  ...station, latitude: 10, longitude: [19.9981, 20.0019, 19.5, 20.5][index],
})) });
async function zoomIn(wrapper: ReturnType<typeof setup>, steps = 3) {
  const button = wrapper.findAll('.transit-map__controls button').find(row => row.text() === '放大')!;
  for (let i = 0; i < steps; i++) await button.trigger('click');
}
const result = { blob: new Blob(['png'], { type: 'image/png' }), filename: 'railrecochina-map-2024-04-01-standard.png', width: 1600, height: 1200, trackSections: 1, totalSections: 2 } as const;
function mockUrls() {
  const createObjectURL = vi.fn().mockReturnValue('blob:poster');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', class extends URL { static createObjectURL = createObjectURL; static revokeObjectURL = revokeObjectURL; });
  return { createObjectURL, revokeObjectURL };
}
afterEach(() => { wrappers.splice(0).forEach(wrapper => wrapper.unmount()); vi.unstubAllGlobals(); });

describe('完乘地图主面板', () => {
  it('两地无记录时默认首个都市圈，单城与全景按当前可见站点消歧', async () => {
    const wrapper = setup({ network: twoMetros, derived: { ...derived, advanced: [], overall: [], stations: [] } });
    const range = wrapper.get<HTMLSelectElement>('#map-city');
    expect(range.findAll('option').map(row => row.text())).toEqual([
      '全部城市', '北京·廊坊', '广州·佛山', '北京', '广州', '廊坊', '佛山',
    ]);
    expect(range.element.selectedOptions[0].text).toBe('北京·廊坊');
    expect(wrapper.findAll('.transit-map__section')).toHaveLength(2);
    await range.setValue('010');
    await wrapper.get('#map-stations').setValue(true);
    const label = (id: string) => wrapper.get(`.map-station[data-station-id="${id}"]`).attributes('aria-label');
    expect(label('b1')).toBe('动物园');
    await range.setValue('all');
    expect(label('b1')).toBe('动物园（北京）');
    expect(label('g1')).toBe('动物园（广州）');
    expect(wrapper.findAll('.transit-map__section')).toHaveLength(4);
    await range.setValue('0316');
    expect(wrapper.findAll('.transit-map__section').map(row => row.attributes('data-section-id'))).toEqual(['bl']);
  });
  it('跨市直连和相邻城市距离都能独立成组', async () => {
    const network = makeNetwork({
      cities: twoMetros.cities,
      // 北侧重心相距超过 150 km，南侧两城各有线路但不直连。
      stations: [...twoMetros.stations.map(row => row.id === 'l' ? { ...row, longitude: 119 } : row),
        makeStation('f2', '西南站', 'F2', 22.8, 112.5, '0757')],
      sections: [...twoMetros.sections.slice(0, 3), makeSection('fs', 'l1', 'f', 'f2')],
    });
    const wrapper = setup({ network, derived: null });
    const range = wrapper.get<HTMLSelectElement>('#map-city');
    expect(range.element.selectedOptions[0].text).toBe('北京·廊坊');
    const south = Array.from(range.element.options).find(option => option.text === '广州·佛山')!;
    await range.setValue(south.value);
    expect(wrapper.findAll('.transit-map__section').map(row => row.attributes('data-section-id'))).toEqual(['gz', 'fs']);
  });
  it('统计就绪后按乘车次数选范围，手选全部城市后重算不覆盖，海报与所选范围一致', async () => {
    mockUrls();
    const exportPng = vi.fn<typeof exportCompletionMapPng>().mockResolvedValue(result);
    const wrapper = setup({ network: twoMetros, derived: null, exportPng });
    const range = wrapper.get<HTMLSelectElement>('#map-city');
    expect(range.element.selectedOptions[0].text).toBe('北京·廊坊');
    const completed = ['bj', 'bl', 'gf'].map(sectionId => ({ sectionId, firstCompletedOn: '2024-01-01' }));
    const rides = { ...derived, overall: completed, advanced: completed, stations: [], contributions: [
      { recordId: 'r1', sectionIds: ['bj', 'bl'] }, { recordId: 'r2', sectionIds: ['gf'] },
      { recordId: 'r3', sectionIds: ['gf'] },
    ] };
    await wrapper.setProps({ derived: rides });
    expect(range.element.selectedOptions[0].text).toBe('广州·佛山');
    expect(wrapper.findAll('.map-summary dd')[1].text()).toBe('1 / 2');
    await wrapper.get('.map-export-button').trigger('click');
    await flushPromises();
    expect(exportPng.mock.calls[0][0].scopeLabel).toBe('总体 · 广州·佛山 · 全部制式');
    expect(exportPng.mock.calls[0][0].sections.map(row => row.id)).toEqual(['gz', 'gf']);
    await range.setValue('all');
    await wrapper.setProps({ derived: null });
    await wrapper.setProps({ derived: rides });
    expect(range.element.value).toBe('all');
    expect(wrapper.findAll('.map-summary dd')[1].text()).toBe('3 / 4');
  });
  it('仅有补录时按已乘区间选都市圈，单都市圈仍默认全部城市', () => {
    const basic = [{ sectionId: 'gf', firstCompletedOn: '2024-01-01' }];
    const wrapper = setup({ network: twoMetros, derived: { ...derived, basic, overall: basic, advanced: [], stations: [] } });
    expect(wrapper.get<HTMLSelectElement>('#map-city').element.selectedOptions[0].text).toBe('广州·佛山');
    const local = setup({ network: { ...twoMetros, sections: twoMetros.sections.slice(2) } });
    expect(local.get<HTMLSelectElement>('#map-city').element.value).toBe('all');
    expect(local.findAll('#map-city option').map(row => row.text())).toEqual(['全部城市', '广州', '佛山']);
  });
  it('显示三项摘要、不渲染车站并切换补录口径、传递独立日期', async () => {
    const wrapper = setup();
    const summary = wrapper.get('.map-summary');
    expect(summary.findAll('dt')).toHaveLength(3);
    expect(summary.text()).toContain('1.0 / 2.0 km');
    expect(summary.text()).toContain('50.0%');
    expect(summary.findAll('dt')[2].text()).toBe('已乘降车站 / 总车站');
    expect(summary.findAll('dd').map(row => row.text())).toEqual([expect.stringContaining('1.0 / 2.0 km'), '1 / 2', '1 / 4（25.0%）']);
    expect(wrapper.findAll('.map-station')).toHaveLength(0);
    expect(wrapper.findAll('.transit-map__label')).toHaveLength(0);
    await wrapper.get('#map-layer').setValue('basic');
    expect(summary.text()).toContain('0.0 / 2.0 km');
    expect(summary.findAll('dd')[1].text()).toBe('0 / 2');
    expect(summary.findAll('dd')[2].text()).toBe('—（补录不计完站）');
    await wrapper.get('#map-page-date').setValue('2024-03-01');
    expect(wrapper.emitted('changeDate')).toEqual([['2024-03-01']]);
  });
  it('城市切换重置不存在的制式，废线开关更新范围', async () => {
    const wrapper = setup();
    expect(wrapper.findAll('.transit-map__section')).toHaveLength(2);
    expect(wrapper.get('label[for="map-mode"] span').text()).toBe('制式');
    expect(wrapper.get('#map-mode').findAll('option').map(row => row.text())).toEqual(['全部制式', '城轨', '国铁']);
    await wrapper.get('#map-mode').setValue('urban');
    expect(wrapper.findAll('.transit-map__section')).toHaveLength(1);
    expect(wrapper.findAll('.map-summary dd').map(row => row.text())).toEqual([
      expect.stringContaining('1.0 / 1.0 km'), '1 / 1', '1 / 2（50.0%）',
    ]);
    await wrapper.get('#map-city').setValue('c2');
    expect((wrapper.get('#map-mode').element as HTMLSelectElement).value).toBe('all');
    expect(wrapper.get('#map-mode').text()).toContain('国铁');
    expect(wrapper.get('#map-mode').text()).not.toContain('城轨');
    expect(wrapper.findAll('.transit-map__section')).toHaveLength(1);
    expect(wrapper.findAll('.map-summary dd').map(row => row.text())).toEqual([
      expect.stringContaining('0.0 / 1.0 km'), '0 / 1', '0 / 2（0.0%）',
    ]);
    await wrapper.get('#map-retired').setValue(false);
    expect(wrapper.findAll('.transit-map__section')).toHaveLength(0);
    expect(wrapper.get('.map-export-button').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('没有可导出的区间');
  });
  it('默认关闭车站，不泄漏内部标识', () => {
    const wrapper = setup();
    expect(wrapper.find('.map-station').exists()).toBe(false);
    expect(wrapper.find('.transit-map__section-hit').exists()).toBe(false);
    expect(wrapper.find('.map-detail').exists()).toBe(false);
    expect(wrapper.find('[role="region"]').exists()).toBe(false);
    expect(wrapper.text()).not.toMatch(/SECRET|hidden-station|hidden-section|stationId|sectionId/);
  });
  it('密集范围禁用开关，放大解锁，缩小收起并在再次放大时恢复偏好', async () => {
    const wrapper = setup({ network: denseNetwork, sectionGeometry: null });
    await wrapper.vm.$nextTick();
    const toggle = wrapper.get<HTMLInputElement>('#map-stations');
    expect(toggle.attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('放大地图后可显示车站');
    expect(wrapper.findAll('.map-station')).toHaveLength(0);
    await zoomIn(wrapper);
    expect(toggle.attributes('disabled')).toBeUndefined();
    expect(toggle.element.checked).toBe(false);
    await toggle.setValue(true);
    expect(wrapper.findAll('.map-station').length).toBeGreaterThan(0);
    expect(wrapper.find('.transit-map__label').exists()).toBe(true);
    expect(wrapper.find('.map-legend [data-status="visited"]').exists()).toBe(true);
    expect(wrapper.find('.map-legend [data-status="unvisited"]').exists()).toBe(true);
    await wrapper.get('.map-station[data-station-id="hidden-station-0"]').trigger('click');
    expect(wrapper.get('.map-station-detail').text()).toContain('演示站0');
    await wrapper.findAll('.transit-map__controls button').find(row => row.text() === '缩小')!.trigger('click');
    expect(toggle.attributes('disabled')).toBeDefined();
    expect(toggle.element.checked).toBe(false);
    expect(wrapper.findAll('.map-station')).toHaveLength(0);
    expect(wrapper.find('.transit-map__label').exists()).toBe(false);
    expect(wrapper.find('.map-station-detail').exists()).toBe(false);
    expect(wrapper.find('.map-legend [data-status="visited"]').exists()).toBe(false);
    await zoomIn(wrapper, 1);
    expect(toggle.element.checked).toBe(true);
    expect(wrapper.findAll('.map-station').length).toBeGreaterThan(0);
    expect(wrapper.find('.map-station-detail').exists()).toBe(false);
    await toggle.setValue(false);
    expect(wrapper.findAll('.map-station')).toHaveLength(0);
  });
  it('稀疏范围直接开启，点击和回车展示乘降详情，关闭或筛选清除选中态', async () => {
    const wrapper = setup();
    await wrapper.vm.$nextTick();
    expect(wrapper.get('#map-stations').attributes('disabled')).toBeUndefined();
    await wrapper.get('#map-stations').setValue(true);
    await wrapper.get('.map-station[data-station-id="hidden-station-0"] .map-station__dot').trigger('click');
    const detail = wrapper.get('.map-station-detail');
    expect(detail.text()).toContain('演示站0');
    expect(detail.text()).toContain('已乘降');
    expect(detail.text()).toContain('2024-01-01');
    expect(detail.text()).not.toMatch(/SECRET|hidden-station/);
    await detail.get('button').trigger('click');
    expect(wrapper.find('.map-station-detail').exists()).toBe(false);
    await wrapper.get('.map-station[data-station-id="hidden-station-1"]').trigger('keydown', { key: 'Enter' });
    expect(wrapper.get('.map-station-detail').text()).toContain('演示站1');
    expect(wrapper.get('.map-station-detail').text()).toContain('未乘降');
    expect(wrapper.get('.map-station-detail').text()).not.toContain('2024-01-01');
    await wrapper.get('#map-stations').setValue(false);
    expect(wrapper.find('.map-station-detail').exists()).toBe(false);
    await wrapper.get('#map-stations').setValue(true);
    await wrapper.get('.map-station[data-station-id="hidden-station-0"]').trigger('click');
    await wrapper.get('#map-mode').setValue('national');
    expect(wrapper.find('.map-station-detail').exists()).toBe(false);
    await wrapper.get('#map-mode').setValue('all');
    expect(wrapper.find('.map-station-detail').exists()).toBe(false);
  });
  it('仅补录显示中性车站，隐藏完站图例并说明补录不计完站', async () => {
    const wrapper = setup();
    await wrapper.vm.$nextTick();
    await wrapper.get('#map-stations').setValue(true);
    await wrapper.get('#map-layer').setValue('basic');
    expect(wrapper.findAll('.map-station')).toHaveLength(4);
    expect(wrapper.find('.map-legend [data-status="visited"]').exists()).toBe(false);
    expect(wrapper.find('.map-legend [data-status="unvisited"]').exists()).toBe(false);
    const dots = wrapper.findAll('.map-station__dot');
    expect(new Set(dots.map(dot => dot.attributes('fill'))).size).toBe(1);
    await wrapper.get('.map-station[data-station-id="hidden-station-0"]').trigger('click');
    expect(wrapper.get('.map-station-detail').text()).toContain('补录不计完站');
    expect(wrapper.get('.map-station-detail').text()).not.toContain('2024-01-01');
  });
  it('导出按完整筛选范围判断车站，稀疏开启时包含车站，密集整图自动省略', async () => {
    mockUrls();
    const exportPng = vi.fn<typeof exportCompletionMapPng>().mockResolvedValue(result);
    const sparse = setup({ exportPng });
    await sparse.get('#map-mode').setValue('urban');
    expect(sparse.get('#map-stations').attributes('disabled')).toBeUndefined();
    await sparse.get('#map-stations').setValue(true);
    await sparse.get('.map-export-button').trigger('click'); await flushPromises();
    expect(exportPng.mock.calls[0][0].showStations).toBe(true);
    expect(exportPng.mock.calls[0][0].scopeLabel).toBe('总体 · 全部城市 · 城轨');
    expect(exportPng.mock.calls[0][0].stations).toHaveLength(2);
    await sparse.get('#map-stations').setValue(false);
    await sparse.get('.map-export-button').trigger('click'); await flushPromises();
    expect(exportPng.mock.calls[1][0].showStations).toBe(false);
    const dense = setup({ network: denseNetwork, sectionGeometry: null, exportPng });
    await zoomIn(dense);
    await dense.get('#map-stations').setValue(true);
    expect(dense.findAll('.map-station').length).toBeGreaterThan(0);
    await dense.get('.map-export-button').trigger('click'); await flushPromises();
    expect(exportPng.mock.calls[2][0].showStations).toBe(false);
    expect(exportPng.mock.calls[2][0].scopeLabel).toBe('总体 · 全部城市 · 全部制式');
    expect(exportPng.mock.calls[2][0].stations).toHaveLength(4);
    expect(exportPng.mock.calls[2][0].sections).toHaveLength(2);
  });
  it('防重复导出，显示预览及下载，并在重新导出、关闭、卸载时释放 URL', async () => {
    const urls = mockUrls();
    let resolve!: (value: typeof result) => void;
    const exportPng = vi.fn<typeof exportCompletionMapPng>().mockImplementationOnce(() => new Promise(done => { resolve = done; })).mockResolvedValue(result);
    const wrapper = setup({ exportPng });
    const button = wrapper.get('.map-export-button');
    await button.trigger('click');
    expect(button.attributes('disabled')).toBeDefined();
    expect(button.text()).toBe('正在生成图片…');
    await button.trigger('click');
    expect(exportPng).toHaveBeenCalledTimes(1);
    expect(exportPng.mock.calls[0][0]).toMatchObject({ preset: 'standard', includeRetired: true, summary: { completedSections: 1 } });
    resolve(result); await flushPromises();
    expect(wrapper.get('img').attributes('src')).toBe('blob:poster');
    expect(wrapper.get('a[download]').attributes()).toMatchObject({ href: 'blob:poster', download: 'railrecochina-map-2024-04-01-standard.png' });
    await button.trigger('click'); await flushPromises();
    expect(urls.revokeObjectURL).toHaveBeenCalledTimes(1);
    await wrapper.findAll('button').find(row => row.text() === '关闭预览')!.trigger('click');
    expect(wrapper.find('img').exists()).toBe(false);
    expect(urls.revokeObjectURL).toHaveBeenCalledTimes(2);
    await button.trigger('click'); await flushPromises();
    wrapper.unmount();
    expect(urls.revokeObjectURL).toHaveBeenCalledTimes(3);
  });
  it('preserves filters after export failure and allows retry', async () => {
    mockUrls();
    const exportPng = vi.fn<typeof exportCompletionMapPng>().mockRejectedValueOnce(new Error('演示导出失败')).mockResolvedValue(result);
    const wrapper = setup({ exportPng });
    await wrapper.get('#map-mode').setValue('urban');
    await wrapper.get('.map-export-button').trigger('click'); await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('演示导出失败');
    expect((wrapper.get('#map-mode').element as HTMLSelectElement).value).toBe('urban');
    await wrapper.get('[role="alert"] button').trigger('click'); await flushPromises();
    expect(exportPng).toHaveBeenCalledTimes(2);
    expect(wrapper.find('img').exists()).toBe(true);
  });
  it('统计未就绪或快照失败时禁止导出并提供重算', async () => {
    const exportPng = vi.fn<typeof exportCompletionMapPng>();
    const wrapper = setup({ derived: null, exportPng });
    expect(wrapper.findAll('.map-summary dd')[2].text()).toBe('—');
    expect(wrapper.get('.map-export-button').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('统计未就绪');
    await wrapper.findAll('button').find(row => row.text() === '重新计算')!.trigger('click');
    expect(wrapper.emitted('recalculate')).toEqual([[]]);
    await wrapper.setProps({ derived, snapshotError: '演示快照加载失败' });
    expect(wrapper.get('[role="alert"]').text()).toContain('演示快照加载失败');
    expect(wrapper.get('.map-export-button').attributes('disabled')).toBeDefined();
    expect(exportPng).not.toHaveBeenCalled();
  });
  it('卸载后完成的导出不会创建无法释放的 URL', async () => {
    const urls = mockUrls();
    let resolve!: (value: typeof result) => void;
    const wrapper = setup({ exportPng: () => new Promise(done => { resolve = done; }) });
    await wrapper.get('.map-export-button').trigger('click'); wrapper.unmount();
    resolve(result); await flushPromises();
    expect(urls.createObjectURL).not.toHaveBeenCalled();
  });
});
