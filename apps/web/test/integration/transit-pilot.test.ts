import { readFileSync } from 'node:fs';
import { createHash, webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { getVehicleVersion, loadPilotCatalog, pilotFetch } from '../../src/transit-pilot';

const request = vi.fn();
const stored = new Map<string, Response>();
const cache = { match: vi.fn(async (url: string) => stored.get(url)?.clone()),
  delete: vi.fn(async (url: string) => stored.delete(url)),
  put: vi.fn(async (url: string, response: Response) => { stored.set(url, response.clone()); }) };
const json = (body: unknown) => new Response(JSON.stringify(body));
const snapshotId = 'simulated-demo-0001';
const envelope = readFileSync('../../demo/envelopes/reduced-envelope.json', 'utf8');
const sha256 = createHash('sha256').update(envelope).digest('hex');
const asset = { url: 'application-input/reduced-' + sha256 + '.json', sha256, sourceKind: 'simulated', snapshotId };
const window = { snapshotId, snapshotAsOf: '2024-06-01', knowledgeThrough: '2030-12-31',
  coverageFrom: '2024-06-01', coverageTo: '2030-12-31' };
const mapping = { snapshots: ['prior'], stationSplits: [{ retiredStationId: 'old', targetStationIds: ['new'] }],
  throughServicePairs: [['A', 'B'], { services: ['B', 'C'], validFrom: '2024-01-01', validTo: null }] };
const catalog = () => ({ schemaVersion: 'transit-pilot.v1', assets: [asset], vehicleVersions: { '020': 'c'.repeat(64), '010': 'b'.repeat(64) },
  windows: [window], reviewedMapping: { [snapshotId]: mapping } });
const signal = () => new AbortController().signal;
const text = '{"synthetic":true}';
const digest = createHash('sha256').update(text).digest('hex');
const path = `application-input/envelope-${digest}.json`;
const url = '/internal/transit/' + path;
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('caches', { open: vi.fn(async () => cache) });
  request.mockReset(); stored.clear(); vi.clearAllMocks();
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.doUnmock('../../.generated/input-asset'); });

test('runtime catalogue replaces build metadata, then a legacy refresh restores the static mapping', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_TRANSIT_PILOT', '1');
  vi.stubEnv('VITE_TRANSIT_WINDOWS', 'invalid');
  vi.doMock('../../.generated/input-asset', () => ({ inputAssets: [] }));
  const { loadNetworkInput, reviewedFor } = await import('../../src/integration/network-input');
  const remote = '/internal/transit/' + asset.url;
  request.mockResolvedValueOnce(json({ ...catalog(), assets: [{ ...asset, url: remote }] }))
    .mockResolvedValueOnce(new Response(envelope));
  const result = await loadNetworkInput(undefined, signal());
  expect(result.network.snapshotId).toBe(snapshotId);
  expect(request.mock.calls.map(call => call[0])).toEqual(['/internal/transit/catalog', remote]);
  expect(reviewedFor(snapshotId)).toEqual(mapping);
  expect(Object.isFrozen(reviewedFor(snapshotId)?.stationSplits[0].targetStationIds)).toBe(true);
  vi.stubEnv('VITE_TRANSIT_WINDOWS', JSON.stringify([window]));
  request.mockResolvedValueOnce(json({ ...catalog(), windows: undefined, reviewedMapping: undefined }));
  const refreshed = await loadNetworkInput(result.loader, signal());
  expect(reviewedFor(snapshotId)?.snapshots).toEqual([]);
  refreshed.loader.dispose();
});

test('ordinary demo loads its generated manifest and mapping without contacting the catalogue', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_TRANSIT_PILOT', '0');
  vi.stubEnv('VITE_TRANSIT_WINDOWS', 'invalid');
  const { loadNetworkInput, reviewedFor } = await import('../../src/integration/network-input');
  request.mockResolvedValueOnce(new Response(envelope));
  const result = await loadNetworkInput(undefined, signal());
  expect(request.mock.calls.map(call => call[0])).toEqual(['/' + asset.url]);
  expect(reviewedFor(result.network.snapshotId)?.snapshots).toEqual([]);
  result.loader.dispose();
});

test('directory accepts relative paths and independently versioned vehicles', async () => {
  request.mockResolvedValue(json(catalog()));
  expect((await loadPilotCatalog(signal())).assets).toEqual([asset]);
  expect(getVehicleVersion('020')).toBe('c'.repeat(64));
  expect(getVehicleVersion('010')).toBe('b'.repeat(64));
  expect(getVehicleVersion('0757')).toBeNull();
  expect(getVehicleVersion()).toBeNull();
  expect(request.mock.calls[0]![1]).toMatchObject({ credentials: 'omit', cache: 'no-store', redirect: 'error' });
});

test('catalogue validates mapping provenance but returns only frozen business fields', async () => {
  const row = { ...mapping, source: 'demo', sha256, throughReview: { source: 'demo review', sha256: digest } };
  request.mockResolvedValueOnce(json({ ...catalog(), reviewedMapping: { [snapshotId]: row } }));
  const result = (await loadPilotCatalog(signal())).reviewedMapping?.[snapshotId];
  expect(result).toStrictEqual(mapping);
  expect(Object.isFrozen(result)).toBe(true);
});

test('catalogue rejects invalid mapping provenance and unknown fields', async () => {
  for (const patch of [
    { source: '' }, { source: ' ' }, { source: 42 }, { source: 'x'.repeat(501) },
    { sha256: 'a'.repeat(63) }, { sha256: 'A'.repeat(64) }, { sha256: 'g'.repeat(64) }, { sha256: null },
    { throughReview: null }, { throughReview: { source: 'demo' } }, { throughReview: { sha256 } },
    { throughReview: { source: 'demo', sha256, unexpected: true } },
    { throughReview: { source: ' ', sha256 } }, { throughReview: { source: 'demo', sha256: 'A'.repeat(64) } },
    { unexpected: true },
  ]) {
    request.mockResolvedValueOnce(json({ ...catalog(), reviewedMapping: { [snapshotId]: { ...mapping, ...patch } } }));
    await expect(loadPilotCatalog(signal()), JSON.stringify(patch)).rejects.toMatchObject({ code: 'E_FORMAT' });
  }
});

test('invalid assets, windows and mapping cannot use legacy fallbacks', async () => {
  vi.stubEnv('VITE_TRANSIT_WINDOWS', JSON.stringify([window]));
  for (const patch of [
    ...[{}, { '': 'c'.repeat(64) }, { ' ': 'c'.repeat(64) }, { '020': 'invalid' },
      { '020': 'C'.repeat(64) }, null, []].map(vehicleVersions => ({ vehicleVersions })), { assets: [] }, { assets: asset },
    ...[{ url: '../' + asset.url }, { url: asset.url + '?x' }, { sha256: 'd'.repeat(64) },
      { sha256: sha256.toUpperCase() }, { snapshotId: ' ' }, { sourceKind: 'unknown' }]
      .map(row => ({ assets: [{ ...asset, ...row }] })),
    ...[null, [], [window, window], [{ ...window, snapshotId: 'other' }], [{ ...window, coverageFrom: null }],
      [{ ...window, coverageFrom: '2024-02-30' }], [{ ...window, coverageTo: '2031-01-01' }]].map(windows => ({ windows })),
    { reviewedMapping: null }, { reviewedMapping: [] },
    ...[{ snapshots: undefined }, { snapshots: [42] }, { stationSplits: [{}] }, { throughServicePairs: [['A', 'A']] },
      { throughServicePairs: [{ services: ['A', 'B'], validTo: 'bad' }] }]
      .map(row => ({ reviewedMapping: { [snapshotId]: { ...mapping, ...row } } })),
  ]) {
    request.mockResolvedValueOnce(json({ ...catalog(), ...patch }));
    await expect(loadPilotCatalog(signal())).rejects.toMatchObject({ code: expect.stringMatching(/^E_/) });
  }
  vi.stubEnv('VITE_TRANSIT_WINDOWS', undefined);
  request.mockResolvedValueOnce(json({ ...catalog(), windows: undefined }));
  await expect(loadPilotCatalog(signal())).rejects.toThrow('VITE_TRANSIT_WINDOWS');
});

test('catalogue timeout fails before the workspace deadline without substituting demo files', async () => {
  const timedOut = new AbortController(); timedOut.abort(new DOMException('Timed out', 'TimeoutError'));
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timedOut.signal);
  request.mockRejectedValueOnce(timedOut.signal.reason);
  await expect(loadPilotCatalog(signal())).rejects.toMatchObject({ code: 'E_TIMEOUT' });
  expect(timeout).toHaveBeenCalledWith(2500);
});

test('unreachable directory fails closed but a verified immutable file remains readable', async () => {
  request.mockRejectedValueOnce(new TypeError('offline'));
  await expect(loadPilotCatalog(signal())).rejects.toMatchObject({ code: 'E_NETWORK' });
  stored.set(url, new Response(text));
  expect(await (await pilotFetch('/' + path)).text()).toBe(text);
  expect(request).toHaveBeenCalledTimes(1);
});

test('server failure never selects demo data and cancellation remains a cancellation', async () => {
  request.mockResolvedValueOnce(new Response('', { status: 503 }));
  await expect(loadPilotCatalog(signal())).rejects.toMatchObject({ code: 'E_NETWORK' });
  const controller = new AbortController(); controller.abort();
  request.mockRejectedValueOnce(new TypeError('offline'));
  await expect(loadPilotCatalog(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
});

test('only a file matching its digest is cached and reused without another request', async () => {
  request.mockResolvedValueOnce(new Response(text));
  expect(await (await pilotFetch('/' + path)).text()).toBe(text);
  expect(cache.put).toHaveBeenCalledTimes(1);
  expect(await (await pilotFetch(path)).text()).toBe(text);
  expect(request).toHaveBeenCalledTimes(1);
});

test('damaged cache is discarded and re-fetched, and bad network data never enters cache', async () => {
  stored.set(url, new Response('damaged'));
  request.mockResolvedValueOnce(new Response(text));
  expect(await (await pilotFetch(path)).text()).toBe(text);
  expect(cache.delete).toHaveBeenCalledWith(url);
  stored.clear(); cache.put.mockClear();
  request.mockResolvedValueOnce(new Response('wrong bytes'));
  await expect(pilotFetch(path)).rejects.toMatchObject({ code: 'E_CHECKSUM' });
  expect(cache.put).not.toHaveBeenCalled();
  expect(stored.size).toBe(0);
});

test('vehicle queries, account resources, traversal and external URLs cannot use the resource cache', async () => {
  for (const path of ['vehicles/search', '../catalog', 'account', 'https://example.test/' + url,
    'application-input/vehicles-' + digest + '.json', '/internal/transit/' + url]) {
    await expect(pilotFetch(path)).rejects.toMatchObject({ code: 'E_ASSET_MISSING' });
  }
  expect(request).not.toHaveBeenCalled();
  expect(cache.put).not.toHaveBeenCalled();
});
