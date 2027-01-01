import { shallowRef } from 'vue';
import { createSnapshotIndex, type SnapshotDescriptor } from '../../../packages/application/history-snapshots.mjs';
import { normalizeThroughPair, type ThroughServicePair } from '../../../packages/application/topology-mapping.mjs';
import { array, day, fields, freeze, object, parseJson, requireValue, sha256, text, unique }
  from '../../../packages/application/validation.mjs';
import type { ReviewedMapping } from './integration/completion';
import { requireAssets, resolveAssetManifest } from './integration/manifest';

export const isTransitPilot = import.meta.env.VITE_TRANSIT_PILOT === '1';
const root = '/internal/transit/';
const cacheName = 'noritsubushi-transit-pilot-v1';
const names = /^application-input\/(?:envelope|reduced|(?:reduced-)?(?:coordinates|section-geometry))-([0-9a-f]{64})\.json$/;
const vehicleVersions = shallowRef<Readonly<Record<string, string>>>({});
export const getVehicleVersion = (cityId?: string | null): string | null =>
  cityId && Object.hasOwn(vehicleVersions.value, cityId) ? vehicleVersions.value[cityId]! : null;

export function assetHref(url: string): string {
  return (isTransitPilot ? root : import.meta.env.BASE_URL) + url.replace(/^\/+/, '');
}

function failure(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

function readMapping(value: unknown) {
  const hex64 = /^[a-f0-9]{64}$/;
  const table: Record<string, ReviewedMapping> = Object.create(null);
  for (const [key, entry] of Object.entries(object(value, 'reviewedMapping'))) {
    const row = fields(entry, ['snapshots', 'stationSplits', 'throughServicePairs'],
      ['source', 'sha256', 'throughReview'], 'reviewedMapping');
    if (row.source !== undefined) text(row.source, 'reviewedMapping.source');
    if (row.sha256 !== undefined) {
      requireValue(typeof row.sha256 === 'string' && hex64.test(row.sha256),
        'E_FORMAT', 'reviewedMapping.sha256', 'Expected a lowercase SHA-256 digest');
    }
    if (row.throughReview !== undefined) {
      const review = fields(row.throughReview, ['source', 'sha256'], [], 'reviewedMapping.throughReview');
      text(review.source, 'reviewedMapping.throughReview.source');
      requireValue(typeof review.sha256 === 'string' && hex64.test(review.sha256),
        'E_FORMAT', 'reviewedMapping.throughReview.sha256', 'Expected a lowercase SHA-256 digest');
    }
    const snapshots = array(row.snapshots, 'snapshots', 1000).map(id => text(id, 'snapshotId'));
    const stationSplits = array(row.stationSplits, 'stationSplits', 1000).map(raw => {
      const split = fields(raw, ['retiredStationId', 'targetStationIds'], [], 'stationSplit');
      const targetStationIds = array(split.targetStationIds, 'targetStationIds', 20).map(id => text(id, 'stationId'));
      requireValue(targetStationIds.length, 'E_SCHEMA', 'targetStationIds', '拆分目标不能为空。');
      return { retiredStationId: text(split.retiredStationId, 'retiredStationId'), targetStationIds };
    });
    unique(stationSplits, split => split.retiredStationId, 'stationSplits');
    const throughServicePairs = array(row.throughServicePairs, 'throughServicePairs', 1000).map(raw => {
      const pair = normalizeThroughPair(raw as ThroughServicePair);
      return Array.isArray(raw) ? pair.services : pair;
    });
    table[text(key, 'snapshotId')] = { snapshots, stationSplits, throughServicePairs };
  }
  return freeze(table);
}

function readWindows(value: unknown, assets: readonly { snapshotId: string }[]) {
  if (value === undefined) {
    const legacy = import.meta.env.VITE_TRANSIT_WINDOWS;
    if (!legacy) throw failure('E_SCHEMA', '基础数据目录缺少 windows，且未配置 VITE_TRANSIT_WINDOWS。');
    value = parseJson(legacy, 'VITE_TRANSIT_WINDOWS');
  }
  const rows = array(value, 'windows', 1000);
  if (rows.length !== assets.length) throw failure('E_SNAPSHOT', '快照窗口与资产数量不一致。');
  const windows = rows.map((entry, i): SnapshotDescriptor => {
    const row = fields(entry, ['snapshotId', 'snapshotAsOf', 'knowledgeThrough', 'coverageFrom', 'coverageTo'], [], 'windows');
    const snapshotId = text(row.snapshotId, 'snapshotId');
    if (snapshotId !== assets[i].snapshotId) throw failure('E_SNAPSHOT', '快照窗口与资产身份不一致。');
    return { snapshotId, snapshotAsOf: day(row.snapshotAsOf, 'snapshotAsOf'),
      knowledgeThrough: day(row.knowledgeThrough, 'knowledgeThrough'),
      coverageFrom: day(row.coverageFrom, 'coverageFrom'), coverageTo: day(row.coverageTo, 'coverageTo') };
  });
  // The index validates dates and unique IDs but sorts by coverage. Keep the catalogue's asset order.
  createSnapshotIndex(windows);
  return freeze(windows);
}

export async function loadPilotCatalog(signal: AbortSignal) {
  const timeout = AbortSignal.timeout(2_500);
  let payload: unknown;
  try {
    const response = await fetch(root + 'catalog', { signal: AbortSignal.any([signal, timeout]),
      credentials: 'omit', cache: 'no-store', redirect: 'error' });
    if (!response.ok) throw failure('E_NETWORK', '基础数据目录暂时不可用，请重试。');
    payload = await response.json();
  } catch (error) {
    signal.throwIfAborted();
    if (timeout.aborted) throw failure('E_TIMEOUT', '读取基础数据目录超时。');
    if (error instanceof TypeError) throw failure('E_NETWORK', '基础数据目录暂时不可用，请重试。');
    throw error;
  }
  signal.throwIfAborted();
  const catalog = object(payload, 'catalog');
  const versions = object(catalog.vehicleVersions, 'vehicleVersions');
  if (catalog.schemaVersion !== 'transit-pilot.v1' || !Object.keys(versions).length ||
      Object.entries(versions).some(([cityId, version]) => !cityId.trim() || typeof version !== 'string' ||
        !/^[a-f0-9]{64}$/.test(version))) throw failure('E_SCHEMA', '基础数据目录格式错误。');
  const rows = array(catalog.assets, 'assets', 1000);
  const assets = requireAssets(resolveAssetManifest(rows)).map((entry, i) => {
    const url = entry.url.startsWith(root) ? entry.url.slice(root.length) : entry.url;
    if (names.exec(url)?.[1] !== entry.sha256) throw failure('E_CHECKSUM', '基础数据路径或摘要不匹配。');
    return Object.freeze({ ...entry, url, snapshotId: text(object(rows[i], 'asset').snapshotId, 'snapshotId') });
  });
  const windows = readWindows(catalog.windows, assets);
  const reviewedMapping = catalog.reviewedMapping === undefined ? undefined : readMapping(catalog.reviewedMapping);
  vehicleVersions.value = Object.freeze({ ...versions }) as Readonly<Record<string, string>>;
  return Object.freeze({ assets: Object.freeze(assets), windows, reviewedMapping });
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
