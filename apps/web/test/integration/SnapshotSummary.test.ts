import { mount } from '@vue/test-utils';
import { expect, test } from 'vitest';
import { toOverview } from '../../src/input';
import SnapshotSummary from '../../src/integration/SnapshotSummary.vue';
import { fixtureNetwork } from './fixtures';

test('线网版本与内部快照标识分行展示，模拟包不显示正式版本', async () => {
  const overview = toOverview(fixtureNetwork());
  const wrapper = mount(SnapshotSummary, { props: { overview, coverage: null } });
  const metadata = () => Object.fromEntries(wrapper.findAll('.metadata div').map(row =>
    [row.get('dt').text(), row.get('dd').text()]));

  expect(metadata()).toMatchObject({ 线网数据版本: '模拟（2024.01）', 内部快照标识: overview.snapshotId });
  await wrapper.setProps({ overview: { ...overview, sourceKind: 'real-internal-test', snapshotId: 'test-real' } });
  expect(metadata()).toMatchObject({ 线网数据版本: '2026.12.01', 内部快照标识: 'test-real' });
  wrapper.unmount();
});
