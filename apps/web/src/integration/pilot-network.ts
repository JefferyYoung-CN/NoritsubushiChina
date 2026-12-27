import { createSnapshotIndex, describeSnapshotCoverage, selectSnapshotByDate, type SnapshotDescriptor }
  from '../../../../packages/application/history-snapshots.mjs';
import { createNetworkLoader, type LoadedNetwork, type NetworkAsset, type NetworkSource } from '../network-loader';
import { pilotFetch } from '../transit-pilot';
import { readonlyMap } from './readonly-map';

export function createPilotNetwork(assets: readonly NetworkAsset[], windows: readonly SnapshotDescriptor[],
  create = createNetworkLoader): NetworkSource {
  if (!Array.isArray(windows) || assets.length !== windows.length || !assets.length) throw new Error('试点快照目录不完整');
  const index = createSnapshotIndex(windows);
  const loaders = assets.map(asset => create({ assets: [asset], baseUrl: '/', fetch: pilotFetch, deferSectionGeometry: true }));
  const networks = new Map<string, LoadedNetwork['network']>();
  let data: LoadedNetwork | undefined;
  async function ensure(i: number, signal?: AbortSignal) {
    const expected = windows[i];
    if (!expected) throw new Error('试点快照未登记');
    if (networks.has(expected.snapshotId)) return;
    const result = await loaders[i]!.load(signal);
    if (result.kind !== 'ready') throw result.kind === 'error' ? result.error : new Error('加载已取消');
    const actual = result.data.index.entries[0];
    if (!actual || (['snapshotId', 'snapshotAsOf', 'knowledgeThrough', 'coverageFrom', 'coverageTo'] as const)
      .some(key => actual[key] !== expected[key])) throw new Error('下载快照与本版日期窗口不一致');
    networks.set(expected.snapshotId, result.data.network);
    if (i === 0) data = Object.freeze({ ...result.data, index, coverage: describeSnapshotCoverage(index),
      get networks() { return readonlyMap(networks); } });
  }
  return {
    async load(signal) {
      await ensure(0, signal);
      if (!data) throw new Error('当前线网未载入');
      return { kind: 'ready', data, loadedAt: new Date().toISOString() };
    },
    async ensureDate(date, signal) {
      const selected = selectSnapshotByDate(index, date);
      await ensure(windows.findIndex(window => window.snapshotId === selected.snapshotId), signal);
    },
    select: date => selectSnapshotByDate(index, date),
    sectionGeometryUrl: id => loaders[windows.findIndex(window => window.snapshotId === id)]?.sectionGeometryUrl(id) ?? null,
    async loadSectionGeometry(id, signal) {
      const loader = loaders[windows.findIndex(window => window.snapshotId === id)];
      if (!loader || !networks.has(id)) throw new Error('所选线网尚未载入');
      return loader.loadSectionGeometry(id, signal);
    },
    dispose() { for (const loader of loaders) loader.dispose(); },
  };
}
