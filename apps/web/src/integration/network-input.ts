import { networkAssets, toOverview } from '../input';
import { createNetworkLoader, type LoadedNetwork, type NetworkSource } from '../network-loader';
import { isTransitPilot, loadPilotCatalog } from '../transit-pilot';
import { createPilotNetwork } from './pilot-network';
import { reviewedMapping } from '../../.generated/reviewed-mapping';
import type { ReviewedMapping } from './completion';

let reviewedTable: Readonly<Record<string, ReviewedMapping>> = reviewedMapping;
export const reviewedFor = (snapshotId: string): ReviewedMapping | undefined =>
  Object.hasOwn(reviewedTable, snapshotId) ? reviewedTable[snapshotId] : undefined;

export function networkOverview(loader: NetworkSource, data: LoadedNetwork, network = data.network) {
  return toOverview(network, loader.sectionGeometryUrl?.(network.snapshotId)
    ?? data.sectionGeometries?.get(network.snapshotId)?.url);
}

export async function loadNetworkInput(existing: NetworkSource | undefined, signal: AbortSignal) {
  // A manual recheck refreshes the release catalogue, including the vehicle version.
  if (isTransitPilot) existing?.dispose();
  const catalog = isTransitPilot ? await loadPilotCatalog(signal) : undefined;
  const loader = catalog
    ? createPilotNetwork(catalog.assets, catalog.windows)
    : existing ?? createNetworkLoader({ assets: networkAssets(), baseUrl: import.meta.env.BASE_URL });
  const next = await loader.load(signal);
  if (next.kind === 'error') throw next.error;
  if (next.kind !== 'ready') throw new Error('E_ABORT');
  const data = next.data;
  const overview = networkOverview(loader, data);
  if (catalog) {
    // Publish only with a verified network, so a cancelled refresh cannot replace its mapping.
    signal.throwIfAborted();
    reviewedTable = catalog.reviewedMapping ?? reviewedMapping;
  }
  return { loader, data, overview, network: data.network };
}
