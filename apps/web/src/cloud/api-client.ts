import type { BackupPackageV1 } from '../../../../packages/application/backup.mjs';
import type { CompletionResult, StatMeasure } from '../../../../packages/application/completion.mjs';
import { decodeRecord, type RecordLayer, type UserRecord } from '../../../../packages/application/records.mjs';
import { PENDING_REASONS } from '../../../../packages/application/topology-mapping.mjs';
import { array, day, freeze, object, requireValue, text } from '../../../../packages/application/validation.mjs';
import { decodeAccount, decodeSession, timestamp } from './auth-store';
import { resolveApiBaseUrl } from './config';

export type { CloudAccount, CloudSession } from './auth-store';
export type RecordBody = UserRecord & { readonly recordType: RecordLayer };
export type CloudRecord = RecordBody & { readonly revision: number; readonly updatedAt: string };
export interface ApiClientOptions {
  baseUrl: string;
  getToken: () => string | null;
  fetchImpl?: typeof fetch;
  onUnauthorized?: () => void;
}

export class ApiClientError extends Error {
  constructor(message: string, readonly code: string, readonly status: number,
    readonly path: string, readonly requestId: string, readonly retryAfter?: number,
    readonly conflict?: { revision?: number; updatedAt?: string }) {
    super(message);
    this.name = 'ApiClientError';
  }
}

function valid(condition: unknown): asserts condition {
  requireValue(condition, 'E_FORMAT', 'response', '云端响应格式有误');
}

function count(value: unknown) {
  valid(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
  return value;
}

function record(input: unknown, expectedId?: string): CloudRecord {
  const { recordType, revision, updatedAt, ...body } = object(input, 'record');
  valid(recordType === 'basic' || recordType === 'advanced');
  valid(count(revision) > 0 && (!expectedId || body.id === expectedId));
  return Object.freeze({ ...decodeRecord(body, 'record', recordType), recordType,
    revision: count(revision), updatedAt: timestamp(updatedAt) });
}

function measure(input: unknown): StatMeasure {
  const row = object(input, 'measure');
  const { statisticsBasis, noMileageLabel, mileageStatus } = row;
  valid(statisticsBasis === 'metres' || statisticsBasis === 'sections' || statisticsBasis === 'unavailable');
  valid(mileageStatus === 'available' || mileageStatus === 'incomplete' || mileageStatus === 'not-provided');
  valid(typeof noMileageLabel === 'boolean');
  return { statisticsBasis, noMileageLabel, mileageStatus, sectionCount: count(row.sectionCount),
    lengthMetres: row.lengthMetres === null ? null : count(row.lengthMetres) };
}

function summary(input: unknown) {
  const row = object(input, 'summary');
  return { denominator: measure(row.denominator), completed: measure(row.completed) };
}

type Row = Record<string, unknown>;
function statistics(data: Row, onDate: string) {
  const stats = object(data.statistics, 'statistics');
  const snapshotId = text(data.snapshotId, 'snapshotId');
  valid(data.onDate === onDate && stats.onDate === onDate && stats.snapshotId === snapshotId);
  const rows = (input: unknown) => array(input, 'statistics', 100000).map(item => object(item, 'item'));
  const sections = (input: unknown) => rows(input).map(row => ({
    sectionId: text(row.sectionId, 'sectionId'), firstCompletedOn: day(row.firstCompletedOn, 'firstCompletedOn'),
  }));
  const pending = rows(data.pending).map(({ recordId, layer, reason }) => {
    const known = PENDING_REASONS.find(item => item === reason);
    valid(known && (layer === 'basic' || layer === 'advanced'));
    return { recordId: text(recordId, 'recordId'), layer, reason: known } as const;
  });
  const derived: CompletionResult = {
    basic: sections(data.basic), advanced: sections(data.advanced), overall: sections(data.overall), pending,
    stations: rows(data.stations).map(row => ({ stationId: text(row.stationId, 'stationId'),
      firstCompletedOn: day(row.firstCompletedOn, 'firstCompletedOn') })),
    contributions: rows(data.contributions ?? []).map(row => ({
      recordId: text(row.recordId, 'recordId'),
      sectionIds: array(row.sectionIds, 'sectionIds').map(id => text(id, 'sectionId')),
    })),
    statistics: {
      snapshotId, onDate, sourceKind: text(stats.sourceKind, 'sourceKind'),
      normal: summary(stats.normal), retired: summary(stats.retired),
      temporarySectionCount: count(stats.temporarySectionCount),
      cities: rows(stats.cities).map(city => ({ cityId: text(city.cityId, 'cityId'),
        normal: summary(city.normal), retired: summary(city.retired),
        completedStationCount: count(city.completedStationCount) })),
    },
  };
  return freeze({ ...derived, inputRevision: count(data.inputRevision), snapshotId, onDate });
}

function batch(row: Row) {
  return Object.freeze({ batchId: text(row.batchId, 'batchId'), deletedCount: count(row.deletedCount),
    deletedAt: timestamp(row.deletedAt) });
}

function auth(row: Row) {
  return Object.freeze({ account: decodeAccount(row.account), session: decodeSession(row.session) });
}

function challenge(row: Row) {
  return Object.freeze({ challengeExpiresAt: timestamp(row.challengeExpiresAt) });
}

async function failure(response: Response, path: string) {
  const data = await response.json().catch(() => null);
  const error = data?.error;
  const retry = response.headers.get('Retry-After');
  const string = (value: unknown, fallback: string) => typeof value === 'string' ? value : fallback;
  const current = data?.conflict ?? data;
  return new ApiClientError(string(error?.message, '云端请求失败'), string(error?.code, 'E_HTTP'),
    response.status, string(error?.path, path), string(error?.requestId, ''),
    retry && /^\d+$/.test(retry) ? Number(retry) : undefined,
    response.status === 409 && current ? Object.freeze({
      revision: Number.isSafeInteger(current.revision) ? current.revision : undefined,
      updatedAt: string(current.updatedAt, '') || undefined,
    }) : undefined);
}

function segment(id: string) {
  requireValue(id && id !== '.' && id !== '..', 'E_FORMAT', 'id', '无效的资源编号');
  return encodeURIComponent(id);
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE' | 'PUT';
  anonymous?: boolean;
  body?: unknown;
  match?: string;
}

export function createApiClient({ baseUrl, getToken, fetchImpl = globalThis.fetch, onUnauthorized }: ApiClientOptions) {
  const base = resolveApiBaseUrl(baseUrl);
  if (!base) throw new Error('云端 API 地址无效');

  async function request(path: string, options: RequestOptions = {}) {
    const token = options.anonymous ? null : getToken();
    const headers = new Headers({ Accept: 'application/json' });
    if (token) headers.set('Authorization', 'Bearer ' + token);
    if (options.match) headers.set('If-Match', options.match);
    if (options.body !== undefined) headers.set('Content-Type', 'application/json');
    const response = await fetchImpl(base + '/api/v1/' + path, {
      method: options.method ?? 'GET', headers, body: JSON.stringify(options.body),
      cache: 'no-store', redirect: 'error', credentials: 'omit',
    });
    if (!response.ok) {
      if (response.status === 401 && token && token === getToken()) onUnauthorized?.();
      throw await failure(response, path);
    }
    return response;
  }

  async function json(path: string, options?: RequestOptions) {
    return object(await (await request(path, options)).json(), 'response');
  }
  const post = (path: string, body?: unknown, anonymous = false) => json(path, { method: 'POST', body, anonymous });

  return {
    async registerWithCode(body: { email: string; registrationCode: string }) {
      return auth(await post('registration-requests', body, true));
    },
    async requestLoginChallenge(body: { email: string }) {
      return challenge(await post('login-challenges', body, true));
    },
    async loginWithCode(body: { email: string; code: string }) {
      return auth(await post('sessions', body, true));
    },
    async refreshSession() {
      return Object.freeze({ expiresAt: timestamp((await post('sessions/refresh')).expiresAt) });
    },
    async logoutCurrent() { await request('sessions/current', { method: 'DELETE' }); },
    async getMe() {
      const row = await json('accounts/me');
      return Object.freeze({ ...decodeAccount(row), sessionExpiresAt: timestamp(row.sessionExpiresAt) });
    },
    async requestEmailChange(body: { newEmail: string }) {
      return challenge(await post('email-changes', body));
    },
    async verifyEmailChange(body: { oldCode: string; newCode: string }) {
      await request('email-changes/verifications', { method: 'POST', body });
    },
    async listAllRecords() {
      const items: CloudRecord[] = [];
      const seen = new Set<string>();
      const token = getToken();
      let path = 'records?limit=2000';
      while (true) {
        const page = await json(path);
        requireValue(token === getToken(), 'E_ABORT', 'session', '会话已变化');
        for (const item of array(page.items, 'items', 2000)) items.push(record(item));
        if (page.nextCursor == null) return Object.freeze(items);
        const cursor = text(page.nextCursor, 'nextCursor', 4096);
        valid(!seen.has(cursor));
        seen.add(cursor);
        path = 'records?limit=2000&cursor=' + encodeURIComponent(cursor);
      }
    },
    async getRecord(id: string) { return record(await json('records/' + segment(id)), id); },
    async putRecord(id: string, body: RecordBody, ifMatch?: number) {
      const row = await json('records/' + segment(id), { method: 'PUT', body,
        match: ifMatch === undefined ? undefined : '"' + ifMatch + '"' });
      const saved = record(row, id);
      valid(saved.recordType === body.recordType);
      return saved;
    },
    async deleteRecord(id: string) { await request('records/' + segment(id), { method: 'DELETE' }); },
    async getStatistics(onDate: string) {
      return statistics(await json('statistics?onDate=' + encodeURIComponent(onDate)), onDate);
    },
    async exportBackup() {
      const response = await request('records/export');
      const filename = response.headers.get('Content-Disposition')?.match(/filename="?([\w.-]+\.json)"?/i)?.[1];
      return Object.freeze({ text: await response.text(), filename: filename ?? 'railrecochina-backup.v1.json' });
    },
    async requestImportChallenge() { return challenge(await post('records/import-challenges')); },
    async importBackup({ confirmationCode, backup }: { confirmationCode: string; backup: BackupPackageV1 }) {
      const row = await json('records/import', { method: 'POST', match: '*', body: {
        confirmReplace: true, confirmationCode, manifest: backup.manifest, records: backup.records,
      } });
      return Object.freeze({ importedCount: count(row.importedCount), pendingCount: count(row.pendingCount),
        batchId: text(row.batchId, 'batchId') });
    },
    async requestDeleteAll() {
      const row = await post('deletions');
      return Object.freeze({ requestId: text(row.requestId, 'requestId'), confirmText: text(row.confirmText, 'confirmText'),
        expiresAt: timestamp(row.expiresAt), recordCount: count(row.recordCount) });
    },
    async confirmDeleteAll(requestId: string, body: { confirmText: string; code: string }) {
      return batch(await post('deletions/' + segment(requestId) + '/confirm', body));
    },
    async getDeletionBatch(batchId: string) { return batch(await json('deletions/' + segment(batchId))); },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
