import { choose } from './search-select';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import type { WorkspaceOperation, WorkspaceState } from '../src/integration/workspace';
import { COMPLETION_ALGORITHM_VERSION } from '../../../packages/application/completion.mjs';
import type { NetworkLoadState } from '../src/network-loader';
import { fixtureNetwork } from './integration/fixtures';
import { errorFeedback } from '../src/input';
import App from '../src/App.vue';

const mocks = vi.hoisted(() => ({ load: vi.fn(), select: vi.fn(), open: vi.fn(), calculate: vi.fn(), add: vi.fn(), remove: vi.fn(), writeAdvanced: vi.fn(), editMetadata: vi.fn(),
  derived: null as unknown, calculation: null as unknown,
  facts: { basic: [] as Record<string, unknown>[], advanced: [] as Record<string, unknown>[] } }));
vi.mock('../src/network-loader', () => ({ createNetworkLoader: () => ({ load: mocks.load,
  select: mocks.select, dispose() {} }) }));
vi.mock('../src/integration/workspace', () => ({ createWorkspace: () => {
  let state: WorkspaceState = { phase: 'idle', message: '', errorCode: null, retryable: false, snapshot: null };
  let listener = (_state: WorkspaceState): void => {};
  // 端口是否真的打开：只有没打开时 App 才会重新 open（失败态不再触发重开）。
  let opened = false;
  const ready = (): WorkspaceState => ({ phase: 'ready', message: '', errorCode: null, retryable: false,
    snapshot: { revision: 0, facts: { basic: [...mocks.facts.basic], advanced: [...mocks.facts.advanced] } as never, derived: mocks.derived as never, calculation: mocks.calculation as never } });
  const emit = (next: WorkspaceState): WorkspaceState => { state = next; listener(next); return next; };
  const fail = (operation: WorkspaceOperation, message = 'Storage rejected') =>
    emit({ ...ready(), phase: 'error', message, errorCode: 'E_STORAGE', retryable: true,
      failure: { operation, code: 'E_STORAGE', message, retryable: true } });
  return { getState: () => state, isOpen: () => opened, subscribe(fn: typeof listener) { listener = fn; return () => {}; },
    async open() { mocks.open(); opened = true; return emit(ready()); }, async retry() { opened = true; return emit(ready()); },
    async calculate(...args: unknown[]) { if (mocks.calculate(...args) === 'fail') return fail('calculate', '统计写入失败');
      return emit(ready()); },
    async addRecord(...args: unknown[]) {
      const outcome = mocks.add(...args);
      if (outcome === 'fail') return fail('save-basic');
      return emit(outcome && typeof outcome === 'object' && 'lastSave' in outcome
        ? { ...ready(), lastSave: outcome.lastSave as WorkspaceState['lastSave'] } : ready()); },
    async writeAdvanced(record: Record<string, unknown>, ...rest: unknown[]) { if (mocks.writeAdvanced(record, ...rest) === 'fail') return fail('save-advanced');
      mocks.facts.advanced.push(record);
      return emit(ready()); },
    async editMetadata(layer: 'basic' | 'advanced', id: string, patch: Record<string, unknown>, ...rest: unknown[]) {
      if (mocks.editMetadata(layer, id, patch, ...rest) === 'fail') return fail('edit');
      mocks.facts[layer] = mocks.facts[layer].map(row => (row.id === id ? { ...row, ...patch } : row));
      return emit(ready()); },
    async removeRecord(...args: unknown[]) { mocks.remove(...args); return emit(ready()); },
    dispose() {} };
} }));
const wrappers: ReturnType<typeof mount>[] = [];
const render = () => { const wrapper = mount(App); wrappers.push(wrapper); return wrapper; };
/** 手动选站默认收起：先展开面板，再依次选出发站与到达站。 */
async function choosePair(wrapper: ReturnType<typeof mount>, from: string, to: string): Promise<void> {
  const toggle = wrapper.get('.manual__toggle');
  if (toggle.attributes('aria-expanded') !== 'true') await toggle.trigger('click');
  await choose(wrapper, 'record-origin', from);
  await choose(wrapper, 'record-destination', to);
}
async function openBasicLine(wrapper: ReturnType<typeof mount>) {
  await wrapper.get('#tab-records').trigger('click'); await flushPromises();
  await wrapper.get('.modes button').trigger('click');
  await choose(wrapper, 'line-finder-query', 'L1');
}
async function basicTrip() {
  const wrapper = render(); await flushPromises();
  await openBasicLine(wrapper);
  await choosePair(wrapper, 'A', 'B');
  return wrapper;
}
beforeEach(() => {
  // 默认业务日期改为浏览器本地“今天”：固定时钟让断言稳定。只 mock Date，不接管定时器，加载超时等逻辑照常。
  vi.setSystemTime(new Date(2026, 9, 30, 12, 0, 0));
  vi.clearAllMocks();
  mocks.calculate.mockReset();
  mocks.derived = null;
  mocks.calculation = { status: 'ready', generation: 1, context: {
    onDate: '2026-10-30', snapshotId: 'snap-2024-01-01', algorithmVersion: COMPLETION_ALGORITHM_VERSION }, error: null };
  mocks.facts = { basic: [], advanced: [] };
  mocks.select.mockReturnValue({ snapshotId: 'snap-2024-01-01' });
  const network = fixtureNetwork();
  mocks.load.mockResolvedValue({ kind: 'ready', data: { network, networks: new Map([[network.snapshotId, network]]),
    coverage: { earliestCoverageFrom: '1990-01-01', latestCoverageTo: '2030-12-31' } } });
});
afterEach(() => { for (const wrapper of wrappers.splice(0)) wrapper.unmount(); vi.useRealTimers(); });

describe('App user flows', () => {
  test('页脚固定展示 OSM 署名与可达的版权链接，并在有坐标表时给出下载入口', async () => {
    const network = { ...fixtureNetwork(), coordinateTable: { url: 'application-input/coordinates-test.json',
      sha256: 'a'.repeat(64), attribution: '© OpenStreetMap contributors', licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/' } };
    mocks.load.mockResolvedValue({ kind: 'ready', data: { network, networks: new Map([[network.snapshotId, network]]),
      coverage: { earliestCoverageFrom: '1990-01-01', latestCoverageTo: '2030-12-31' } } });
    const wrapper = render(); await flushPromises();
    const attribution = wrapper.get('footer .app-attribution');
    expect(attribution.text().replace(/\s+/g, ' ')).toBe('© OpenStreetMap contributors · https://www.openstreetmap.org/copyright');
    expect(attribution.get('a').attributes('href')).toBe('https://www.openstreetmap.org/copyright');
    const download = wrapper.get('footer a[download]');
    expect(download.attributes('href')).toBe('/application-input/coordinates-test.json');
    expect(wrapper.get('.footer-downloads').text()).toBe('坐标采用 WGS-84，按 ODbL 1.0 公开：下载坐标表');
  });
  test('默认显示乘车记录，不显示概览和图片页签或面板', async () => {
    const wrapper = render(); await flushPromises();
    expect(wrapper.find('[aria-label="应用数据状态"]').exists()).toBe(false);
    expect(wrapper.findAll('[role="tab"]').map(node => node.text())).toEqual(['乘车记录', '查看记录', '统计', '地图', '补录', '数据管理']);
    expect(wrapper.get('#tab-advanced').attributes('aria-selected')).toBe('true');
    expect(wrapper.get('#tab-advanced').attributes('tabindex')).toBe('0');
    expect(wrapper.findAll('[role="tabpanel"]').map(node => node.attributes('id'))).toEqual(['panel-advanced']);
    expect(wrapper.find('#tab-overview, #tab-image, #panel-overview, #panel-image, #snapshot-title, .usage').exists()).toBe(false);
    expect(wrapper.find('#adv-origin').attributes('disabled')).toBeUndefined();
    expect(wrapper.find('.browser, .envelope-notice, .source-badge, .eyebrow, .source-label, .status-dot, .page-lead').exists()).toBe(false);
    expect(wrapper.get('footer .footer-tag').text()).toBe('程序 alpha.02 · 线网数据 模拟（2024.01）');
    expect(wrapper.get('#panel-advanced .page-toolbar .date-range').text()).toBe('当前支持：1990-01-01 至 2026-10-31');
    await wrapper.get('#tab-stats').trigger('click'); await flushPromises();
    expect(wrapper.get('.phase').text()).toBe('开发测试环境'); expect(wrapper.get('.masthead').text()).not.toContain('仅内部测试');
    const summary = wrapper.get('#panel-stats .data-panel');
    expect(summary.get('h2').text()).toBe('数据快照');
    expect(summary.find('.read-only').exists()).toBe(false);
    expect(summary.findAll('.counts dd').map(node => node.text())).toEqual(['4站', '3段', '1条']);
    for (const text of ['2024-01-01', '2030-12-31', '示例市', '未声明覆盖范围']) expect(summary.text()).toContain(text);
    expect(summary.text()).not.toContain('snap-2024-01-01');
    expect(summary.text()).not.toContain('内部快照标识');
    expect(wrapper.find('.browser, .envelope-notice, .source-badge, .eyebrow, .source-label, .status-dot, .page-lead').exists()).toBe(false);
  });
  test('every page defaults to local today, clamped to the loaded coverage window', async () => {
    const wrapper = render(); await flushPromises();
    const value = (selector: string) => (wrapper.get(selector).element as HTMLInputElement).value;
    expect(value('#advanced-page-date')).toBe('2026-10-30');
    expect(mocks.select).toHaveBeenLastCalledWith('2026-10-30');
    await wrapper.get('#tab-stats').trigger('click'); await flushPromises();
    expect(value('#stats-date')).toBe('2026-10-30');
    await wrapper.get('#tab-backup').trigger('click'); await flushPromises();
    expect(wrapper.getComponent({ name: 'BackupPanel' }).props('today')).toBe('2026-10-30');
    // 今天超出已加载覆盖窗口时夹到窗口上界，而不是回去取快照检查日。
    const network = fixtureNetwork();
    mocks.load.mockResolvedValue({ kind: 'ready', data: { network, networks: new Map([[network.snapshotId, network]]),
      coverage: { earliestCoverageFrom: '1990-01-01', latestCoverageTo: '2026-10-30' } } });
    vi.setSystemTime(new Date(2027, 4, 1, 12, 0, 0));
    const clamped = render(); await flushPromises();
    expect((clamped.get('#advanced-page-date').element as HTMLInputElement).value).toBe('2026-10-30');
    expect(mocks.select).toHaveBeenLastCalledWith('2026-10-30');
  });
  test('typing an incomplete year does not jump the page date to the coverage floor', async () => {
    const wrapper = render(); await flushPromises();
    const field = wrapper.get('#advanced-page-date');
    const input = () => field.element as HTMLInputElement;
    await field.setValue('0002-10-30'); await flushPromises();
    expect(input().value).toBe('0002-10-30');
    expect(mocks.select).not.toHaveBeenCalledWith('0002-10-30');
    expect(mocks.select).not.toHaveBeenLastCalledWith('1990-01-01');
    await field.trigger('blur'); await flushPromises();
    expect(input().value).toBe('2026-10-30');
  });
  test('each page retains its own date and reapplies it to the selected snapshot when switching tabs', async () => {
    const wrapper = render(); await flushPromises();
    const dateValue = (id: string) => (wrapper.get(id === 'stats' ? '#stats-date' : `#${id}-page-date`).element as HTMLInputElement).value;
    await wrapper.get('#tab-records').trigger('click'); await flushPromises();
    await wrapper.get('#records-page-date').setValue('2024-02-01'); await flushPromises();
    expect(mocks.select).toHaveBeenLastCalledWith('2024-02-01');
    expect(mocks.calculate.mock.calls.at(-1)?.[1]).toBe('2024-02-01');
    await wrapper.get('#tab-stats').trigger('click'); await flushPromises();
    expect(dateValue('stats')).toBe('2026-10-30');
    expect(mocks.select).toHaveBeenLastCalledWith('2026-10-30');
    await wrapper.get('#stats-date').setValue('2024-03-01'); await flushPromises();
    await wrapper.get('#tab-advanced').trigger('click'); await flushPromises();
    expect(dateValue('advanced')).toBe('2026-10-30');
    await wrapper.get('#advanced-page-date').setValue('2024-04-01'); await flushPromises();
    await wrapper.get('#tab-backup').trigger('click'); await flushPromises();
    expect(wrapper.getComponent({ name: 'BackupPanel' }).props('today')).toBe('2026-10-30');
    for (const [page, date] of [['records', '2024-02-01'], ['stats', '2024-03-01'], ['advanced', '2024-04-01']]) {
      await wrapper.get(`#tab-${page}`).trigger('click'); await flushPromises();
      expect(dateValue(page!)).toBe(date);
      expect(mocks.select).toHaveBeenLastCalledWith(date);
      expect(mocks.calculate.mock.calls.at(-1)?.[1]).toBe(date);
    }
  });
  test('switching pages restores the matching network and reports a previously uncovered page date again', async () => {
    const initial = fixtureNetwork();
    const historical = { ...initial, snapshotId: 'historical-2023', snapshotAsOf: '2023-01-01' };
    mocks.load.mockResolvedValue({ kind: 'ready', data: { network: initial,
      networks: new Map([[initial.snapshotId, initial], [historical.snapshotId, historical]]),
      coverage: { earliestCoverageFrom: '1990-01-01', latestCoverageTo: '2030-12-31' } } });
    mocks.select.mockImplementation((date: string) => {
      if (date === '2022-01-01') throw new Error('No verified coverage');
      return { snapshotId: date < '2024-01-01' ? historical.snapshotId : initial.snapshotId };
    });
    const wrapper = render(); await flushPromises();
    await wrapper.get('#tab-records').trigger('click'); await flushPromises();
    await wrapper.get('#records-page-date').setValue('2023-01-01'); await flushPromises();
    expect(wrapper.getComponent({ name: 'NetworkBrowser' }).props('network').snapshotId).toBe(historical.snapshotId);
    await wrapper.get('#tab-stats').trigger('click'); await flushPromises();
    expect(wrapper.getComponent({ name: 'SnapshotSummary' }).props('overview').snapshotId).toBe(initial.snapshotId);
    await wrapper.get('#tab-records').trigger('click'); await flushPromises();
    expect(wrapper.getComponent({ name: 'NetworkBrowser' }).props('network').snapshotId).toBe(historical.snapshotId);
    await wrapper.get('#records-page-date').setValue('2022-01-01'); await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('当前所选日期不可用');
    await wrapper.get('#tab-stats').trigger('click'); await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    const calculations = mocks.calculate.mock.calls.length;
    await wrapper.get('#tab-records').trigger('click'); await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe('当前所选日期不可用');
    expect(wrapper.getComponent({ name: 'RecordRouteSelector' }).props('network').snapshotId).toBe(initial.snapshotId);
    expect(wrapper.find('.browser').exists()).toBe(false);
    expect(wrapper.get('#tab-records[aria-disabled="true"]').attributes('title')).toBeUndefined();
    expect(mocks.calculate).toHaveBeenCalledTimes(calculations);
    expect((wrapper.get('#records-page-date').element as HTMLInputElement).value).toBe('2022-01-01');
  });
  test('loading remains visible until a real load result arrives', async () => {
    mocks.load.mockImplementation(() => new Promise<NetworkLoadState>(() => {}));
    const wrapper = render(); await flushPromises();
    expect(wrapper.get('.loading').text()).toBe('正在读取数据…');
    expect(wrapper.get('footer .footer-tag').text()).toBe('程序 alpha.02');
    expect(wrapper.get('#content').attributes('aria-busy')).toBe('true');
    expect(mocks.open).not.toHaveBeenCalled();
  });
  test('failed loader exposes diagnostic and retry; retry initializes workspace', async () => {
    mocks.load.mockResolvedValueOnce({ kind: 'error', error: { code: 'E_ASSET_MISSING', message: 'missing' } });
    const wrapper = mount(App, { attachTo: document.body }); wrappers.push(wrapper); await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('E_ASSET_MISSING');
    expect(document.activeElement).toBe(wrapper.get('[role="alert"]').element);
    await wrapper.get('[role="alert"] button').trigger('click'); await flushPromises();
    expect(mocks.load).toHaveBeenCalledTimes(2); expect(mocks.open).toHaveBeenCalledTimes(1);
    expect(wrapper.findAll('[role="tab"]')).toHaveLength(6); expect(wrapper.find('[aria-label="应用数据状态"]').exists()).toBe(false);
    expect(document.activeElement).toBe(wrapper.get('#content').element);
  });
  test('valid empty network shows empty state and no fabricated counts', async () => {
    const network = { ...fixtureNetwork(), stations: [], sections: [], services: [] };
    mocks.load.mockResolvedValue({ kind: 'ready', data: { network, networks: new Map([[network.snapshotId, network]]) } });
    const wrapper = render(); await flushPromises();
    expect(wrapper.get('.loaded .empty').text()).toBe('当前数据包为空，请重新加载。'); expect(wrapper.get('.loaded button').text()).toBe('重新校验数据');
    await wrapper.get('#tab-stats').trigger('click'); await flushPromises();
    expect(wrapper.findAll('.counts dd').map(node => node.text())).toEqual(['0站', '0段', '0条']);
  });
  test('零记录工作区打开后自动计算一次，录入无需预先选择行程', async () => {
    mocks.calculation = { status: 'pending', generation: 0, context: null, error: null }; const wrapper = render(); await flushPromises();
    expect(mocks.open).toHaveBeenCalledOnce(); expect(mocks.calculate).toHaveBeenCalledOnce();
    for (const id of ['records', 'saved', 'stats', 'map', 'backup', 'advanced']) expect(wrapper.get(`#tab-${id}`).attributes('aria-disabled')).toBeUndefined();
    await wrapper.get('#tab-records').trigger('click'); await flushPromises();
    expect(wrapper.find('#record-note, button[type="submit"]').exists()).toBe(false);
    expect(wrapper.get('.page-lead').text()).toBe('补录功能仅用于快速完善完乘情况，不建议日常使用。');
    await wrapper.get('#tab-advanced').trigger('click'); await flushPromises();
    expect(wrapper.get('#adv-origin').attributes('disabled')).toBeUndefined(); expect(mocks.calculate).toHaveBeenCalledOnce();
  });
  test('arrow navigation moves selection and keyboard focus to the selected tab', async () => {
    const wrapper = mount(App, { attachTo: document.body }); wrappers.push(wrapper);
    await flushPromises();
    await wrapper.get('#tab-advanced').trigger('keydown', { key: 'ArrowRight' });
    await flushPromises();
    expect(wrapper.get('#tab-saved').attributes('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(wrapper.get('#tab-saved').element);
  });
  test('top navigation, progressive entry, and saved records are separate', async () => {
    const wrapper = render(); await flushPromises();
    expect(wrapper.get('.views').element.compareDocumentPosition(wrapper.get('main').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(wrapper.find('#record-note').exists()).toBe(false);
    expect(wrapper.find('#saved-title').exists()).toBe(false);
    await openBasicLine(wrapper);
    expect(wrapper.find('.trip').exists()).toBe(true);
    expect(wrapper.find('#record-note').exists()).toBe(false);
    await choosePair(wrapper, 'A', 'B');
    expect(wrapper.find('#record-note').exists()).toBe(true);
    await wrapper.get('#line-finder-query').setValue('没有这条线');
    expect(wrapper.find('.trip').exists()).toBe(false);
    expect(wrapper.find('#record-note').exists()).toBe(false);
    expect(wrapper.find('transit-map').exists()).toBe(false);
    expect(wrapper.get<HTMLInputElement>('#line-finder-query').element.value).toBe('没有这条线');
    await wrapper.get('#tab-saved').trigger('click'); await flushPromises();
    expect(wrapper.findAll('.layers button').map(button => button.text())).toEqual(['乘车记录', '补录']);
    expect(wrapper.find('#record-note').exists()).toBe(false);
    await wrapper.get('#tab-stats').trigger('click'); await flushPromises();
    expect(wrapper.findAll('input[type="date"]')).toHaveLength(1);
    expect(wrapper.get('label[for="stats-date"]').text()).toBe('统计基准日');
    expect(wrapper.get<HTMLInputElement>('input[type="checkbox"]').element.checked).toBe(true);
  });
  test('补录保存成功后清空起终点、保留线路并显示回执', async () => {
    const wrapper = await basicTrip();
    await wrapper.get('#record-note').setValue('test note'); await wrapper.get('form.form').trigger('submit'); await flushPromises();
    expect(mocks.add).toHaveBeenCalledOnce(); expect(mocks.calculate).toHaveBeenCalledOnce();
    expect(wrapper.getComponent({ name: 'RecordRouteSelector' }).props('modelValue')).toEqual({ physicalLineId: 'L1', fromStationId: '', toStationId: '' });
    expect(wrapper.find('#record-note, .save-preview').exists()).toBe(false);
    expect(wrapper.get('.feedback').text()).toContain('补录已保存');
  });
  test('完全重复的保存不冒充「记录已保存」，状态播报如实说明未产生新记录', async () => {
    mocks.add.mockReturnValueOnce({ lastSave: { total: 1, covered: 1, runs: [] } });
    const wrapper = await basicTrip();
    await wrapper.get('#record-note').setValue('保留备注'); await wrapper.get('form.form').trigger('submit'); await flushPromises();
    const status = wrapper.findAll('p.sr-only').find(node => node.attributes('role') === 'status')!;
    expect(status.text()).toContain('未产生新记录'); expect(status.text()).not.toContain('记录已保存');
    expect(wrapper.get('.feedback').text()).toContain('未产生新记录'); expect(wrapper.get('.feedback').text()).not.toContain('记录已保存');
    expect(wrapper.getComponent({ name: 'RecordRouteSelector' }).props('modelValue')).toEqual({ physicalLineId: 'L1', fromStationId: 'A', toStationId: 'B' });
    expect(wrapper.get<HTMLInputElement>('#record-note').element.value).toBe('保留备注');
  });
  test('线路图完乘着色随保存成功与切换日期后的重算刷新，重算前只画中性线', async () => {
    mocks.calculate.mockImplementation((_network: unknown, onDate: string) => {
      mocks.calculation = { status: 'ready', generation: 1,
        context: { algorithmVersion: COMPLETION_ALGORITHM_VERSION, onDate, snapshotId: 'snap-2024-01-01' }, error: null };
      mocks.derived = onDate === '2026-10-30'
        ? { overall: [{ sectionId: 'sAB', firstCompletedOn: '2024-05-01' }] }
        : { overall: [] };
    });
    const wrapper = render(); await flushPromises();
    await openBasicLine(wrapper);
    expect(wrapper.get('[data-section-id="sAB"]').attributes('data-section-state')).toBe('unknown');
    expect(wrapper.get('.completion-note').text()).toContain('不代表「未乘坐」');
    expect(wrapper.find('.completion-retry').exists()).toBe(true);
    await choosePair(wrapper, 'A', 'B');
    await wrapper.get('form.form').trigger('submit'); await flushPromises();
    expect(mocks.calculate).toHaveBeenCalledOnce();
    expect(wrapper.get('[data-section-id="sAB"]').attributes('data-section-state')).toBe('completed');
    expect(wrapper.get('[data-section-id="sBD"]').attributes('data-section-state')).toBe('unridden');
    expect(wrapper.find('.completion-note').exists()).toBe(false);
    expect(wrapper.find('.completion-retry').exists()).toBe(false);
    await wrapper.get('#records-page-date').setValue('2024-06-11'); await flushPromises();
    expect(mocks.calculate).toHaveBeenCalledTimes(2);
    // 改日期会清空临时起终点选择（既有规则），重新选线路后看新结果。
    await choose(wrapper, 'line-finder-query', 'L1');
    expect(wrapper.get('[data-section-id="sAB"]').attributes('data-section-state')).toBe('unridden');
    expect(wrapper.get('[data-section-id="sBD"]').attributes('data-section-state')).toBe('unridden');
  });
  test('加载时的旧日期结果不被当成当前结果：自动补算失败时保持中性线，就地重试后恢复', async () => {
    // 结果还在，但上下文属于别的日期：对当前页面是「日期未知的旧结果」，不能上色。
    mocks.derived = { overall: [{ sectionId: 'sAB', firstCompletedOn: '2024-05-01' }] };
    mocks.calculation = { status: 'ready', generation: 1,
      context: { algorithmVersion: COMPLETION_ALGORITHM_VERSION, onDate: '2024-01-01', snapshotId: 'snap-2024-01-01' }, error: null };
    // 打开后的自动补算第一次失败（不能无限自动重试），之后由用户显式重试。
    mocks.calculate.mockReturnValueOnce('fail');
    mocks.calculate.mockImplementationOnce((_network: unknown, onDate: string) => {
      mocks.calculation = { status: 'ready', generation: 2,
        context: { algorithmVersion: COMPLETION_ALGORITHM_VERSION, onDate, snapshotId: 'snap-2024-01-01' }, error: null };
    });
    const wrapper = render(); await flushPromises();
    expect(mocks.calculate).toHaveBeenCalledOnce();
    await openBasicLine(wrapper);
    await choosePair(wrapper, 'A', 'B');
    expect(new Set(wrapper.findAll('.route-section-paint').map(node => node.attributes('data-section-state'))))
      .toEqual(new Set(['unknown']));
    expect(wrapper.findAll('.route-ring')).toHaveLength(0);
    expect(wrapper.get('.completion-note').text()).toContain('不代表「未乘坐」');
    await wrapper.get('.completion-retry').trigger('click'); await flushPromises();
    expect(mocks.calculate).toHaveBeenCalledTimes(2);
    expect(wrapper.get('[data-section-id="sAB"]').attributes('data-section-state')).toBe('completed');
    expect(wrapper.get('[data-section-id="sAB"]').attributes('data-section-selected')).toBe('true');
    expect(wrapper.find('.completion-retry').exists()).toBe(false);
    await wrapper.get('#tab-records').trigger('click'); await flushPromises();
    expect(mocks.calculate).toHaveBeenCalledTimes(2);
  });
  test('重算进行中只显示说明，不出现重复触发的重算按钮', async () => {
    mocks.calculation = { status: 'running', generation: 1,
      context: { algorithmVersion: COMPLETION_ALGORITHM_VERSION, onDate: '2026-10-30', snapshotId: 'snap-2024-01-01' }, error: null };
    const wrapper = render(); await flushPromises();
    await openBasicLine(wrapper);
    expect(wrapper.get('.completion-note').text()).toContain('正在重算完乘统计');
    expect(wrapper.find('.completion-retry').exists()).toBe(false);
  });
  test('uncovered historical date blocks records, clears the trip and recovers on another page date', async () => {
    const wrapper = await basicTrip();
    mocks.select.mockImplementationOnce(() => { throw new Error('No verified coverage'); });
    await wrapper.get('.date-field input').setValue('2023-01-01'); await flushPromises();
    expect(wrapper.text()).toContain('当前所选日期不可用');
    expect(wrapper.find('button[type=submit]').exists()).toBe(false);
    expect(wrapper.find('.trip').exists()).toBe(false);
    expect(mocks.calculate).not.toHaveBeenCalled();
    await wrapper.get('#tab-stats').trigger('click'); await flushPromises();
    expect(mocks.select).toHaveBeenLastCalledWith('2026-10-30');
    expect(wrapper.text()).not.toContain('当前所选日期不可用');
    expect((wrapper.get('#stats-date').element as HTMLInputElement).value).toBe('2026-10-30');
  });
  test('failed save retains draft and does not report statistics success', async () => {
    mocks.add.mockReturnValueOnce('fail');
    const wrapper = await basicTrip();
    await wrapper.get('#record-note').setValue('retain note');
    await wrapper.get('form.form').trigger('submit'); await flushPromises();
    expect((wrapper.get('#record-note').element as HTMLInputElement).value).toBe('retain note');
    expect(wrapper.text()).toContain('Storage rejected');
    expect(mocks.calculate).not.toHaveBeenCalled();
  });
});

describe('App 进阶保存与车辆补录', () => {
  async function enter() {
    const wrapper = render(); await flushPromises();
    await wrapper.get('#tab-advanced').trigger('click'); await flushPromises();
    await choose(wrapper, 'adv-origin', 'A');
    await choose(wrapper, 'adv-service', 'S1');
    await choose(wrapper, 'adv-target', 'B');
    await wrapper.get('#adv-note').setValue('乘车备注');
    return wrapper;
  }
  test('写入失败保留草稿；成功后补录失败可重试且不创建第二条记录、不重算', async () => {
    const wrapper = await enter();
    mocks.writeAdvanced.mockReturnValueOnce('fail');
    await wrapper.get('.save form').trigger('submit'); await flushPromises();
    expect(wrapper.find('#adv-saved').exists()).toBe(false);
    expect((wrapper.get('#adv-note').element as HTMLInputElement).value).toBe('乘车备注');
    expect(mocks.calculate).not.toHaveBeenCalled();
    await wrapper.get('.save form').trigger('submit'); await flushPromises();
    expect(wrapper.get('#adv-saved').text()).toBe('乘车记录已保存');
    const record = mocks.writeAdvanced.mock.calls.at(-1)![0] as { id: string };
    expect(mocks.calculate).toHaveBeenCalledOnce();
    await wrapper.findAll('button').find(row => row.text() === '填写车辆与乘车信息')!.trigger('click');
    const fields = wrapper.findAll('.vehicle-fields input');
    await fields[0].setValue('123'); await fields[1].setValue('A型'); await fields[2].setValue('12F');
    mocks.editMetadata.mockReturnValueOnce('fail');
    await wrapper.get('.saved-prompt form').trigger('submit'); await flushPromises();
    // Vehicle suggestions may have a separate loading alert in the same form.
    expect(wrapper.get('.saved-prompt .form-actions [role=alert]').text()).toContain('可重试');
    await wrapper.get('.saved-prompt form').trigger('submit'); await flushPromises();
    expect(mocks.editMetadata).toHaveBeenLastCalledWith('advanced', record.id, { vehicleDetails: { model: 'A型', number: '123', formation: '12F' } });
    expect(wrapper.text()).toContain('车辆与乘车信息已保存');
    expect(mocks.writeAdvanced).toHaveBeenCalledTimes(2);
    expect(mocks.calculate).toHaveBeenCalledOnce();
  });
  test('保存后补录仅填 rideDetails 与同时填车辆+rideDetails 均不重算且失败保留输入', async () => {
    const wrapper = await enter();
    await wrapper.get('.save form').trigger('submit'); await flushPromises();
    const record = mocks.writeAdvanced.mock.calls.at(-1)![0] as { id: string };
    expect(mocks.calculate).toHaveBeenCalledOnce();
    await wrapper.findAll('button').find(row => row.text() === '填写车辆与乘车信息')!.trigger('click');
    expect(wrapper.findAll('.saved-prompt details:not([open]) legend').map(n => n.text())).toEqual(['乘降信息', '车辆信息', '运行信息', '乘车席位']); expect(wrapper.findAll('.ride-details-fields input')).toHaveLength(15);
    const rideDetails = { trainNumber: 'D001', destination: '示例南站', fare: { amount: '28.50', currency: 'HKD' } };
    expect((wrapper.get('.ride-details-fields input[data-ride-key="alightingDate"]').element as HTMLInputElement).value).toBe('2026-10-30');
    await wrapper.get('.ride-details-fields input[data-ride-key="trainNumber"]').setValue(' D001 ');
    await wrapper.get('.ride-details-fields input[data-ride-key="destination"]').setValue('示例南站');
    await wrapper.get('.ride-details-fields select[data-ride-key="fareCurrency"]').setValue('HKD');
    await wrapper.get('.ride-details-fields input[data-ride-key="fareAmount"]').setValue('28.50');
    mocks.editMetadata.mockReturnValueOnce('fail');
    await wrapper.get('.saved-prompt form').trigger('submit'); await flushPromises();
    expect(wrapper.get('.saved-prompt .form-actions [role=alert]').text()).toContain('可重试');
    expect((wrapper.get('.ride-details-fields input[data-ride-key="trainNumber"]').element as HTMLInputElement).value).toBe(' D001 ');
    await wrapper.get('.saved-prompt form').trigger('submit'); await flushPromises();
    expect(mocks.editMetadata).toHaveBeenLastCalledWith('advanced', record.id, { rideDetails });
    expect(wrapper.get('.saved-prompt .form-actions .save-feedback.is-ok').text()).toContain('车辆与乘车信息已保存');
    const modelInput = wrapper.findAll('.vehicle-fields input')[1];
    await modelInput.setValue('A型');
    await wrapper.get('.saved-prompt form').trigger('submit'); await flushPromises();
    expect(mocks.editMetadata).toHaveBeenLastCalledWith('advanced', record.id, {
      vehicleDetails: { model: 'A型', number: '', formation: '' },
      rideDetails,
    });
    // 清空此前已保存的车辆信息与 rideDetails 后重新提交，仍需显式发送空值覆盖旧数据。
    await modelInput.setValue('');
    for (const key of ['trainNumber', 'destination', 'fareAmount']) {
      await wrapper.get('.ride-details-fields input[data-ride-key="' + key + '"]').setValue('');
    }
    await wrapper.get('.saved-prompt form').trigger('submit'); await flushPromises();
    expect(mocks.editMetadata).toHaveBeenLastCalledWith('advanced', record.id, {
      vehicleDetails: { model: '', number: '', formation: '' },
      rideDetails: {},
    });
    expect(mocks.calculate).toHaveBeenCalledOnce();
  });
  test('查看记录编辑保存成功后自动收起编辑框并在卡片顶部就地提示，失败保留表单且底部不挂重复状态', async () => {
    const wrapper = await enter();
    await wrapper.get('.save form').trigger('submit'); await flushPromises();
    await wrapper.get('#tab-saved').trigger('click'); await flushPromises();
    expect(wrapper.find('#panel-saved > p').exists()).toBe(false);
    await wrapper.get('#panel-saved .details-toggle').trigger('click');
    await wrapper.get('.record-details').findAll('button').find(button => button.text() === '编辑备注与乘车信息')!.trigger('click');
    const editor = wrapper.get('#panel-saved .record-details .edit-form');
    await editor.get('input[data-ride-key="carNumber"]').setValue('05车');
    await editor.get('input[data-ride-key="seatNumber"]').setValue('12F');
    await editor.get('input[data-ride-key="fareAmount"]').setValue('6.50');
    mocks.editMetadata.mockReturnValueOnce('fail');
    await editor.trigger('submit'); await flushPromises();
    expect(wrapper.find('#panel-saved .edit-form').exists()).toBe(true);
    expect(wrapper.get('#panel-saved .edit-actions [role="alert"]').text()).toContain('Storage rejected');
    await wrapper.get('#panel-saved .edit-form').trigger('submit'); await flushPromises();
    expect(wrapper.find('#panel-saved .edit-form').exists()).toBe(false);
    expect(wrapper.get('#panel-saved .list > li').classes()).toContain('is-recently-saved');
    expect(wrapper.get('#panel-saved .record-saved-banner').text()).toContain('备注与乘车信息已保存');
    const detailsText = wrapper.get('#panel-saved .record-details').text();
    expect(detailsText).toContain('05车');
    expect(detailsText).toContain('12F');
    expect(detailsText).toContain('人民币 6.50（CNY）');
  });
});

describe('错误反馈与环境能力提示', () => {
  test('E_CRYPTO_UNAVAILABLE 映射为不可重试反馈，保留加载器按原因生成的文案', () => {
    const insecure = errorFeedback({ code: 'E_CRYPTO_UNAVAILABLE', message: '当前地址不允许使用浏览器加密接口；请改用 HTTPS，或在本机通过 http://localhost 访问。' });
    expect(insecure.code).toBe('E_CRYPTO_UNAVAILABLE');
    expect(insecure.retryable).toBe(false);
    expect(insecure.message).toContain('HTTPS');
    expect(insecure.message).not.toMatch(/网络连接失败|检查网络/);
    const unsupported = errorFeedback({ code: 'E_CRYPTO_UNAVAILABLE', message: '当前浏览器不支持数据校验所需的 Web Crypto 接口；请升级或更换浏览器。' });
    expect(unsupported.message).toContain('浏览器');
    expect(unsupported.message).not.toBe(insecure.message);
  });
  test('E_CRYPTO_UNAVAILABLE 缺少文案时仍有可执行建议，既有码的可重试语义不变', () => {
    expect(errorFeedback({ code: 'E_CRYPTO_UNAVAILABLE' }).message).toContain('HTTPS');
    expect(errorFeedback({ code: 'E_NETWORK' }).retryable).toBe(true);
    expect(errorFeedback(new TypeError('offline'))).toMatchObject({ code: 'E_NETWORK', retryable: true });
    expect(errorFeedback({ code: 'E_SCHEMA' }).retryable).toBe(false);
  });
  test('E_CRYPTO_UNAVAILABLE 不渲染重新加载按钮，E_NETWORK 仍渲染', async () => {
    mocks.load.mockResolvedValueOnce({ kind: 'error', error: { code: 'E_CRYPTO_UNAVAILABLE', message: '当前地址不允许使用浏览器加密接口；请改用 HTTPS 或本机地址。' } });
    const cryptoWrapper = render(); await flushPromises();
    const alert = cryptoWrapper.get('[role="alert"]');
    expect(alert.text()).toContain('E_CRYPTO_UNAVAILABLE');
    expect(alert.text()).toContain('HTTPS');
    expect(alert.find('button').exists()).toBe(false);
    mocks.load.mockResolvedValueOnce({ kind: 'error', error: { code: 'E_NETWORK', message: 'network' } });
    const networkWrapper = render(); await flushPromises();
    expect(networkWrapper.get('[role="alert"] button').text()).toBe('重新加载');
  });
});
