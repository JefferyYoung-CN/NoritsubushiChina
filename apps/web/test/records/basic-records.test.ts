import { afterEach, describe, expect, test } from 'vitest';
import { mount } from '@vue/test-utils';
import { buildDateView } from '../../../../packages/application/date-view.mjs';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import RecordsPanel from '../../src/records/RecordsPanel.vue';
import SavedRecordsPanel from '../../src/records/SavedRecordsPanel.vue';
import { commandFromDraft, summarizeRecords } from '../../src/records/record-commands';
import type { RecordSummaryInput } from '../../src/records/record-commands';
import { fact, fixtureNetwork, ON_DATE } from '../integration/fixtures';

const network = fixtureNetwork();
const view = buildDateView(network, { onDate: ON_DATE, fromStationId: 'A', toStationId: 'B', serviceLineId: 'S1' });
const wrappers: ReturnType<typeof mount>[] = [];
afterEach(() => { wrappers.splice(0).forEach(wrapper => wrapper.unmount()); });
function render(basic: readonly RecordSummaryInput[] = [fact()], advanced: readonly RecordSummaryInput[] = []) {
  const wrapper = mount(RecordsPanel, { props: { network, view, facts: { basic, advanced } } });
  wrappers.push(wrapper);
  return wrapper;
}

/** 4 段连续区间（A→B→C→D→E）：用来验证「中间段已记录时拆成两段保存」。 */
function fourSectionNetwork(): TransitNetwork {
  const base = fixtureNetwork();
  const stations = ['A', 'B', 'C', 'D', 'E'].map(id => ({ ...base.stations[0], id, code: id, name: `站${id}` }));
  const section = (id: string, fromStationId: string, toStationId: string) => ({
    ...base.sections[0], id, fromStationId, toStationId,
  });
  const sections = [section('sAB', 'A', 'B'), section('sBC', 'B', 'C'), section('sCD', 'C', 'D'), section('sDE', 'D', 'E')];
  return {
    ...base,
    stations,
    sections,
    names: stations.map(row => ({ ...base.names[0], stationId: row.id, name: row.name })),
    passengerPeriods: stations.map(row => ({ ...base.passengerPeriods[0], stationId: row.id })),
    memberships: sections.map((row, sequence) => ({ ...base.memberships[0], sectionId: row.id, sequence })),
  };
}

describe('记录页只创建基础完乘', () => {
  test('没有层级或车辆控件，提交层级固定且 vehicle 仍是空字符串', async () => {
    const wrapper = render([]);
    expect(wrapper.find('#record-layer').exists()).toBe(false);
    expect(wrapper.find('#record-vehicle').exists()).toBe(false);
    expect(wrapper.findAll('form.form input')).toHaveLength(1);
    await wrapper.get('#record-note').setValue('  乘车备注  ');
    await wrapper.get('form.form').trigger('submit');
    expect(wrapper.emitted('add')?.[0]).toEqual([expect.objectContaining({ layer: 'basic', note: '乘车备注', vehicle: '' })]);
    expect(wrapper.text()).toContain('等待保存与重算');
    const command = wrapper.emitted('add')![0][0] as { id: string };
    await wrapper.setProps({ savedRecordId: command.id });
    expect((wrapper.get('#record-note').element as HTMLInputElement).value).toBe('');
    expect(wrapper.text()).toContain('补录已保存');
  });

  test('命令边界不接受基础车辆，但不改变进阶车辆载荷', () => {
    const draft = { layer: 'basic' as const, onDate: ON_DATE, fromStationId: 'A', toStationId: 'B', serviceLineId: 'S1', note: '', vehicle: '  V123  ' };
    expect(commandFromDraft(draft, 'basic').vehicle).toBe('');
    expect(commandFromDraft({ ...draft, layer: 'advanced' }, 'advanced').vehicle).toBe('V123');
  });

  test('基础列表隐藏旧车辆，编辑备注仅传 note 不带 vehicle', async () => {
    const record = { ...fact(), vehicle: '旧车辆不可显示' };
    const wrapper = mount(SavedRecordsPanel, { props: { network, facts: { basic: [record], advanced: [] } } });
    wrappers.push(wrapper);
    // 查看记录页默认展示乘车记录，先切到补录层。
    await wrapper.findAll('.layers button').find(button => button.text() === '补录')!.trigger('click');
    expect(wrapper.text()).not.toContain(record.vehicle);
    await wrapper.findAll('button').find(button => button.text() === '编辑备注')!.trigger('click');
    const editor = wrapper.get('.list form');
    expect(editor.findAll('input')).toHaveLength(1);
    expect(editor.text()).not.toContain('车辆');
    await editor.get('input').setValue('更新备注');
    await editor.trigger('submit');
    expect(wrapper.emitted('edit')).toEqual([['basic', record.id, { note: '更新备注' }]]);
  });

  test('已保存进阶记录仍能补录车辆，和同 id 基础记录互不串用', async () => {
    const record = fact();
    const wrapper = mount(SavedRecordsPanel, { props: { network, facts: { basic: [record], advanced: [record] } } });
    wrappers.push(wrapper);
    // 默认进阶层显示唯一进阶记录，编辑表单仍带四组顺序的车辆与乘车附加信息字段。
    expect(wrapper.findAll('.list > li')).toHaveLength(1);
    await wrapper.findAll('button').find(button => button.text() === '编辑备注与乘车信息')!.trigger('click');
    expect(wrapper.findAll('.list form')).toHaveLength(1);
    const editor = wrapper.get('.list form');
    expect(editor.findAll('fieldset legend').map(node => node.text())).toEqual([
      '乘降信息（均可选）',
      '车辆信息（均可选）',
      '运行信息（均可选）',
      '乘车席位（均可选）',
    ]);
    expect(editor.findAll('.ride-details-fields input')).toHaveLength(15);
    expect(editor.get('input[data-ride-key="boardingTime"]').attributes('type')).toBe('time');
    expect(editor.get('input[data-ride-key="alightingTime"]').attributes('type')).toBe('time');
    const alightingDateInput = editor.get('input[data-ride-key="alightingDate"]');
    expect(alightingDateInput.attributes('type')).toBe('date');
    expect((alightingDateInput.element as HTMLInputElement).value).toBe(record.occurredOn);
    expect(editor.get('input[data-ride-key="fareAmount"]').attributes('type')).toBe('number');
    expect((editor.get('select[data-ride-key="fareCurrency"]').element as HTMLSelectElement).value).toBe('CNY');
    expect(editor.findAll('select[data-ride-key="fareCurrency"] option').map(opt => (opt.element as HTMLOptionElement).value)).toEqual([
      'CNY',
      'HKD',
      'MOP',
    ]);

    const vehicleInputs = editor.findAll('.vehicle-fields input');
    expect(vehicleInputs).toHaveLength(3);
    await vehicleInputs[0].setValue('V234');
    await vehicleInputs[1].setValue('A型');
    await vehicleInputs[2].setValue('12F');
    await editor.trigger('submit');
    expect(wrapper.emitted('edit')).toEqual([['advanced', record.id, { note: '', vehicle: '', vehicleDetails: { model: 'A型', number: 'V234', formation: '12F' } }]]);
    await wrapper.findAll('.list > li')[0].findAll('button').find(button => button.text() === '删除')!.trigger('click');
    expect(wrapper.findAll('[aria-label="确认删除记录"]')).toHaveLength(1);
    await wrapper.findAll('button').find(button => button.text() === '确认删除')!.trigger('click');
    expect(wrapper.emitted('remove')).toEqual([['advanced', record.id]]);
  });

  test('已保存详情按需回看 15 项 rideDetails，落实下车日期按需落盘、含币种票价校验与就地反馈', async () => {
    const record = {
      ...fact({ id: 'adv-ride-1', occurredOn: '2024-05-01' }),
      rideDetails: {
        trainNumber: 'D001',
        destination: '示例南站',
        seatClass: '',
        carNumber: '3号车厢',
        seatNumber: '12F',
        fare: { amount: '553.50', currency: 'CNY' as const },
      },
    };
    const wrapper = mount(SavedRecordsPanel, { props: { network, facts: { basic: [], advanced: [record] } } });
    wrappers.push(wrapper);
    await wrapper.get('.details-toggle').trigger('click');
    const details = wrapper.get('.record-details');
    expect(details.text()).toContain('车次号');
    expect(details.text()).toContain('D001');
    expect(details.text()).toContain('终点站');
    expect(details.text()).toContain('示例南站');
    expect(details.text()).toContain('车厢号');
    expect(details.text()).toContain('3号车厢');
    expect(details.text()).toContain('座位号');
    expect(details.text()).toContain('12F');
    expect(details.text()).toContain('实付票价');
    expect(details.text()).toContain('人民币 553.50（CNY）');
    expect(details.text()).not.toContain('席位类型');
    expect(details.text()).not.toContain('运营商');

    await wrapper.findAll('button').find(button => button.text() === '编辑备注与乘车信息')!.trigger('click');
    const editor = wrapper.get('.list form');

    // 下车日期早于乘车日期时拦截提交并在表单内提示
    await editor.get('input[data-ride-key="alightingDate"]').setValue('2024-04-30');
    await editor.trigger('submit');
    expect(wrapper.emitted('edit')).toBeUndefined();
    expect(editor.get('[role="alert"]').text()).toContain('下车日期不能早于乘车日期');

    // 改回同一天并保持无下车时间/站台时不落盘 alightingDate；非法票价金额会被拦截
    await editor.get('input[data-ride-key="alightingDate"]').setValue('2024-05-01');
    await editor.get('input[data-ride-key="fareAmount"]').setValue('-10');
    await editor.trigger('submit');
    expect(wrapper.emitted('edit')).toBeUndefined();
    expect(editor.get('[role="alert"]').text()).toContain('实付票价仅允许填写非负数字');

    await editor.get('input[data-ride-key="fareAmount"]').setValue('12.345');
    await editor.trigger('submit');
    expect(wrapper.emitted('edit')).toBeUndefined();

    // 切换币种与合法金额、填写运营商与下车时间（同日此时需一并保存 alightingDate）
    await editor.get('select[data-ride-key="fareCurrency"]').setValue('HKD');
    await editor.get('input[data-ride-key="fareAmount"]').setValue('28');
    await editor.get('input[data-ride-key="alightingTime"]').setValue('09:15');
    await editor.get('input[data-ride-key="operator"]').setValue('示例运营商');
    await editor.trigger('submit');
    expect(wrapper.emitted('edit')?.[0]).toEqual(['advanced', record.id, {
      note: '', vehicle: '',
      vehicleDetails: { model: '', number: '', formation: '' },
      rideDetails: {
        alightingDate: '2024-05-01',
        alightingTime: '09:15',
        trainNumber: 'D001',
        destination: '示例南站',
        operator: '示例运营商',
        carNumber: '3号车厢',
        seatNumber: '12F',
        fare: { amount: '28', currency: 'HKD' },
      },
    }]);

    // 失败反馈：表单保持展开、保留输入并在按钮旁显示红色提示
    await wrapper.setProps({
      editFeedback: { seq: 1, layer: 'advanced', id: record.id, ok: false, message: '无法调用本地浏览器存储，请检查后重试。（输入已保留，可重试保存）' },
    });
    expect(wrapper.find('.list form').exists()).toBe(true);
    expect(wrapper.get('.edit-actions [role="alert"]').text()).toBe('无法调用本地浏览器存储，请检查后重试。（输入已保留，可重试保存）');
    expect((editor.get('input[data-ride-key="operator"]').element as HTMLInputElement).value).toBe('示例运营商');

    // 支持全部清空后发出空 rideDetails 对象，并在收到成功反馈后自动收起且在卡片顶部亮出绿色提示
    for (const key of ['alightingTime', 'trainNumber', 'destination', 'operator', 'carNumber', 'seatNumber', 'fareAmount']) {
      await editor.get(`input[data-ride-key="${key}"]`).setValue('');
    }
    await editor.trigger('submit');
    expect(wrapper.emitted('edit')?.[1]).toEqual(['advanced', record.id, {
      note: '', vehicle: '',
      vehicleDetails: { model: '', number: '', formation: '' },
      rideDetails: {},
    }]);
    await wrapper.setProps({
      editFeedback: { seq: 2, layer: 'advanced', id: record.id, ok: true, message: '备注与乘车信息已保存' },
    });
    expect(wrapper.find('.list form').exists()).toBe(false);
    expect(wrapper.get('.list > li').classes()).toContain('is-recently-saved');
    expect(wrapper.get('.record-saved-banner').text()).toContain('备注与乘车信息已保存');
  });

  test('原本无 rideDetails 时在打开表单内先填再清空仍发出空 rideDetails 覆盖', async () => {
    const record = fact({ id: 'adv-no-ride-initially' });
    const wrapper = mount(SavedRecordsPanel, { props: { network, facts: { basic: [], advanced: [record] } } });
    wrappers.push(wrapper);
    await wrapper.findAll('button').find(button => button.text() === '编辑备注与乘车信息')!.trigger('click');
    const editor = wrapper.get('.list form');
    await editor.get('input[data-ride-key="trainNumber"]').setValue('D1');
    await editor.trigger('submit');
    await editor.get('input[data-ride-key="trainNumber"]').setValue('');
    await editor.trigger('submit');
    expect(wrapper.emitted('edit')?.[1]).toEqual(['advanced', record.id, {
      note: '', vehicle: '',
      vehicleDetails: { model: '', number: '', formation: '' },
      rideDetails: {},
    }]);
  });

  test('已保存展示物理线、旧记录服务线及进阶线路顺序，并保留保存顺序', async () => {
    const secondService = { ...network.services[0], id: 'S2', name: '接续线' };
    const withServices = { ...network, services: [...network.services, secondService] };
    const basic = [
      { ...fact({ id: 'first', occurredOn: '2024-06-01' }), physicalLineId: 'L1', serviceLineIds: [], note: '乘车备注' },
      fact({ id: 'second', occurredOn: '2024-01-01' }),
      { ...fact({ id: 'third' }), physicalLineId: 'unknown-line' },
    ];
    const advanced = [fact({ id: 'advanced', serviceLineIds: ['S2', 'S1'] })];
    const summaries = summarizeRecords({ basic, advanced }, withServices);
    expect(summaries.map(row => row.id)).toEqual(['first', 'second', 'third', 'advanced']);
    expect(summaries.map(row => row.lineNames)).toEqual([['一号线'], ['一号线'], ['unknown-line'], ['接续线', '一号线']]);
    const wrapper = mount(SavedRecordsPanel, { props: { network: withServices, facts: { basic, advanced } } });
    wrappers.push(wrapper);
    // 默认进阶层只有一条进阶记录；选择记录时间升序查看补录保存顺序。
    expect(wrapper.findAll('.list > li')).toHaveLength(1);
    expect(wrapper.get('.list .record-line').text()).toBe('线路：接续线 → 一号线');
    await wrapper.findAll('.layers button').find(button => button.text() === '补录')!.trigger('click');
    await wrapper.findAll('.sort-controls button').find(button => button.text() === '记录时间')!.trigger('click');
    await wrapper.get('.sort-controls > button').trigger('click');
    const rows = wrapper.findAll('.list > li');
    expect(rows[0].get('time').attributes('datetime')).toBe('2024-06-01');
    expect(rows[0].get('.record-line').text()).toBe('线路：一号线');
    expect(rows[0].get('.record-note').text()).toBe('乘车备注');
    expect(rows[1].get('time').text()).toBe('2024-01-01');
    expect(rows[2].get('.record-line').text()).toBe('线路：unknown-line');
  });

  test('部分重叠：预览列出将保存的分段与段数，提交不被拦截', async () => {
    // 当前 A→D 有两段，已有记录只覆盖 sAB：保存时扣除 sAB，只写入 B→D 一段。
    const partialView = buildDateView(network, { onDate: ON_DATE, fromStationId: 'A', toStationId: 'D', serviceLineId: 'S1' });
    expect(partialView.normalSections.map(section => section.id)).toEqual(['sAB', 'sBD']);
    const wrapper = mount(RecordsPanel, { props: { network, view: partialView, facts: { basic: [fact()], advanced: [] } } });
    wrappers.push(wrapper);
    expect(wrapper.get('.save-preview').text()).toBe('本次将保存 1 段：站B→站D（1/2 段此前已记录）。');
    for (const stale of ['保存不会拦截', '统计按区间去重', '按区间重叠规则校验', '保存后统计不会重复计算']) {
      expect(wrapper.text()).not.toContain(stale);
    }
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined();
    await wrapper.get('form.form').trigger('submit');
    expect(wrapper.emitted('add')).toHaveLength(1);
  });

  test('中间段已记录：预览列出两段拆分；完全覆盖说明不会产生新记录', () => {
    // A→E 共 4 段，中间 B→D 已记录：保存时拆成 A→B 与 D→E 两段。
    const splitNetwork = fourSectionNetwork();
    const splitView = buildDateView(splitNetwork, { onDate: ON_DATE, fromStationId: 'A', toStationId: 'E', serviceLineId: 'S1' });
    expect(splitView.normalSections.map(section => section.id)).toEqual(['sAB', 'sBC', 'sCD', 'sDE']);
    const middle = fact({ fromStationId: 'B', toStationId: 'D', sectionIds: ['sBC', 'sCD'] });
    const split = mount(RecordsPanel, { props: { network: splitNetwork, view: splitView, facts: { basic: [middle], advanced: [] } } });
    wrappers.push(split);
    expect(split.get('.save-preview').text()).toBe('本次将保存 2 段：站A→站B、站D→站E（2/4 段此前已记录）。');

    const full = mount(RecordsPanel, { props: { network, view, facts: { basic: [fact()], advanced: [] } } });
    wrappers.push(full);
    expect(full.get('.save-preview').text()).toBe('本次区间全部此前已记录，保存不会产生新记录。');
    expect(full.text()).not.toContain('保存不会拦截');
    expect(full.get('button[type="submit"]').attributes('disabled')).toBeUndefined();
  });

  test('没有已验证径路或没有已记录区间时不显示保存预览', () => {
    expect(render([]).find('.save-preview').exists()).toBe(false);
    const other = mount(RecordsPanel, { props: { network, view, facts: { basic: [{ ...fact(), sectionIds: ['sCD'] }], advanced: [] } } });
    wrappers.push(other);
    expect(other.find('.save-preview').exists()).toBe(false);
  });

  test('旧记录缺 sectionIds 时视为未覆盖：不显示预览、不抛错、仍可提交', async () => {
    const legacy = { id: 'legacy', occurredOn: ON_DATE, fromStationId: 'A', toStationId: 'B', serviceLineIds: ['S1'], note: '', vehicle: '' };
    const wrapper = mount(RecordsPanel, { props: { network, view, facts: { basic: [legacy], advanced: [] } } });
    wrappers.push(wrapper);
    expect(wrapper.find('.save-preview').exists()).toBe(false);
    await wrapper.get('form.form').trigger('submit');
    expect(wrapper.emitted('add')).toHaveLength(1);
  });

  test('保存回执按实际写入结果反馈：单段、多段与未产生新记录', async () => {
    // 单段：说明保存了哪一段并清空备注。
    const single = render([]);
    await single.get('#record-note').setValue('单段');
    await single.get('form.form').trigger('submit');
    const singleId = (single.emitted('add')![0][0] as { id: string }).id;
    await single.setProps({ busy: true, facts: { basic: [fact()], advanced: [] } });
    expect(single.find('.save-preview').exists()).toBe(false);
    await single.setProps({ busy: false, savedRecordId: singleId,
      lastSave: { total: 2, covered: 1, runs: [{ id: singleId, fromStationId: 'B', toStationId: 'D', sectionIds: ['sBD'] }] } });
    expect(single.text()).toContain('补录已保存：站B→站D。');
    expect((single.get('#record-note').element as HTMLInputElement).value).toBe('');
    await single.setProps({ view: null });
    expect(single.get('.feedback').text()).toBe('补录已保存：站B→站D。');
    expect(single.find('.save-preview, form, [role="alert"]').exists()).toBe(false);
    await single.setProps({ view });
    expect(single.find('.feedback').exists()).toBe(false);

    // 多段：反馈列出拆分后的每一段。
    const split = render([]);
    await split.get('#record-note').setValue('多段');
    await split.get('form.form').trigger('submit');
    const splitId = (split.emitted('add')![0][0] as { id: string }).id;
    await split.setProps({ view: null, savedRecordId: splitId, lastSave: { total: 4, covered: 2, runs: [
      { id: splitId, fromStationId: 'A', toStationId: 'B', sectionIds: ['sAB'] },
      { id: `${splitId}-2`, fromStationId: 'C', toStationId: 'D', sectionIds: ['sCD'] },
    ] } });
    expect(split.text()).toContain('补录已拆分为 2 段保存：站A→站B、站C→站D。');
    await split.setProps({ view });
    expect((split.get('#record-note').element as HTMLInputElement).value).toBe('');

    // 全部已记录：不产生新记录，备注保留，避免让人以为输入已被采纳。
    const duplicate = render([]);
    await duplicate.get('#record-note').setValue('重复');
    await duplicate.get('form.form').trigger('submit');
    const duplicateId = (duplicate.emitted('add')![0][0] as { id: string }).id;
    await duplicate.setProps({ facts: { basic: [fact()], advanced: [] },
      savedRecordId: duplicateId, lastSave: { total: 1, covered: 1, runs: [] } });
    expect(duplicate.text()).toContain('本次区间全部此前已记录，未产生新记录。');
    expect((duplicate.get('#record-note').element as HTMLInputElement).value).toBe('重复');
    await duplicate.get('#record-note').setValue('下一次备注');
    expect(duplicate.find('.feedback').exists()).toBe(false);
  });

  test('保存失败保留备注且可重试；重算失败保留已有重试入口', async () => {
    const wrapper = render([]);
    await wrapper.get('#record-note').setValue('保留');
    await wrapper.get('form.form').trigger('submit');
    await wrapper.setProps({ alert: { message: '本地写入失败', retryable: true } });
    expect((wrapper.get('#record-note').element as HTMLInputElement).value).toBe('保留');
    expect(wrapper.text()).toContain('本地写入失败');
    await wrapper.get('form.form').trigger('submit');
    expect(wrapper.emitted('add')).toHaveLength(2);
    await wrapper.findAll('button').find(button => button.text() === '重试统计')!.trigger('click');
    expect(wrapper.emitted('retry-calculation')).toHaveLength(1);
  });

  test('等待保存时用户新写的备注不会被成功回执清空', async () => {
    const wrapper = render([]);
    await wrapper.get('#record-note').setValue('第一条');
    await wrapper.get('form.form').trigger('submit');
    const command = wrapper.emitted('add')![0][0] as { id: string };
    await wrapper.get('#record-note').setValue('下一条');
    await wrapper.setProps({ savedRecordId: command.id });
    expect((wrapper.get('#record-note').element as HTMLInputElement).value).toBe('下一条');
  });
});

const advanced = [
  { ...fact(), id: 'a', note: '第一笔', occurredOn: '2025-01-02', rideDetails: { boardingTime: '08:00' } },
  { ...fact(), id: 'b', note: '第二笔', occurredOn: '2025-01-01' },
  { ...fact(), id: 'c', note: '第三笔', occurredOn: '2025-01-02', rideDetails: { boardingTime: '08:00' } },
  { ...fact(), id: 'd', note: '第四笔', occurredOn: '2025-01-02' },
];
function renderSaved(extra: { busy?: boolean } = {}) {
  const wrapper = mount(SavedRecordsPanel, {
    props: { network, facts: { basic: [], advanced }, ...extra },
  });
  wrappers.push(wrapper);
  return wrapper;
}
function notes(wrapper: ReturnType<typeof renderSaved>) {
  return wrapper.findAll('.list > li .record-note').map(row => row.text());
}

describe('已保存记录排序控件', () => {
  test('默认记录时间降序，切换乘车时间与升降序后更新可见列表和无障碍状态', async () => {
    const wrapper = renderSaved();
    const controls = wrapper.get('[aria-label="记录排序"]');
    expect(notes(wrapper)).toEqual(['第四笔', '第三笔', '第二笔', '第一笔']);
    expect(controls.findAll('button')[0].attributes('aria-pressed')).toBe('false');
    expect(controls.findAll('button')[1].attributes('aria-pressed')).toBe('true');
    await controls.findAll('button')[0].trigger('click');
    expect(notes(wrapper)).toEqual(['第三笔', '第一笔', '第四笔', '第二笔']);
    expect(controls.findAll('button')[0].attributes('aria-pressed')).toBe('true');
    expect(controls.findAll('button')[1].attributes('aria-pressed')).toBe('false');
    await controls.findAll('button')[1].trigger('click');
    expect(notes(wrapper)).toEqual(['第四笔', '第三笔', '第二笔', '第一笔']);
    expect(controls.findAll('button')[1].attributes('aria-pressed')).toBe('true');
    const direction = controls.get('button[aria-label]');
    await direction.trigger('click');
    expect(direction.text()).toBe('升序 ↑');
    expect(direction.attributes('aria-label')).toContain('切换为降序');
    expect(notes(wrapper)).toEqual(['第一笔', '第二笔', '第三笔', '第四笔']);
    await controls.findAll('button')[0].trigger('click');
    expect(notes(wrapper)).toEqual(['第二笔', '第一笔', '第三笔', '第四笔']);
  });

  test('删除或保存忙碌时禁用全部排序控件', () => {
    const wrapper = renderSaved({ busy: true });
    expect(wrapper.get('[aria-label="记录排序"]').findAll('button').every(button => button.attributes('disabled') !== undefined)).toBe(true);
  });
});

describe('已保存记录分页', () => {
  const rows = Array.from({ length: 120 }, (_, i) => ({ ...fact(), id: String(i + 1), note: `第${i + 1}笔` }));
  const pager = 'nav[aria-label="记录分页"]';

  test('全量排序后只摘要和渲染当前页，切层、切换排序字段或方向回第一页', async () => {
    const wrapper = renderSaved();
    expect(wrapper.find(pager).exists()).toBe(false);
    let readFirst = false;
    const first = { ...rows[0], get sectionIds() { readFirst = true; return ['sAB']; } };
    await wrapper.setProps({ facts: { basic: rows.slice(0, 51), advanced: [first, ...rows.slice(1)] } });
    const bar = wrapper.get(pager);
    const [previous, next] = bar.findAll('button');
    expect(wrapper.get('.count').text()).toBe('已保存（120 条）');
    expect(bar.get('[role="status"]').text()).toBe('第 1 / 3 页，共 120 条');
    expect(previous.attributes('disabled')).toBeDefined();
    expect(notes(wrapper)).toEqual(rows.slice(70).reverse().map(row => row.note));
    expect(readFirst).toBe(false);
    await next.trigger('click');
    expect(bar.text()).toContain('第 2 / 3 页');
    expect(notes(wrapper)).toEqual(rows.slice(20, 70).reverse().map(row => row.note));
    expect(readFirst).toBe(false);
    await next.trigger('click');
    expect(bar.text()).toContain('第 3 / 3 页');
    expect(notes(wrapper)).toEqual(rows.slice(0, 20).reverse().map(row => row.note));
    expect(readFirst).toBe(true);
    expect(next.attributes('disabled')).toBeDefined();
    await previous.trigger('click');
    expect(bar.text()).toContain('第 2 / 3 页');
    await wrapper.findAll('.layers button')[1].trigger('click');
    expect(bar.text()).toContain('第 1 / 2 页，共 51 条');
    await next.trigger('click');
    await wrapper.findAll('.sort-options button')[0].trigger('click');
    expect(bar.text()).toContain('第 1 / 2 页');
    await next.trigger('click');
    await wrapper.get('.sort-controls > button').trigger('click');
    expect(bar.text()).toContain('第 1 / 2 页');
    expect(notes(wrapper)[0]).toBe('第1笔');
  });

  test('删除末页唯一记录后回到上一页，剩 50 条时隐藏分页栏', async () => {
    const wrapper = renderSaved();
    await wrapper.setProps({ facts: { basic: [], advanced: rows.slice(0, 101) } });
    const next = wrapper.get(pager).findAll('button')[1];
    await next.trigger('click');
    await next.trigger('click');
    expect(notes(wrapper)).toEqual(['第1笔']);
    await wrapper.get('button[aria-label^="删除 "]').trigger('click');
    await wrapper.get('.confirm button').trigger('click');
    expect(wrapper.emitted('remove')).toEqual([['advanced', '1']]);
    await wrapper.setProps({ facts: { basic: [], advanced: rows.slice(1, 101) } });
    expect(wrapper.get(pager).text()).toContain('第 2 / 2 页，共 100 条');
    expect(wrapper.findAll('.list > li')).toHaveLength(50);
    await wrapper.setProps({ facts: { basic: [], advanced: rows.slice(1, 51) } });
    expect(wrapper.find(pager).exists()).toBe(false);
    expect(wrapper.findAll('.list > li')).toHaveLength(50);
  });
});

describe('已保存记录提示', () => {
  test('标题下不再显示保存位置', () => {
    const wrapper = renderSaved();
    expect(wrapper.get('.section-head').text()).toBe('已保存的记录');
    expect(wrapper.find('.section-lead').exists()).toBe(false);
  });

  test('区间长度缺失时展开详情显示里程占位', async () => {
    const wrapper = renderSaved();
    await wrapper.setProps({ network: { ...network, sections: network.sections.map(row => ({ ...row, lengthMetres: null })) } });
    await wrapper.get('.details-toggle').trigger('click');
    expect(wrapper.get('.record-details p').text()).toBe('里程：未记录（缺少里程信息）');
  });

  test('删除前仍需行内确认', async () => {
    const wrapper = renderSaved();
    await wrapper.get('button[aria-label^="删除 "]').trigger('click');
    expect(wrapper.get('.confirm p').text()).toBe('确认删除这条记录？');
    expect(wrapper.emitted('remove')).toBeUndefined();
  });
});
