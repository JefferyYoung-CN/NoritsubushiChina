import type { TransitNetwork } from './reader.mjs';

export { ATTRIBUTION, ODBL_LICENSE_URL, OSM_COPYRIGHT_URL } from './coordinate-table.mjs';
export const SECTION_GEOMETRY_SCHEMA: string;
export const SECTION_GEOMETRY_NOTICE: string;
export type SectionCoordinates = readonly (readonly [number, number])[];

export interface SectionGeometryRow {
  readonly section_id: string;
  readonly coordinates: SectionCoordinates;
}

export interface SectionGeometryTableInput {
  readonly snapshotId: string;
  readonly coordinateSystem: string;
  readonly provider: string;
  readonly attribution: string;
  readonly license: Readonly<{ name: string; url: string; copyright_url?: string }>;
  readonly sections: readonly SectionGeometryRow[];
}

export interface DecodedSectionGeometryTable {
  readonly snapshotId: string;
  readonly attribution: string;
  readonly licenseUrl: string;
  readonly notice: string;
  readonly sections: readonly Readonly<{ sectionId: string; coordinates: SectionCoordinates }>[];
}

export interface SectionGeometryReference {
  readonly url: string;
  readonly sha256: string;
}

export declare function buildSectionGeometryTable(input: SectionGeometryTableInput): unknown;
export declare function decodeSectionGeometryTable(input: string, expectedSha256: string): Promise<DecodedSectionGeometryTable>;
export declare function sectionGeometryReferenceOf(envelopeText: string): SectionGeometryReference | null;
export declare function verifySectionGeometryBinding(
  network: TransitNetwork,
  table: DecodedSectionGeometryTable,
): Readonly<Record<string, SectionCoordinates>>;
