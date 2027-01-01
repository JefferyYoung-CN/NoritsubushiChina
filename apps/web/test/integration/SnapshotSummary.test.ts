import { mount } from '@vue/test-utils';
import { expect, test } from 'vitest';
import { toOverview } from '../../src/input';
import SnapshotSummary from '../../src/integration/SnapshotSummary.vue';
import { fixtureNetwork } from './fixtures';

test('线网版本一行展示，模拟包不显示正式版本，不展示内部快照标识', async () => {
  const overview = toOverview(fixtureNetwork());
  const wrapper = mount(SnapshotSummary, { props: { overview, coverage: null } });
  const metadata = () => Object.fromEntries(wrapper.findAll('.metadata div').map(row =>
    [row.get('dt').text(), row.get('dd').text()]));

  expect(wrapper.get('.section-lead').text()).toBe('当前数据包概况');
  expect(metadata()).toMatchObject({ 线网数据版本: '模拟（2024.01）' });
  expect(metadata()).not.toHaveProperty('内部快照标识');
  expect(wrapper.text()).not.toContain('内部快照标识');
  expect(wrapper.text()).not.toContain(overview.snapshotId);
  await wrapper.setProps({ overview: { ...overview, sourceKind: 'real-internal-test', snapshotId: 'test-real' } });
  expect(metadata()).toMatchObject({ 线网数据版本: '2026.12.02' });
  expect(wrapper.text()).not.toContain('test-real');
  expect(wrapper.find('.note').exists()).toBe(false);
  await wrapper.setProps({ overview: { ...overview, stationCount: 0 } });
  expect(wrapper.get('.empty').text()).toBe('当前数据包异常，请反馈报障');
  wrapper.unmount();
});
