import { expect, it, vi } from 'vitest';
import { encodeBackup } from '../../../../packages/application/backup.mjs';
import { createApiClient } from '../../src/cloud/api-client';
import { createCloudWorkspace } from '../../src/cloud/cloud-workspace';
import { resolveApiBaseUrl } from '../../src/cloud/config';
import { fact, fixtureNetwork, ON_DATE } from '../integration/fixtures';

const baseUrl = 'https://api.railcover.org';
const time = '2030-01-01T00:00:00Z';
const code = '123456';

function mockApi() {
  const fetchImpl = vi.fn<typeof fetch>();
  const onUnauthorized = vi.fn();
  const client = createApiClient({ baseUrl, fetchImpl, getToken: () => 'test', onUnauthorized });
  function reply(data: unknown, status = 200) {
    fetchImpl.mockResolvedValueOnce(Response.json(data, { status }));
  }
  function save(revision: number) {
    fetchImpl.mockImplementationOnce(async (_, init) => Response.json({
      ...JSON.parse(String(init?.body)), revision, updatedAt: time,
    }));
  }
  function last(method: string, path: string) {
    const [url, init] = fetchImpl.mock.lastCall!;
    expect(url).toBe(baseUrl + '/api/v1/' + path);
    expect(init?.method).toBe(method);
    const headers = new Headers(init?.headers);
    return { auth: headers.get('Authorization'), match: headers.get('If-Match'),
      body: init?.body ? JSON.parse(String(init.body)) : null };
  }
  return { client, fetchImpl, onUnauthorized, reply, save, last };
}

it('allows HTTPS and loopback HTTP only', () => {
  expect(resolveApiBaseUrl(baseUrl)).toBe(baseUrl);
  expect(resolveApiBaseUrl('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
  expect(resolveApiBaseUrl('http://example.com')).toBeNull();
});

it('registers and logs in anonymously, parses rate limits and handles authenticated 401', async () => {
  const { client, fetchImpl, reply, last, onUnauthorized } = mockApi();
  const email = 'demo@example.com';
  const auth = { account: { accountId: 'demo', email, createdAt: time },
    session: { token: 'test', expiresAt: time } };
  reply(auth);
  expect(await client.registerWithCode({ email, registrationCode: code })).toEqual(auth);
  expect(last('POST', 'registration-requests')).toMatchObject({ auth: null, body: { email, registrationCode: code } });
  reply(auth);
  expect(await client.loginWithCode({ email, code })).toEqual(auth);
  expect(last('POST', 'sessions')).toMatchObject({ auth: null, body: { email, code } });
  fetchImpl.mockResolvedValueOnce(Response.json({ error: { code: 'E_RATE_LIMIT' } },
    { status: 429, headers: { 'Retry-After': '42' } }));
  await expect(client.getMe()).rejects.toMatchObject({ status: 429, code: 'E_RATE_LIMIT', retryAfter: 42 });
  expect(onUnauthorized).not.toHaveBeenCalled();
  reply({ error: { code: 'E_UNAUTHENTICATED' } }, 401);
  await expect(client.getMe()).rejects.toMatchObject({ status: 401, code: 'E_UNAUTHENTICATED' });
  expect(last('GET', 'accounts/me').auth).toBe('Bearer test');
  expect(onUnauthorized).toHaveBeenCalledTimes(1);
});

it('loads all pages, preserves edits on conflict, exports, replaces and clears records', async () => {
  const { client, fetchImpl, reply, save, last } = mockApi();
  const ws = createCloudWorkspace({ client });
  const basic = { id: 'first', occurredOn: '2025-01-01', networkSnapshotId: 'demo',
    fromStationId: 'a', toStationId: 'b', serviceLineIds: ['line'], sectionIds: ['section'],
    note: '', vehicle: '' };
  const advanced = { ...basic, id: 'second' };
  const version = { revision: 2, updatedAt: time };
  const page = { items: [{ ...basic, ...version, recordType: 'basic' }], nextCursor: 'x/y' };
  reply(page);
  reply({ items: [{ ...advanced, ...version, recordType: 'advanced' }], nextCursor: null });
  const opened = await ws.open();
  expect(opened.snapshot?.facts).toEqual({ basic: [basic], advanced: [advanced] });
  expect(fetchImpl.mock.calls[0]?.[0]).toBe(baseUrl + '/api/v1/records?limit=2000');
  last('GET', 'records?limit=2000&cursor=x%2Fy');

  const rideDetails = { boardingTime: '09:00', boardingPlatform: '1', alightingDate: basic.occurredOn,
    alightingTime: '09:30', alightingPlatform: '2', trainNumber: 'demo', serviceClass: 'local',
    trainName: 'sample', destination: 'b', operator: 'demo', operationNumber: '3', seatClass: 'standard',
    carNumber: '4', seatNumber: '5', fare: { amount: '6.50', currency: 'CNY' } } as const;
  save(7);
  const written = await ws.writeAdvanced({ ...advanced, id: 'third', rideDetails });
  expect(written.phase).toBe('ready');
  const id = written.snapshot!.facts.advanced[1]!.id;
  const path = 'records/' + id;
  expect(last('PUT', path)).toMatchObject({ match: null, body: { id, recordType: 'advanced', rideDetails } });
  const vehicleRef = { matchStatus: 'matched', modelId: 'legacy-model', trainId: null, carId: 'legacy-car' } as const;
  save(8);
  const edited = await ws.editMetadata('advanced', id, { note: 'saved', vehicleRef });
  expect(edited.snapshot?.facts.advanced[1]?.vehicleRef).toEqual(vehicleRef);
  expect(last('PUT', path)).toMatchObject({ match: '"7"', body: { note: 'saved', rideDetails } });
  expect(edited.snapshot?.facts.advanced[1]).toMatchObject({ note: 'saved', rideDetails });
  reply({ error: { code: 'E_CONFLICT' }, conflict: { revision: 9, updatedAt: time } }, 409);
  const conflict = await ws.editMetadata('advanced', id, { note: 'rejected' });
  expect(last('PUT', path).match).toBe('"8"');
  expect(conflict).toMatchObject({ phase: 'error', errorCode: 'E_CONFLICT' });
  expect(conflict.snapshot).toBe(edited.snapshot);
  const dismissed = { matchStatus: 'dismissed', modelId: null, trainId: null, carId: null } as const;
  save(9);
  const detached = await ws.editMetadata('advanced', id, { vehicleRef: dismissed });
  expect(last('PUT', path)).toMatchObject({ match: '"8"', body: { vehicleRef: dismissed, rideDetails } });
  expect(detached.snapshot?.facts.advanced[1]?.vehicleRef).toEqual(dismissed);
  const calls = fetchImpl.mock.calls.length;
  expect((await ws.editMetadata('basic', basic.id, { vehicleRef })).phase).toBe('error');
  expect(fetchImpl).toHaveBeenCalledTimes(calls);
  reply({});
  const removed = await ws.removeRecord('advanced', id);
  last('DELETE', path);
  expect(removed.snapshot?.facts).toEqual(opened.snapshot?.facts);

  const text = await encodeBackup(removed.snapshot!.facts);
  fetchImpl.mockResolvedValueOnce(new Response(text));
  const exported = await ws.exportBackup(basic.occurredOn);
  last('GET', 'records/export');
  expect(exported.text).toBe(text);
  const preview = await ws.previewImport(exported.text);
  expect(preview.warning).toBe('导入将覆盖云端全部现有记录，无法撤销。');
  reply({ challengeExpiresAt: time });
  expect(await ws.requestImportChallenge()).toEqual({ challengeExpiresAt: time });
  last('POST', 'records/import-challenges');
  reply({ importedCount: 2, pendingCount: 0, batchId: 'import' });
  reply({ items: [...page.items, { ...advanced, ...version, recordType: 'advanced' }], nextCursor: null });
  expect((await ws.finishCloudImport(preview, code)).phase).toBe('ready');
  const { manifest, records } = JSON.parse(text);
  expect(fetchImpl).toHaveBeenNthCalledWith(fetchImpl.mock.calls.length - 1, baseUrl + '/api/v1/records/import',
    expect.objectContaining({ method: 'POST' }));
  const request = fetchImpl.mock.calls.at(-2)![1]!;
  expect(new Headers(request.headers).get('If-Match')).toBe('*');
  expect(JSON.parse(String(request.body))).toEqual({ confirmReplace: true, confirmationCode: code, manifest, records });
  last('GET', 'records?limit=2000');

  reply({ requestId: 'delete', confirmText: 'DELETE', expiresAt: time, recordCount: 2 });
  const challenge = await ws.requestDeleteAll();
  last('POST', 'deletions');
  reply({ batchId: 'done', deletedCount: 2, deletedAt: time });
  expect((await ws.confirmDeleteAll(challenge.requestId, challenge.confirmText, code)).deletedCount).toBe(2);
  expect(last('POST', 'deletions/delete/confirm').body).toEqual({ confirmText: 'DELETE', code });
  expect(ws.getState()).toMatchObject({ phase: 'idle', snapshot: null });
  expect(ws.isOpen()).toBe(false);
});

it('accepts 2000 records per page and rejects oversized pages before decoding records', async () => {
  const { client, reply } = mockApi();
  const items = Array.from({ length: 2000 }, (_, i) => ({
    ...fact({ id: String(i) }), recordType: 'basic', revision: 1, updatedAt: time,
  }));
  reply({ items, nextCursor: null });
  await expect(client.listAllRecords()).resolves.toHaveLength(2000);
  reply({ items: [...items, null], nextCursor: null });
  await expect(client.listAllRecords()).rejects.toMatchObject({ code: 'E_FORMAT', path: 'items' });
});

it('accepts cloud statistics without contributions and skips local mapping on the same snapshot', async () => {
  const { client, reply, last } = mockApi();
  const network = fixtureNetwork();
  const reviewedFor = vi.fn();
  const ws = createCloudWorkspace({ client, reviewedFor });
  const record = fact();
  reply({ items: [{ ...record, recordType: 'advanced', revision: 1, updatedAt: time }], nextCursor: null });
  await ws.open();

  const measure = { statisticsBasis: 'metres', noMileageLabel: false, mileageStatus: 'available',
    sectionCount: 1, lengthMetres: 1000 };
  const empty = { ...measure, sectionCount: 0, lengthMetres: 0 };
  const statistics = { snapshotId: network.snapshotId, onDate: ON_DATE, sourceKind: network.sourceKind,
    normal: { denominator: { ...measure, sectionCount: 3, lengthMetres: 3000 }, completed: measure },
    retired: { denominator: empty, completed: empty }, temporarySectionCount: 0, cities: [] };
  const advanced = [{ sectionId: 'sAB', firstCompletedOn: record.occurredOn }];
  const stations = ['A', 'B'].map(stationId => ({ stationId, firstCompletedOn: record.occurredOn }));
  const result = { basic: [], advanced, overall: advanced, pending: [], stations, statistics };
  reply({ ...result, snapshotId: network.snapshotId, onDate: ON_DATE, inputRevision: 7 });
  const state = await ws.calculate(network, ON_DATE);
  last('GET', 'statistics?onDate=' + ON_DATE);
  expect(state.phase).toBe('ready');
  expect(state.snapshot?.calculation?.context?.inputRevision).toBe(7);
  expect(state.snapshot?.derived).toEqual({ ...result, contributions: [] });
  expect(reviewedFor).not.toHaveBeenCalled();

  reply({ error: { code: 'E_NOT_FOUND' } }, 404);
  const fallback = await ws.calculate(network, ON_DATE);
  expect(reviewedFor).toHaveBeenCalledWith(network);
  expect(fallback.snapshot?.derived?.contributions).toEqual([{ recordId: record.id, sectionIds: record.sectionIds }]);
});

it('preserves the submitted advanced ID for immediately saving ride details', async () => {
  const { client, reply, save, last } = mockApi();
  const ws = createCloudWorkspace({ client });
  reply({ items: [], nextCursor: null });
  await ws.open();
  const record = { id: '0123456789abcdef0123456789abcdef', occurredOn: '2025-01-01',
    networkSnapshotId: 'demo', fromStationId: 'a', toStationId: 'b',
    serviceLineIds: ['line'], sectionIds: ['section'], note: '', vehicle: '' };
  save(1);
  const created = await ws.writeAdvanced(record);
  expect(created.phase).toBe('ready');
  const rideDetails = { boardingTime: '09:00', trainNumber: 'G123' };
  save(2);
  const edited = await ws.editMetadata('advanced', record.id, { rideDetails });
  expect(edited.phase).toBe('ready');
  expect(last('PUT', 'records/' + record.id)).toMatchObject({
    match: '"1"', body: { id: record.id, recordType: 'advanced', rideDetails },
  });
  expect(edited.snapshot?.facts.advanced).toEqual([{ ...record, rideDetails }]);
});
