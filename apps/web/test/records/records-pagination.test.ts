import { afterEach, describe, expect, test } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import RecordsPagination from '../../src/records/RecordsPagination.vue';
import SavedRecordsPanel from '../../src/records/SavedRecordsPanel.vue';
import { fact, fixtureNetwork } from '../integration/fixtures';

const wrappers: ReturnType<typeof mount>[] = [];
afterEach(() => { wrappers.splice(0).forEach(wrapper => wrapper.unmount()); });
function renderRecords(count = 125) {
  const records = Array.from({ length: count }, (_, index) => ({ ...fact(), id: `record-${index}` }));
  const wrapper = mount(SavedRecordsPanel, {
    props: { network: fixtureNetwork(), facts: { basic: records, advanced: records } },
  });
  wrappers.push(wrapper);
  return wrapper;
}
function renderPagination(pageCount = 3000, page = 1) {
  const wrapper = mount(RecordsPagination, { props: { totalCount: pageCount * 20, pageCount, page, pageSize: 20 } });
  wrappers.push(wrapper);
  return wrapper;
}

describe('查看记录分页', () => {
  const rows = Array.from({ length: 120 }, (_, index) => ({ ...fact(), id: String(index + 1), note: `第${index + 1}笔` }));
  const notes = (wrapper: ReturnType<typeof renderRecords>) => wrapper.findAll('.record-note').map(node => node.text());

  test('全量排序后只摘要当前页，数字翻页与切层、排序保持正确的记录顺序', async () => {
    const wrapper = renderRecords(0);
    let readFirst = false;
    const first = { ...rows[0], get sectionIds() { readFirst = true; return ['sAB']; } };
    await wrapper.setProps({ facts: { basic: rows.slice(0, 51), advanced: [first, ...rows.slice(1)] } });
    const bar = wrapper.get('nav');
    const next = () => bar.findAll('button').find(button => button.text() === '下一页')!;
    const previous = () => bar.findAll('button').find(button => button.text() === '上一页')!;
    expect(wrapper.get('.count').text()).toBe('已保存（120 条）');
    expect(bar.get('[role="status"]').text()).toBe('第 1 / 6 页，共 120 条');
    expect(previous().attributes('disabled')).toBeDefined();
    expect(notes(wrapper)).toEqual(rows.slice(100).reverse().map(row => row.note));
    expect(readFirst).toBe(false);
    await next().trigger('click');
    expect(bar.text()).toContain('第 2 / 6 页');
    expect(notes(wrapper)).toEqual(rows.slice(80, 100).reverse().map(row => row.note));
    expect(readFirst).toBe(false);
    await bar.get('[aria-label="第 6 页"]').trigger('click');
    expect(notes(wrapper)).toEqual(rows.slice(0, 20).reverse().map(row => row.note));
    expect(readFirst).toBe(true);
    expect(next().attributes('disabled')).toBeDefined();
    await previous().trigger('click');
    expect(bar.text()).toContain('第 5 / 6 页');
    await wrapper.findAll('.layers button')[1].trigger('click');
    expect(bar.text()).toContain('第 1 / 3 页，共 51 条');
    await next().trigger('click');
    await wrapper.findAll('.sort-options button')[0].trigger('click');
    expect(bar.text()).toContain('第 1 / 3 页');
    await next().trigger('click');
    await wrapper.get('.sort-controls > button').trigger('click');
    expect(bar.text()).toContain('第 1 / 3 页');
    expect(notes(wrapper)[0]).toBe('第1笔');
  });

  test('按乘车时间排序时，保存后跟随移到下一页的记录并聚焦详情内的编辑按钮', async () => {
    const others = rows.slice(0, 20).map(row => ({ ...row, rideDetails: { boardingTime: '09:00' } }));
    const record = { ...fact(), rideDetails: { boardingTime: '10:00', alightingTime: '10:30' } };
    const wrapper = mount(SavedRecordsPanel, {
      attachTo: document.body, props: { network: fixtureNetwork(), facts: { basic: [], advanced: [...others, record] } },
    });
    wrappers.push(wrapper);
    await wrapper.get('.sort-options button').trigger('click');
    await wrapper.get('.details-toggle').trigger('click');
    await wrapper.get('.record-details button').trigger('click');
    await wrapper.get('[data-ride-key="boardingTime"]').setValue('08:00');
    await wrapper.get('.edit-form').trigger('submit');
    const updated = { ...record, rideDetails: { ...record.rideDetails, boardingTime: '08:00' } };
    await wrapper.setProps({
      facts: { basic: [], advanced: [...others, updated] },
      editFeedback: { seq: 1, layer: 'advanced', id: record.id, ok: true, message: '备注与乘车信息已保存' },
    });
    await flushPromises();
    expect(wrapper.get('[aria-current="page"]').text()).toBe('2');
    expect(wrapper.get('.record-details').text()).toContain('乘车时长：2 小时 30 分钟');
    expect(document.activeElement).toBe(wrapper.get('.record-details button').element);
  });

  test('删除末页唯一记录回退上一页，收缩至一页仍显示条数选择', async () => {
    const wrapper = renderRecords(0);
    await wrapper.setProps({ facts: { basic: [], advanced: rows.slice(0, 41) } });
    await wrapper.get('[aria-label="第 3 页"]').trigger('click');
    expect(notes(wrapper)).toEqual(['第1笔']);
    await wrapper.get('button[aria-label^="删除 "]').trigger('click');
    await wrapper.get('.confirm button').trigger('click');
    expect(wrapper.emitted('remove')).toEqual([['advanced', '1']]);
    await wrapper.setProps({ facts: { basic: [], advanced: rows.slice(1, 41) } });
    expect(wrapper.get('nav').text()).toContain('第 2 / 2 页，共 40 条');
    expect(wrapper.findAll('.list > li')).toHaveLength(20);
    await wrapper.setProps({ facts: { basic: [], advanced: rows.slice(1, 21) } });
    expect(wrapper.get('nav').text()).toContain('第 1 / 1 页，共 20 条');
    expect(wrapper.find('nav select').exists()).toBe(true);
    expect(wrapper.find('nav button').exists()).toBe(false);
    expect(wrapper.findAll('.list > li')).toHaveLength(20);
  });

  test('默认每页显示 20 条，单页仍可选择数量，空列表不显示分页栏', () => {
    const wrapper = renderRecords();
    expect(wrapper.findAll('.list > li')).toHaveLength(20);
    expect((wrapper.get('select').element as HTMLSelectElement).value).toBe('20');
    expect(wrapper.get('nav').text()).toContain('共 125 条');
    expect(wrapper.get('label').text()).toContain('每页显示');
    expect(wrapper.findAll('option').map(option => option.attributes('value'))).toEqual(['20', '50', '100']);
    const single = renderRecords(5);
    expect(single.find('nav select').exists()).toBe(true);
    expect(single.find('nav form').exists()).toBe(false);
    expect(renderRecords(0).find('nav').exists()).toBe(false);
  });

  test('切换 50、100 条均回到第一页，并显示对应条数', async () => {
    const wrapper = renderRecords();
    for (const size of [50, 100]) {
      await wrapper.get('[aria-label="第 2 页"]').trigger('click');
      expect(wrapper.get('[aria-current="page"]').text()).toBe('2');
      await wrapper.get('select').setValue(String(size));
      expect(wrapper.get('[aria-current="page"]').text()).toBe('1');
      expect(wrapper.findAll('.list > li')).toHaveLength(size);
    }
  });

  test('切换记录层、排序字段与排序方向回到第一页并保留每页条数', async () => {
    const wrapper = renderRecords();
    await wrapper.get('select').setValue('50');
    for (const selector of ['.layers button:nth-child(2)', '.sort-options button:first-child', '.sort-controls > button']) {
      await wrapper.get('[aria-label="第 2 页"]').trigger('click');
      await wrapper.get(selector).trigger('click');
      expect(wrapper.get('[aria-current="page"]').text()).toBe('1');
      expect((wrapper.get('select').element as HTMLSelectElement).value).toBe('50');
      expect(wrapper.findAll('.list > li')).toHaveLength(50);
    }
  });

  test('数字页码、上一页与下一页显示对应记录，首尾按钮禁用', async () => {
    const wrapper = renderRecords(41);
    const previous = () => wrapper.findAll('nav button').find(button => button.text() === '上一页')!;
    const next = () => wrapper.findAll('nav button').find(button => button.text() === '下一页')!;
    expect(previous().attributes('disabled')).toBeDefined();
    await wrapper.get('[aria-label="第 3 页"]').trigger('click');
    expect(wrapper.findAll('.list > li')).toHaveLength(1);
    expect(wrapper.get('[aria-current="page"]').text()).toBe('3');
    expect(next().attributes('disabled')).toBeDefined();
    await previous().trigger('click');
    expect(wrapper.get('[aria-current="page"]').text()).toBe('2');
    await next().trigger('click');
    expect(wrapper.get('[aria-current="page"]').text()).toBe('3');
  });

  test('几千页也仅渲染七个页码槽位，包含首尾页、当前页与省略号', async () => {
    const wrapper = renderPagination();
    const slots = () => wrapper.findAll('nav > button[aria-label], nav > span[aria-hidden]').map(node => node.text());
    expect(slots()).toEqual(['1', '2', '3', '4', '5', '…', '3000']);
    await wrapper.setProps({ page: 1500 });
    expect(slots()).toEqual(['1', '…', '1499', '1500', '1501', '…', '3000']);
    expect(wrapper.get('[aria-current="page"]').text()).toBe('1500');
    await wrapper.setProps({ page: 3000 });
    expect(slots()).toEqual(['1', '…', '2996', '2997', '2998', '2999', '3000']);
    await wrapper.setProps({ pageCount: 7, page: 4 });
    expect(slots()).toEqual(['1', '2', '3', '4', '5', '6', '7']);
  });

  test('提交跳转页码显示目标页，合法输入清除之前的错误', async () => {
    const wrapper = renderRecords(41);
    await wrapper.get('nav input').setValue('4');
    await wrapper.get('nav form').trigger('submit');
    expect(wrapper.get('[aria-current="page"]').text()).toBe('1');
    expect(wrapper.get('[role="alert"]').text()).toBe('请输入 1 到 3 之间的页码');
    await wrapper.get('nav input').setValue('3');
    await wrapper.get('nav form').trigger('submit');
    expect(wrapper.get('[aria-current="page"]').text()).toBe('3');
    expect(wrapper.findAll('.list > li')).toHaveLength(1);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  test.each(['', '0', '3001', '-1', '1.5', 'abc', '1e2', 'Infinity'])(
    '无效跳转输入 %j 显示提示并保持当前页', async value => {
      const wrapper = renderPagination(3000, 2);
      await wrapper.get('input').setValue(value);
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('update:page')).toBeUndefined();
      expect(wrapper.get('[aria-current="page"]').text()).toBe('2');
      expect(wrapper.get('[role="alert"]').text()).toBe('请输入 1 到 3000 之间的页码');
    },
  );

  test('保存期间分页控件禁用，提交跳转也不会产生事件', async () => {
    const wrapper = renderPagination();
    await wrapper.get('input').setValue('2');
    await wrapper.setProps({ busy: true });
    expect(wrapper.findAll('button, input, select').every(node => node.attributes('disabled') !== undefined)).toBe(true);
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('update:page')).toBeUndefined();
  });

  test('页码范围变化和点击数字页码会清除旧跳转错误', async () => {
    const wrapper = renderPagination();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    await wrapper.setProps({ pageCount: 10 });
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    await wrapper.get('form').trigger('submit');
    await wrapper.get('[aria-label="第 2 页"]').trigger('click');
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.emitted('update:page')).toEqual([[2]]);
  });
});
