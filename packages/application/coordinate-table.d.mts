import type { TransitNetwork } from './reader.mjs';

export const ATTRIBUTION: string;
export const ODBL_LICENSE_URL: string;
export const OSM_COPYRIGHT_URL: string;
export const COORDINATE_TABLE_SCHEMA: string;
export const COORDINATE_NOTICE: string;

export interface CoordinateRow {
  readonly station_id: string;
  readonly latitude: number;
  readonly longitude: number;
}

export interface CoordinateTableInput {
  readonly snapshotId: string;
  readonly coordinateSystem: string;
  readonly provider: string;
  readonly attribution: string;
  readonly license: Readonly<{ name: string; url: string; copyright_url?: string }>;
  readonly stations: readonly CoordinateRow[];
}

export interface DecodedCoordinateTable {
  readonly snapshotId: string;
  readonly attribution: string;
  readonly licenseUrl: string;
  readonly notice: string;
  readonly stations: readonly Readonly<{ stationId: string; latitude: number; longitude: number }>[];
}

export interface CoordinateReference {
  readonly url: string;
  readonly sha256: string;
}

export declare function coordinateRowsOf(reader: unknown): readonly CoordinateRow[];
export declare function buildCoordinateTable(input: CoordinateTableInput): unknown;
export declare function decodeCoordinateTable(input: string, expectedSha256: string): Promise<DecodedCoordinateTable>;
export declare function attachCoordinates(
  network: TransitNetwork,
  table: DecodedCoordinateTable,
  reference?: Readonly<{ url?: string | null; sha256?: string | null }>,
): TransitNetwork;
export declare function derivedFile(
  derived: unknown,
  filename: string,
  fallback: unknown,
): unknown;
export declare function coordinateReferenceOf(envelopeText: string): CoordinateReference | null;
