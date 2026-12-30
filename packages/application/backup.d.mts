import type { RecordFacts } from './records.mjs';
import type { StoragePort, StorageState } from './idb-storage.mjs';

export const BACKUP_VERSION: string;
export const REPLACEMENT_WARNING: string;
export const PLAINTEXT_WARNING: string;
export const MAX_LAYER: typeof import('./records.mjs').MAX_RECORDS_PER_LAYER;
export const MAX_BACKUP_BYTES: number;
export const MAX_RECORD_BYTES: number;
export const MAX_LEGACY_BACKUP_BYTES: number;

export type BackupSource = 'local' | 'server';

export interface BackupManifest {
  readonly formatVersion: 'backup-package.v1';
  readonly exportedOn: string;
  readonly source: BackupSource;
  readonly counts: { readonly basic: number; readonly advanced: number; readonly total: number };
  readonly checksum: string;
}

export interface BackupPackageV1 {
  readonly manifest: BackupManifest;
  readonly records: RecordFacts;
}

export interface ImportPreview {
  readonly warning: string;
  readonly existingRecords: number;
  readonly incomingRecords: number;
  readonly expectedRevision: number;
}

export function encodeBackup(facts: unknown, exportedOn?: string): Promise<string>;
export function parseBackupPackageV1(input: unknown): Promise<BackupPackageV1>;
export function convertLegacyBackup(input: unknown, exportedOn?: string): Promise<string>;
export function decodeBackup(input: unknown): Promise<RecordFacts>;
export function prepareImport(port: StoragePort, input: unknown): Promise<ImportPreview>;
export function finishImport(port: StoragePort, preview: unknown, confirmed: boolean, options?: { signal?: AbortSignal }): Promise<{ status: 'cancelled' | 'imported'; state: StorageState }>;
