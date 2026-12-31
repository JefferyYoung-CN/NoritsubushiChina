import { networkAssets, toOverview } from '../input';
import { createNetworkLoader, type LoadedNetwork, type NetworkSource } from '../network-loader';
import { isTransitPilot, loadPilotAssets } from '../transit-pilot';
import { createPilotNetwork } from './pilot-network';
import { reviewedMapping } from '../../.generated/reviewed-mapping';
import type { ReviewedMapping } from './completion';

const reviewedTable: Readonly<Record<string, ReviewedMapping>> = reviewedMapping;
export const reviewedFor = (snapshotId: string): ReviewedMapping | undefined => reviewedTable[snapshotId];

export function networkOverview(loader: NetworkSource, data: LoadedNetwork, network = data.network) {
  return toOverview(network, loader.sectionGeometryUrl?.(network.snapshotId)
    ?? data.sectionGeometries?.get(network.snapshotId)?.url);
}

export async function loadNetworkInput(existing: NetworkSource | undefined, signal: AbortSignal) {
  // A manual recheck refreshes the release catalogue, including the vehicle version.
  if (isTransitPilot) existing?.dispose();
  const loader = isTransitPilot
    ? createPilotNetwork(await loadPilotAssets(signal), JSON.parse(import.meta.env.VITE_TRANSIT_WINDOWS ?? 'null'))
    : existing ?? createNetworkLoader({ assets: networkAssets(), baseUrl: import.meta.env.BASE_URL });
  const next = await loader.load(signal);
  if (next.kind === 'error') throw next.error;
  if (next.kind !== 'ready') throw new Error('E_ABORT');
  const data = next.data;
  return { loader, data, overview: networkOverview(loader, data), network: data.network };
}
