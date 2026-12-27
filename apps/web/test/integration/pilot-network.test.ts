import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createNetworkLoader } from '../../src/network-loader';
import { createPilotNetwork } from '../../src/integration/pilot-network';
import { fixtureNetwork } from './fixtures';
vi.mock('../../src/transit-pilot', () => ({ pilotFetch: vi.fn() }));
beforeEach(() => vi.stubGlobal('crypto', webcrypto));
afterEach(() => vi.unstubAllGlobals());
const windows = [
  { snapshotId: 'current', snapshotAsOf: '2024-01-01', knowledgeThrough: '2030-12-31', coverageFrom: '2020-01-01', coverageTo: '2030-12-31' },
  { snapshotId: 'historical', snapshotAsOf: '2019-12-31', knowledgeThrough: '2019-12-31', coverageFrom: '1997-01-01', coverageTo: '2019-12-31' },
];
function setup() {
  let fail = false, mismatch = false;
  const fetch = vi.fn(async () => fail ? new Response('', { status: 503 }) : new Response('{}'));
  const loader = createPilotNetwork(windows.map(w => ({ url: w.snapshotId, sha256: 'a'.repeat(64), sourceKind: 'real-internal-test' })), windows,
    options => createNetworkLoader({ ...options, fetch, decodeEnvelope: async () => {
      const w = windows.find(w => w.snapshotId === options.assets[0]!.url)!;
      const network = { ...fixtureNetwork(), ...w, knowledgeThrough: mismatch ? '2031-01-01' : w.knowledgeThrough };
      return { kind: 'development-input', network, manifest: { snapshot_id: w.snapshotId,
        snapshot_as_of: w.snapshotAsOf, knowledge_through: network.knowledgeThrough,
        coverage_from: w.coverageFrom, coverage_to: w.coverageTo } } as never;
    } }));
  return { loader, fetch, fail(value: boolean) { fail = value; }, mismatch() { mismatch = true; } };
}

test('startup loads current network only, first historical selection loads once and preserves both', async () => {
  const app = setup(); const initial = await app.loader.load();
  expect(initial.kind).toBe('ready'); if (initial.kind !== 'ready') throw new Error('Expected ready');
  expect(app.fetch).toHaveBeenCalledTimes(1);
  expect(initial.data.coverage.earliestCoverageFrom).toBe('1997-01-01');
  expect([...initial.data.networks.keys()]).toEqual(['current']);
  await app.loader.ensureDate!('2010-01-01');
  expect(app.fetch).toHaveBeenCalledTimes(2);
  expect(initial.data.networks.has('historical')).toBe(true);
  expect(app.loader.select('2010-01-01').snapshotId).toBe('historical');
  await app.loader.ensureDate!('2011-01-01'); await app.loader.ensureDate!('2024-01-01');
  expect(app.fetch).toHaveBeenCalledTimes(2); app.loader.dispose();
});

test('failed historical fetch can retry without losing the current verified network', async () => {
  const app = setup(); const result = await app.loader.load();
  app.fail(true); await expect(app.loader.ensureDate!('2010-01-01')).rejects.toMatchObject({ code: 'E_NETWORK' });
  expect(result.kind === 'ready' && [...result.data.networks.keys()]).toEqual(['current']);
  app.fail(false); await app.loader.ensureDate!('2010-01-01');
  expect(result.kind === 'ready' && result.data.networks.has('historical')).toBe(true); app.loader.dispose();
});

test('decoded history must match every pinned window field before becoming selectable content', async () => {
  const app = setup(); const result = await app.loader.load(); app.mismatch();
  await expect(app.loader.ensureDate!('2010-01-01')).rejects.toThrow('日期窗口不一致');
  expect(result.kind === 'ready' && result.data.networks.has('historical')).toBe(false); app.loader.dispose();
});
