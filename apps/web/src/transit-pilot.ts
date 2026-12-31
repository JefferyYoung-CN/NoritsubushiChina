import { inputAssets, vehicleAsset } from '../.generated/input-asset';
import { requireAssets, resolveAssetManifest } from './integration/manifest';
import type { NetworkAsset } from './network-loader';
import { sha256 } from '../../../packages/application/validation.mjs';

export const isTransitPilot = import.meta.env.VITE_TRANSIT_PILOT === '1';
const root = '/internal/transit/';
const cacheName = 'noritsubushi-transit-pilot-v1';
const names = /^application-input\/(?:envelope|reduced|(?:reduced-)?(?:coordinates|section-geometry))-([0-9a-f]{64})\.json$/;
let vehicleVersion: string | null = null;
export const getVehicleVersion = () => vehicleVersion;

export function assetHref(url: string): string {
  return (isTransitPilot ? root : import.meta.env.BASE_URL) + url.replace(/^\/+/, '');
}

function failure(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

// A released topology and its reviewed cross-version mapping must travel together.
// The build pins only digests and IDs. Vehicle releases may advance independently.
export async function loadPilotAssets(signal: AbortSignal): Promise<readonly NetworkAsset[]> {
  const expected = requireAssets(resolveAssetManifest(inputAssets));
  // The workspace has a 15 s deadline including validation of both snapshots.
  const timeout = AbortSignal.timeout(2_500);
  const pinned = () => {
    vehicleVersion = (vehicleAsset as { sha256: string } | null)?.sha256 ?? null;
    return expected;
  };
  let catalog;
  try {
    const response = await fetch(root + 'catalog', { signal: AbortSignal.any([signal, timeout]),
      credentials: 'omit', cache: 'no-store', redirect: 'error' });
    signal.throwIfAborted();
    if (response.status >= 500) return pinned();
    if (!response.ok) throw failure('E_NETWORK', '基础数据目录暂时不可用，请重试。');
    catalog = await response.json();
  } catch (error) {
    signal.throwIfAborted();
    // An unreachable catalogue can still use the exact signed-off local release.
    // Missing files will report a normal load failure; never mix versions.
    if (!(error instanceof TypeError) && !timeout.aborted) throw error;
    return pinned();
  }
  signal.throwIfAborted();
  if (catalog?.schemaVersion !== 'transit-pilot.v1' || typeof catalog.vehicleVersion !== 'string' ||
      !/^[a-f0-9]{64}$/.test(catalog.vehicleVersion)) throw failure('E_SCHEMA', '基础数据目录格式错误。');
  const entries = requireAssets(resolveAssetManifest(catalog.assets));
  if (entries.length !== expected.length || entries.some((item, i) => item.url !== expected[i].url ||
      item.sha256 !== expected[i].sha256 || item.sourceKind !== expected[i].sourceKind)) {
    throw failure('E_SNAPSHOT', '线网与本版映射不匹配，请刷新后重试。');
  }
  vehicleVersion = catalog.vehicleVersion;
  return entries;
}

// Only immutable public network documents enter Cache Storage. Neither requests
// for a specific vehicle nor account data are eligible for this cache.
export const pilotFetch: typeof fetch = async (input, init) => {
  const path = typeof input === 'string' ? input.replace(/^\//, '') : '';
  const digest = names.exec(path)?.[1];
  if (!digest) throw failure('E_ASSET_MISSING', '未知的基础数据资源。');
  const url = root + path;
  const signal = init?.signal;
  signal?.throwIfAborted();
  let cache: Cache | undefined;
  try {
    cache = await globalThis.caches?.open(cacheName);
    const hit = await cache?.match(url);
    if (hit?.ok && await sha256(await hit.clone().text()) === digest) {
      signal?.throwIfAborted();
      return hit;
    }
    if (hit) await cache?.delete(url);
  } catch {
    // Storage may be unavailable in private browsing. Fetch and verify normally.
    signal?.throwIfAborted();
    cache = undefined;
  }
  const response = await fetch(url, { signal, credentials: 'omit', redirect: 'error', cache: 'no-store' });
  if (!response.ok) return response;
  if (await sha256(await response.clone().text()) !== digest) {
    throw failure('E_CHECKSUM', '基础数据摘要不匹配，已拒绝缓存。');
  }
  signal?.throwIfAborted();
  try { await cache?.put(url, response.clone()); } catch { /* Quota exhaustion does not invalidate verified data. */ }
  return response;
};
