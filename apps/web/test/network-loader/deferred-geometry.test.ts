import { createHash, webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { buildSectionGeometryTable, ATTRIBUTION, ODBL_LICENSE_URL } from '../../../../packages/application/section-geometry.mjs';
import { createNetworkLoader } from '../../src/network-loader';
import { fixtureNetwork } from '../integration/fixtures';

beforeEach(() => vi.stubGlobal('crypto', webcrypto));
afterEach(() => vi.unstubAllGlobals());
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

function setup(defer = true) {
  const network = fixtureNetwork();
  const table = buildSectionGeometryTable({ snapshotId: network.snapshotId,
    coordinateSystem: 'WGS-84', provider: 'OpenStreetMap', attribution: ATTRIBUTION,
    license: { name: 'ODbL-1.0', url: ODBL_LICENSE_URL },
    sections: [{ section_id: network.sections[0]!.id, coordinates: [[0, 0], [.1, .1]] }],
  });
  const raw = JSON.stringify(table);
  const body = JSON.stringify({ derived: { section_geometry: { url: 'geometry.json', sha256: hash(raw) } } });
  const envelope = { kind: 'development-input', network,
    manifest: { snapshot_id: network.snapshotId, snapshot_as_of: network.snapshotAsOf,
      knowledge_through: network.knowledgeThrough, coverage_from: '2000-01-01', coverage_to: network.knowledgeThrough } };
  let broken: 'network' | 'checksum' | null = null;
  const fetch = vi.fn(async (url: RequestInfo | URL) => {
    if (!String(url).endsWith('geometry.json')) return new Response(body);
    if (broken === 'network') return new Response('Unavailable', { status: 503 });
    return new Response(broken === 'checksum' ? raw + ' ' : raw);
  });
  const loader = createNetworkLoader({ assets: [{ url: 'network.json', sha256: hash(body), sourceKind: 'real-internal-test' }],
    fetch, decodeEnvelope: async () => envelope as never, deferSectionGeometry: defer });
  return { loader, fetch, network, breakGeometry(value: typeof broken) { broken = value; } };
}

test('deferred geometry is fetched only when requested, cached separately, and bound to the chosen snapshot', async () => {
  const { loader, fetch, network } = setup();
  const loaded = await loader.load();
  expect(loaded.kind).toBe('ready');
  expect(fetch.mock.calls.map(([url]) => String(url))).toEqual(['/network.json']);
  expect(loader.select('2024-06-10').snapshotId).toBe(network.snapshotId);
  const geometry = await loader.loadSectionGeometry(network.snapshotId);
  expect(geometry?.sections.get(network.sections[0]!.id)).toEqual([[0, 0], [.1, .1]]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(await loader.loadSectionGeometry(network.snapshotId)).toBe(geometry);
  expect(fetch).toHaveBeenCalledTimes(2);
  await expect(loader.loadSectionGeometry('unknown')).rejects.toMatchObject({ code: 'E_SNAPSHOT' });
  loader.dispose();
});

test('geometry network failures and checksum failures keep the network ready and allow an explicit retry', async () => {
  const { loader, network, breakGeometry } = setup();
  await loader.load();
  breakGeometry('network');
  await expect(loader.loadSectionGeometry(network.snapshotId)).rejects.toMatchObject({ code: 'E_NETWORK' });
  expect(loader.getState().kind).toBe('ready');
  breakGeometry('checksum');
  await expect(loader.loadSectionGeometry(network.snapshotId)).rejects.toMatchObject({ code: 'E_CHECKSUM' });
  expect(loader.select('2024-06-10').snapshotId).toBe(network.snapshotId);
  breakGeometry(null);
  expect((await loader.loadSectionGeometry(network.snapshotId))?.sectionCount).toBe(1);
  loader.dispose();
});

test('default static loading still validates and loads geometry before becoming ready', async () => {
  const { loader, fetch, network } = setup(false);
  const loaded = await loader.load();
  expect(loaded.kind).toBe('ready');
  if (loaded.kind !== 'ready') throw new Error('Expected loaded network');
  expect(loaded.data.sectionGeometries.get(network.snapshotId)?.sectionCount).toBe(1);
  expect(fetch).toHaveBeenCalledTimes(2);
  loader.dispose();
});
