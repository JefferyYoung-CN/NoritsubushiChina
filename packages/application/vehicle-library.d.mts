import type { VehicleDetails, VehicleRef } from './records.mjs';

export interface VehicleChoice extends VehicleDetails {
  readonly manufacturer: string;
  readonly ref: VehicleRef;
}

export interface VehicleLibrary {
  readonly city: string;
  readonly asOf: string;
  readonly source: string;
  suggest(occurredOn: string, field: keyof VehicleDetails, query: string, selected?: VehicleRef): readonly VehicleChoice[];
  resolve(occurredOn: string, ref: VehicleRef): VehicleChoice | null;
}

export function decodeVehicleLibrary(raw: string, expectedSha256: string): Promise<VehicleLibrary>;
