import { createHash, webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const pinned = vi.hoisted(() => ({ assets: [{ url: 'application-input/envelope-' + 'a'.repeat(64) + '.json',
  sha256: 'a'.repeat(64), sourceKind: 'real-internal-test' }], vehicle: 'b'.repeat(64) }));
vi.mock('../../.generated/input-asset', () => ({ inputAssets: pinned.assets, vehicleAsset: { sha256: pinned.vehicle } }));
import { getVehicleVersion, loadPilotAssets, pilotFetch } from '../../src/transit-pilot';

const request = vi.fn();
const stored = new Map<string, Response>();
const cache = { match: vi.fn(async (url: string) => stored.get(url)?.clone()),
  delete: vi.fn(async (url: string) => stored.delete(url)),
  put: vi.fn(async (url: string, response: Response) => { stored.set(url, response.clone()); }) };
const json = (body: unknown) => new Response(JSON.stringify(body));
const catalog = () => ({ schemaVersion: 'transit-pilot.v1', assets: pinned.assets, vehicleVersion: 'c'.repeat(64) });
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
afterEach(() => vi.unstubAllGlobals());

test('catalogue timeout uses the build-pinned release without waiting for the workspace deadline', async () => {
  const timedOut = new AbortController(); timedOut.abort(new DOMException('Timed out', 'TimeoutError'));
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timedOut.signal);
  request.mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'));
  try {
    expect(await loadPilotAssets(new AbortController().signal)).toEqual(pinned.assets);
    expect(getVehicleVersion()).toBe(pinned.vehicle);
    expect(timeout).toHaveBeenCalledWith(2500);
  } finally { timeout.mockRestore(); }
});

test('directory accepts the pinned topology and independently versioned vehicles', async () => {
  request.mockResolvedValue(json(catalog()));
  expect(await loadPilotAssets(new AbortController().signal)).toEqual(pinned.assets);
  expect(getVehicleVersion()).toBe('c'.repeat(64));
  expect(request.mock.calls[0]![1]).toMatchObject({ credentials: 'omit', cache: 'no-store', redirect: 'error' });
});

test('directory rejects malformed metadata and changed topology instead of mixing releases', async () => {
  request.mockResolvedValueOnce(json({ ...catalog(), vehicleVersion: 'invalid' }))
    .mockResolvedValueOnce(json({ ...catalog(), assets: [{ ...pinned.assets[0], sha256: 'd'.repeat(64) }] }));
  await expect(loadPilotAssets(new AbortController().signal)).rejects.toMatchObject({ code: 'E_SCHEMA' });
  await expect(loadPilotAssets(new AbortController().signal)).rejects.toMatchObject({ code: 'E_SNAPSHOT' });
});

test('unreachable directory keeps the build-pinned release and allows its verified cached files', async () => {
  request.mockRejectedValueOnce(new TypeError('offline'));
  expect(await loadPilotAssets(new AbortController().signal)).toEqual(pinned.assets);
  expect(getVehicleVersion()).toBe(pinned.vehicle);
  stored.set(url, new Response(text));
  expect(await (await pilotFetch('/' + path)).text()).toBe(text);
  expect(request).toHaveBeenCalledTimes(1);
});

test('server failure uses the pinned release, while user cancellation remains a cancellation', async () => {
  request.mockResolvedValueOnce(new Response('', { status: 503 }));
  expect(await loadPilotAssets(new AbortController().signal)).toEqual(pinned.assets);
  const controller = new AbortController(); controller.abort();
  request.mockRejectedValueOnce(new TypeError('offline'));
  await expect(loadPilotAssets(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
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
