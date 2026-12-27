import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildStatistics, type CompletionResult } from '../../../../packages/application/completion.mjs';
import CompletionMapPanel from '../../src/map/CompletionMapPanel.vue';
import type { exportCompletionMapPng } from '../../src/map/export-map-png';
import { makeNetwork, makeSection, makeStation } from './fixtures';

const network = makeNetwork({
  cities: [{ id: 'c1', name: '演示甲城' }, { id: 'c2', name: '演示乙城' }], operators: [], services: [],
  stations: [0, 1, 2, 3].map(i => makeStation(`hidden-station-${i}`, `演示站${i}`, `SECRET${i}`, 10 + i / 10, 20 + i / 10, i < 2 ? 'c1' : 'c2')),
  lines: ['l1', 'l2'].map((id, i) => ({ id, name: `演示线路${i}`, isLoop: false, directions: [], from: '2000-01-01', until: null })),
  sections: [makeSection('hidden-section-a', 'l1', 'hidden-station-0', 'hidden-station-1'),
    makeSection('hidden-section-b', 'l2', 'hidden-station-2', 'hidden-station-3')],
  policies: { noMileageSections: [], closures: [{ lineId: 'l2', closedOn: '2023-01-01' }], suspensions: [] },
});
const advanced = [{ sectionId: 'hidden-section-a', firstCompletedOn: '2024-01-01' }];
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
const result = { blob: new Blob(['png'], { type: 'image/png' }), filename: 'railrecochina-map-2024-04-01-standard.png', width: 1600, height: 1200, trackSections: 1, totalSections: 2 } as const;
function mockUrls() {
  const createObjectURL = vi.fn().mockReturnValue('blob:poster');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', class extends URL { static createObjectURL = createObjectURL; static revokeObjectURL = revokeObjectURL; });
  return { createObjectURL, revokeObjectURL };
}
afterEach(() => { wrappers.splice(0).forEach(wrapper => wrapper.unmount()); vi.unstubAllGlobals(); });

describe('完乘地图主面板', () => {
  it('显示三项摘要、不渲染车站并切换补录口径、传递独立日期', async () => {
    const wrapper = setup();
    const summary = wrapper.get('.map-summary');
    expect(summary.findAll('dt')).toHaveLength(3);
    expect(summary.text()).toContain('1.0 / 2.0 km');
    expect(summary.text()).toContain('50.0%');
    expect(summary.findAll('dd').map(row => row.text())).toEqual([expect.stringContaining('1.0 / 2.0 km'), '1 / 2', '1 / 2']);
    expect(wrapper.findAll('.map-station')).toHaveLength(0);
    expect(wrapper.findAll('.transit-map__label')).toHaveLength(0);
    await wrapper.get('#map-layer').setValue('basic');
    expect(summary.text()).toContain('0.0 / 2.0 km');
    expect(summary.findAll('dd')[1].text()).toBe('0 / 2');
    await wrapper.get('#map-page-date').setValue('2024-03-01');
    expect(wrapper.emitted('changeDate')).toEqual([['2024-03-01']]);
  });
  it('城市切换重置无效线路，废线开关更新范围', async () => {
    const wrapper = setup();
    expect(wrapper.findAll('.transit-map__section')).toHaveLength(2);
    await wrapper.get('#map-line').setValue('l1');
    await wrapper.get('#map-city').setValue('c2');
    expect((wrapper.get('#map-line').element as HTMLSelectElement).value).toBe('all');
    expect(wrapper.get('#map-line').text()).toContain('演示线路1');
    expect(wrapper.get('#map-line').text()).not.toContain('演示线路0');
    expect(wrapper.findAll('.transit-map__section')).toHaveLength(1);
    await wrapper.get('#map-retired').setValue(false);
    expect(wrapper.findAll('.transit-map__section')).toHaveLength(0);
    expect(wrapper.get('.map-export-button').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('没有可导出的区间');
  });
  it('renders no station, section hit target or detail panel', () => {
    const wrapper = setup();
    expect(wrapper.find('.map-station').exists()).toBe(false);
    expect(wrapper.find('.transit-map__section-hit').exists()).toBe(false);
    expect(wrapper.find('.map-detail').exists()).toBe(false);
    expect(wrapper.find('[role="region"]').exists()).toBe(false);
    expect(wrapper.text()).not.toMatch(/SECRET|hidden-station|hidden-section|stationId|sectionId/);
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
    await wrapper.get('#map-line').setValue('l1');
    await wrapper.get('.map-export-button').trigger('click'); await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('演示导出失败');
    expect((wrapper.get('#map-line').element as HTMLSelectElement).value).toBe('l1');
    await wrapper.get('[role="alert"] button').trigger('click'); await flushPromises();
    expect(exportPng).toHaveBeenCalledTimes(2);
    expect(wrapper.find('img').exists()).toBe(true);
  });
  it('统计未就绪或快照失败时禁止导出并提供重算', async () => {
    const exportPng = vi.fn<typeof exportCompletionMapPng>();
    const wrapper = setup({ derived: null, exportPng });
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
