import type { TransitNetwork } from './reader.mjs';
import type { PublishedCoordinateTable } from './development-input.mjs';

export interface ReducedInput {
  readonly kind: 'reduced-input';
  readonly manifest: Readonly<Record<string, unknown>>;
  readonly dataUse: Readonly<Record<string, unknown>>;
  readonly network: TransitNetwork;
}

export declare function decodeReducedEnvelope(
  input: string,
  expectedSha256: string,
  coordinates?: PublishedCoordinateTable,
): Promise<ReducedInput>;
