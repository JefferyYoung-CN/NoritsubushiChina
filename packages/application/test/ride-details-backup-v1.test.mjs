import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeBackup, decodeBackup, parseBackupPackageV1, convertLegacyBackup,
  prepareImport, finishImport, BACKUP_VERSION, MAX_BACKUP_BYTES, MAX_LAYER, PLAINTEXT_WARNING,
} from '../backup.mjs';
import { calculateCompletion } from '../completion.mjs';
import { buildDateView } from '../date-view.mjs';
import { createRecordApplication, decodeFacts, MAX_RECORDS_PER_LAYER, planBasicSplit } from '../records.mjs';
import { mapRecordFacts } from '../topology-mapping.mjs';
import { canonical, sha256 } from '../validation.mjs';
import { errorCode } from '../testing/fixtures.mjs';
import fs from 'node:fs/promises';
import { decodeReducedEnvelope } from '../reduced-input.mjs';
import { createMemoryBackend } from '../fake-storage.mjs';
import { serviceCycle } from '../simple-cycle.mjs';

// All network fixtures come from the committed synthetic showcase.
async function developmentNetwork() {
  const text = await fs.readFile(new URL('../../../demo-showcase/envelopes/reduced-envelope.json', import.meta.url), 'utf8');
  return (await decodeReducedEnvelope(text, await sha256(text))).network;
}
async function setup() {
  const network = await developmentNetwork();
  const backend = createMemoryBackend();
  const port = backend.open({ tenantId: 'local', profileId: 'alice' });
  const section = network.sections.find(row => row.lineId === 'show-l1');
  const view = buildDateView(network, { serviceLineId: 'show-service-1', fromStationId: section.fromStationId,
    toStationId: section.toStationId, onDate: '2026-10-15' });
  return { network, backend, port, app: createRecordApplication(port), view };
}
const loopDate = '2026-10-15';
async function incoming(facts) { return encodeBackup(facts, '2026-10-25T00:00:00Z'); }
async function signed(value) { const { sha256: ignored, ...payload } = value; return canonical({ ...payload, sha256: await sha256(canonical(payload)) }); }
async function signedV1(manifestWithoutChecksum, records) {
  const checksum = await sha256(canonical({ manifest: manifestWithoutChecksum, records }));
  return canonical({ manifest: { ...manifestWithoutChecksum, checksum }, records });
}
function chainInput(view, overrides = {}) {
  return {
    id: 'advanced-chain', occurredOn: view.onDate, networkSnapshotId: view.snapshotId,
    fromStationId: view.fromStationId, toStationId: view.toStationId,
    serviceLineIds: [view.serviceLineId], sectionIds: view.normalSections.map(row => row.id),
    note: '', vehicle: '', ...overrides,
  };
}

function shiftDay(isoDay, days) {
  const date = new Date(`${isoDay}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test('rideDetails accepts 15 optional fields on advanced records, enforces date/time/fare rules, keeps inputRevision unchanged', async () => {
  const { app, port, network, view } = await setup();
  const prevDay = shiftDay(view.onDate, -1);
  const nextDay = shiftDay(view.onDate, 1);
  const fullRide = {
    boardingTime: '08:35', boardingPlatform: '2站台', alightingDate: nextDay, alightingTime: '09:12', alightingPlatform: '1站台',
    trainNumber: 'G79', serviceClass: '快车', trainName: '快线一号', destination: '南湖枢纽', operator: '示范轨道', operationNumber: '0215',
    seatClass: '二等座', carNumber: '3号车厢', seatNumber: '12F', fare: { amount: '553.50', currency: 'CNY' },
  };
  await app.addAdvanced(chainInput(view, { id: 'adv-ride', rideDetails: fullRide }));
  const stored = port.read().facts.advanced[0];
  assert.deepEqual(stored.rideDetails, fullRide);
  assert.ok(Object.isFrozen(stored.rideDetails));
  assert.ok(Object.isFrozen(stored.rideDetails.fare));

  const before = port.read();
  const token = port.beginCalculation(network.snapshotId, 'phase1.completion.v1', '2021-01-01');
  const updatedRide = { trainNumber: 'D1', boardingTime: '', alightingDate: view.onDate, fare: { amount: '28', currency: 'HKD' } };
  await app.editMetadata('advanced', 'adv-ride', { rideDetails: updatedRide });
  updatedRide.trainNumber = 'mutated-outside';
  updatedRide.fare.amount = '999';
  assert.deepEqual(port.read().facts.advanced[0].rideDetails, {
    trainNumber: 'D1', boardingTime: '', alightingDate: view.onDate, fare: { amount: '28', currency: 'HKD' },
  });
  assert.equal(port.read().inputRevision, before.inputRevision);
  assert.equal(port.publish(token, calculateCompletion(before.facts, network, '2021-01-01')), true);

  await app.editMetadata('advanced', 'adv-ride', { rideDetails: { fare: { amount: '6', currency: 'MOP' } } });
  assert.deepEqual(port.read().facts.advanced[0].rideDetails, { fare: { amount: '6', currency: 'MOP' } });

  await app.editMetadata('advanced', 'adv-ride', { rideDetails: {} });
  assert.deepEqual(port.read().facts.advanced[0].rideDetails, {});

  for (const alightingDate of [prevDay, '2026-02-30', '', 20261208]) {
    await assert.rejects(app.addAdvanced(chainInput(view, { id: 'bad-alighting', rideDetails: { alightingDate } })), errorCode('E_DATE'));
    await assert.rejects(app.editMetadata('advanced', 'adv-ride', { rideDetails: { alightingDate } }), errorCode('E_DATE'));
  }

  for (const rideDetails of [
    null, [], 'G79', { trainOrigin: '北湖枢纽' }, { carAndSeat: '3号车厢' },
    { trainNumber: 79 }, { destination: 'x'.repeat(101) },
    { boardingTime: '24:00' }, { alightingTime: '8:35' }, { boardingTime: '08:35:00' },
    { fare: null }, { fare: '6.50' }, { fare: { amount: '6.50' } }, { fare: { amount: '6.50', currency: 'CNY', extra: 1 } },
    { fare: { amount: '-1', currency: 'CNY' } }, { fare: { amount: '6.555', currency: 'CNY' } },
    { fare: { amount: '06', currency: 'CNY' } }, { fare: { amount: '6.50', currency: 'cny' } },
    { fare: { amount: '6.50', currency: 'JPY' } }, { fare: { amount: '6.50', currency: 'USD' } },
    { fare: { amount: '6.50', currency: 'TWD' } },
  ]) {
    await assert.rejects(app.addAdvanced(chainInput(view, { id: 'bad-ride', rideDetails })), errorCode('E_FORMAT'));
    await assert.rejects(app.editMetadata('advanced', 'adv-ride', { rideDetails }), errorCode('E_FORMAT'));
  }

  const basicRow = {
    id: 'basic-row', occurredOn: view.onDate, networkSnapshotId: view.snapshotId,
    fromStationId: view.fromStationId, toStationId: view.toStationId,
    serviceLineIds: [view.serviceLineId], sectionIds: view.normalSections.map(row => row.id),
    note: '', vehicle: '',
  };
  assert.throws(() => decodeFacts({ basic: [{ ...basicRow, rideDetails: { trainNumber: 'G79' } }], advanced: [] }), errorCode('E_FORMAT'));
  assert.throws(() => decodeFacts({ basic: [{ ...basicRow, vehicleDetails: { model: 'A', number: '', formation: '' } }], advanced: [] }), errorCode('E_FORMAT'));
});

test('basic layer add forbids non-empty vehicle and editMetadata only allows note while preserving legacy vehicle', async () => {
  const { app, port, view } = await setup();
  await assert.rejects(app.add(view, { id: 'basic-veh', layer: 'basic', vehicle: 'A4' }), errorCode('E_FORMAT'));
  await assert.rejects(app.add(view, { id: 'basic-space', layer: 'basic', vehicle: ' ' }), errorCode('E_FORMAT'));
  assert.equal(port.read().facts.basic.length, 0);

  await app.add(view, { id: 'basic-ok', layer: 'basic', vehicle: '', note: '首段' });
  assert.equal(port.read().facts.basic[0].vehicle, '');

  const legacyFacts = { ...port.read().facts, basic: [{ ...port.read().facts.basic[0], vehicle: '历史旧车号' }] };
  await port.replace(port.read().revision, legacyFacts);

  for (const badPatch of [
    { vehicle: '' },
    { vehicle: 'A4' },
    { vehicleDetails: { model: 'A', number: '', formation: '' } },
    { rideDetails: { trainNumber: 'G79' } },
  ]) {
    await assert.rejects(app.editMetadata('basic', 'basic-ok', badPatch), errorCode('E_FORMAT'));
  }
  await app.editMetadata('basic', 'basic-ok', { note: '仅改备注' });
  assert.equal(port.read().facts.basic[0].note, '仅改备注');
  assert.equal(port.read().facts.basic[0].vehicle, '历史旧车号');
});

test('mixed cross-line, loop, vehicleDetails, vehicleRef, 15 rideDetails and basic records round-trip backup-package.v1 with identical statistics', async () => {
  assert.equal(BACKUP_VERSION, 'backup-package.v1');
  assert.equal(PLAINTEXT_WARNING, '文件为明文，请妥善保管');
  const network = await developmentNetwork();
  const cycle = serviceCycle(network, 'show-service-loop', loopDate);
  const full = [...cycle.sectionIds];
  const sec = network.sections.find(row => row.lineId !== 'show-loop' && row.from <= loopDate && (row.until === null || loopDate < row.until));
  const membership = network.memberships.find(row => row.sectionId === sec.id && row.from <= loopDate && (row.until === null || loopDate < row.until));
  const rideDetails = {
    boardingTime: '08:35', boardingPlatform: '3站台', alightingDate: '2026-10-16', alightingTime: '09:12', alightingPlatform: '1站台',
    trainNumber: 'G79', serviceClass: '快车', trainName: '快线一号', destination: '西湾大道', operator: '示范轨道', operationNumber: '0712',
    seatClass: '不对号', carNumber: '2号车厢', seatNumber: '12F', fare: { amount: '6.50', currency: 'CNY' },
  };
  const facts = {
    basic: [{
      id: 'basic-phys-1', occurredOn: loopDate, networkSnapshotId: network.snapshotId,
      fromStationId: sec.fromStationId, toStationId: sec.toStationId, serviceLineIds: [], physicalLineId: sec.lineId,
      sectionIds: [sec.id], note: '补记', vehicle: '历史车',
    }],
    advanced: [
      {
        id: 'adv-loop-1', occurredOn: loopDate, networkSnapshotId: network.snapshotId,
        fromStationId: cycle.forward[0], toStationId: cycle.forward[3],
        serviceLineIds: ['show-service-loop'], sectionIds: [...full, ...full.slice(0, 3)], note: '跨圈', vehicle: '',
        vehicleDetails: { model: 'A型', number: '1101', formation: '8A' },
        vehicleRef: { matchStatus: 'matched', modelId: 'demo-model-a', trainId: null, carId: null }, rideDetails,
      },
      {
        id: 'adv-cross-2', occurredOn: loopDate, networkSnapshotId: network.snapshotId,
        fromStationId: cycle.forward[0], toStationId: sec.toStationId,
        serviceLineIds: ['show-service-loop', membership.serviceId], sectionIds: [full[0], sec.id], note: '', vehicle: '',
        vehicleRef: { matchStatus: 'dismissed', modelId: null, trainId: null, carId: null },
        rideDetails: { trainNumber: '0215', destination: '南湖枢纽' },
      },
    ],
  };
  const pkg = await encodeBackup(facts, '2026-12-11T08:00:00Z');
  const parsed = await parseBackupPackageV1(pkg);
  assert.equal(parsed.manifest.source, 'local');
  assert.deepEqual(parsed.records, facts);
  await assert.rejects(encodeBackup(facts, '2026-12-11'), errorCode('E_DATE'));
  const serverManifest = {
    formatVersion: BACKUP_VERSION, exportedOn: '2026-12-11T08:00:00Z', source: 'server',
    counts: { basic: facts.basic.length, advanced: facts.advanced.length, total: facts.basic.length + facts.advanced.length },
  };
  const serverPkg = await signedV1(serverManifest, facts);
  assert.equal(JSON.parse(serverPkg).manifest.source, 'server');
  const port = createMemoryBackend().open({ tenantId: 'local', profileId: 'mixed-v1' });
  await finishImport(port, await prepareImport(port, serverPkg), true);
  assert.deepEqual(port.read().facts, facts);
  assert.deepEqual(calculateCompletion(port.read().facts, network, loopDate), calculateCompletion(facts, network, loopDate));
});

test('parseBackupPackageV1 strictly enforces R1-R13 and rejects legacy v5, >64KiB records and >50MiB backups', async () => {
  const { app, port, view } = await setup();
  await app.add(view, { id: 'r1', layer: 'advanced' });
  const baseFacts = port.read().facts;
  await assert.rejects(parseBackupPackageV1(await signed({ formatVersion: 'phase1.user-backup.v5', exportedOn: '2026-11-10', facts: baseFacts })), errorCode('E_FORMAT'));
  const ok = JSON.parse(await incoming(baseFacts));
  const { checksum: _c, ...m } = ok.manifest;
  const dated = structuredClone(ok.records);
  dated.advanced[0].occurredOn = '1990-01-01';
  assert.deepEqual((await parseBackupPackageV1(await incoming(dated))).records, dated);
  dated.advanced[0].occurredOn = '1989-12-31';
  await assert.rejects(parseBackupPackageV1(await signedV1(m, dated)), {
    code: 'E_DATE', path: '$.records.advanced[0].occurredOn',
  });
  const badRideKey = structuredClone(ok.records);
  badRideKey.advanced[0].rideDetails = { trainOrigin: '北湖枢纽' };
  await assert.rejects(parseBackupPackageV1(await signedV1(m, badRideKey)), errorCode('E_FORMAT'));
  const basicRide = { basic: [{ ...ok.records.advanced[0], id: 'b1', rideDetails: { trainNumber: 'G79' } }], advanced: [] };
  await assert.rejects(parseBackupPackageV1(await signedV1({ ...m, counts: { basic: 1, advanced: 0, total: 1 } }, basicRide)), errorCode('E_FORMAT'));
  const hugeRecordFacts = { basic: [], advanced: [{ ...ok.records.advanced[0], sectionIds: Array.from({ length: 6000 }, (_, i) => `sec-${i.toString().padStart(5, '0')}`) }] };
  await assert.rejects(encodeBackup(hugeRecordFacts, '2026-12-11T00:00:00Z'), errorCode('E_TOO_LARGE'));
  await assert.rejects(parseBackupPackageV1(await signedV1(m, hugeRecordFacts)), errorCode('E_TOO_LARGE'));
  await assert.rejects(
    parseBackupPackageV1(await signedV1({ ...m, counts: { basic: 99, advanced: 0, total: 99 } }, { basic: [], advanced: 'not-an-array' })),
    err => err?.code === 'E_FORMAT' && err?.path === '$.records.advanced',
  );
  assert.equal(MAX_BACKUP_BYTES, 50 * 1024 * 1024);
  const oversized = JSON.stringify(ok).padEnd(MAX_BACKUP_BYTES + 1);
  await assert.rejects(parseBackupPackageV1(oversized), errorCode('E_TOO_LARGE'));
});

test('10,001 records in one layer decode, map and round-trip through backup-package.v1', async () => {
  const { network, view } = await setup();
  const row = chainInput(view);
  const advanced = Array.from({ length: 10001 }, (_, i) => ({ ...row, id: String(i) }));
  const facts = decodeFacts({ basic: [], advanced });
  assert.equal(facts.advanced.length, advanced.length);
  const mapped = mapRecordFacts({ facts, network, onDate: view.onDate });
  assert.equal(mapped.mappedFacts.length, advanced.length);
  const parsed = await parseBackupPackageV1(await encodeBackup(facts));
  assert.equal(parsed.manifest.counts.advanced, advanced.length);
  assert.equal(parsed.records.advanced.length, advanced.length);
  assert.deepEqual(parsed.records.advanced.at(-1), advanced.at(-1));
});

test('record limits reject 50,001 per layer and 100,001 total at the exact boundary path', async () => {
  const { network, view } = await setup();
  assert.equal(MAX_RECORDS_PER_LAYER, 50000);
  assert.equal(MAX_LAYER, MAX_RECORDS_PER_LAYER);
  const overflow = Array(MAX_LAYER + 1).fill(null);
  const limit = path => ({ code: 'E_FORMAT', path, message: 'Record count exceeds limit' });
  assert.equal(planBasicSplit(view, Array(MAX_LAYER).fill({ sectionIds: [] })).covered, 0);
  assert.throws(() => planBasicSplit(view, overflow), limit('basicRecords'));
  const empty = { basic: [], advanced: [] };
  const { checksum, ...manifest } = JSON.parse(await incoming(empty)).manifest;
  for (const layer of ['basic', 'advanced']) {
    const facts = { ...empty, [layer]: overflow };
    assert.throws(() => decodeFacts(facts), limit(`facts.${layer}`));
    assert.throws(() => mapRecordFacts({ facts, network, onDate: view.onDate }), limit(`mapping.facts.${layer}`));
    await assert.rejects(encodeBackup(facts), limit(`facts.${layer}`));
    const counts = { ...manifest.counts, [layer]: overflow.length, total: overflow.length };
    await assert.rejects(parseBackupPackageV1(await signedV1({ ...manifest, counts }, empty)), limit(`$.manifest.counts.${layer}`));
    // 清单合法且摘要匹配，才能单独验证 records 数组的上限。
    await assert.rejects(parseBackupPackageV1(await signedV1(manifest, facts)), limit(`$.records.${layer}`));
  }
  const counts = { basic: MAX_LAYER, advanced: MAX_LAYER, total: MAX_LAYER * 2 + 1 };
  await assert.rejects(parseBackupPackageV1(await signedV1({ ...manifest, counts }, empty)), limit('$.manifest.counts.total'));
});

test('convertLegacyBackup losslessly upgrades v1-v5 into backup-package.v1 and rejects tampered or >5MiB legacy inputs', async () => {
  const { app, port, view } = await setup();
  await app.add(view, { id: 'adv-conv', layer: 'advanced' });
  await app.add(view, { id: 'basic-conv', layer: 'basic' });
  const baseFacts = structuredClone(port.read().facts);
  baseFacts.basic[0].vehicle = '历史旧车辆';

  const v1Facts = { basic: baseFacts.basic, advanced: [baseFacts.advanced[0]] };
  const v2Facts = {
    basic: [{ ...baseFacts.basic[0], serviceLineIds: [], physicalLineId: view.normalSections[0].lineId }],
    advanced: v1Facts.advanced,
  };
  const v3Facts = {
    basic: v2Facts.basic,
    advanced: [{ ...v2Facts.advanced[0], vehicleDetails: { model: 'A型', number: '101', formation: '6A' } }],
  };
  const v4Facts = {
    basic: v3Facts.basic,
    advanced: [{
      ...v3Facts.advanced[0],
      toStationId: v3Facts.advanced[0].fromStationId,
      sectionIds: [...v3Facts.advanced[0].sectionIds, v3Facts.advanced[0].sectionIds[0]],
    }],
  };
  const v5Facts = {
    basic: v4Facts.basic,
    advanced: [{
      ...v4Facts.advanced[0],
      vehicleRef: { matchStatus: 'matched', modelId: 'model-1', trainId: null, carId: 'car-2' },
    }],
  };

  for (const [formatVersion, sampleFacts] of [
    ['phase1.user-backup.v1', v1Facts],
    ['phase1.user-backup.v2', v2Facts],
    ['phase1.user-backup.v3', v3Facts],
    ['phase1.user-backup.v4', v4Facts],
    ['phase1.user-backup.v5', v5Facts],
  ]) {
    const legacyJson = await signed({ formatVersion, exportedOn: '2026-11-10', facts: sampleFacts });
    const converted = await convertLegacyBackup(legacyJson);
    const parsed = await parseBackupPackageV1(converted);
    assert.equal(parsed.manifest.formatVersion, 'backup-package.v1');
    assert.equal(parsed.manifest.source, 'local');
    assert.equal(parsed.manifest.exportedOn, '2026-11-10T00:00:00Z');
    assert.deepEqual(parsed.records, sampleFacts);
    assert.deepEqual(await decodeBackup(converted), sampleFacts);
  }

  const v5Json = await signed({ formatVersion: 'phase1.user-backup.v5', exportedOn: '2026-11-10', facts: v5Facts });
  const converted = await convertLegacyBackup(v5Json);
  await assert.rejects(convertLegacyBackup(v5Json.replace('101', '999')), errorCode('E_CHECKSUM'));
  await assert.rejects(convertLegacyBackup(converted), errorCode('E_SCHEMA'));
  const v5WithRide = structuredClone(v5Facts);
  v5WithRide.advanced[0].rideDetails = { trainNumber: 'G79' };
  await assert.rejects(convertLegacyBackup(await signed({ formatVersion: 'phase1.user-backup.v5', exportedOn: '2026-11-10', facts: v5WithRide })), errorCode('E_FORMAT'));
  const v5BadId = structuredClone(v5Facts);
  v5BadId.advanced[0].id = 'bad id!';
  const v5BadIdSigned = await signed({ formatVersion: 'phase1.user-backup.v5', exportedOn: '2026-11-10', facts: v5BadId });
  await assert.rejects(convertLegacyBackup(v5BadIdSigned), errorCode('E_FORMAT'));
  await assert.rejects(decodeBackup(v5BadIdSigned), errorCode('E_FORMAT'));
  const v5HugeRecord = structuredClone(v5Facts);
  v5HugeRecord.advanced[0].sectionIds = Array.from({ length: 6000 }, (_, i) => `sec-${i.toString().padStart(5, '0')}`);
  const v5HugeSigned = await signed({ formatVersion: 'phase1.user-backup.v5', exportedOn: '2026-11-10', facts: v5HugeRecord });
  await assert.rejects(convertLegacyBackup(v5HugeSigned), errorCode('E_TOO_LARGE'));
  await assert.rejects(decodeBackup(v5HugeSigned), errorCode('E_TOO_LARGE'));
  const bigLegacy = `{"formatVersion":"phase1.user-backup.v5","exportedOn":"2026-11-10","facts":{"basic":[],"advanced":[]},"sha256":"${'0'.repeat(64)}"}${' '.repeat(5 * 1024 * 1024)}`;
  await assert.rejects(convertLegacyBackup(bigLegacy), errorCode('E_TOO_LARGE'));
});

test('parseBackupPackageV1 enforces alightingDate >= occurredOn, 24h HH:MM times, and fare {amount, currency} with exact JSONPath', async () => {
  const { app, port, view } = await setup();
  await app.add(view, { id: 'r-v1-rules', layer: 'advanced' });
  const ok = JSON.parse(await incoming(port.read().facts));
  const { checksum: _c, ...m } = ok.manifest;
  const baseRow = ok.records.advanced[0];
  const prevDay = shiftDay(baseRow.occurredOn, -1);

  const cases = [
    [{ alightingDate: prevDay }, 'E_DATE', '$.records.advanced[0].rideDetails.alightingDate'],
    [{ alightingDate: '' }, 'E_DATE', '$.records.advanced[0].rideDetails.alightingDate'],
    [{ boardingTime: '24:00' }, 'E_FORMAT', '$.records.advanced[0].rideDetails.boardingTime'],
    [{ fare: { amount: '-6.5', currency: 'CNY' } }, 'E_FORMAT', '$.records.advanced[0].rideDetails.fare.amount'],
    [{ fare: { amount: '6.50', currency: 'cny' } }, 'E_FORMAT', '$.records.advanced[0].rideDetails.fare.currency'],
    [{ fare: { amount: '6.50', currency: 'JPY' } }, 'E_FORMAT', '$.records.advanced[0].rideDetails.fare.currency'],
    [{ fare: { amount: '6.50', currency: 'TWD' } }, 'E_FORMAT', '$.records.advanced[0].rideDetails.fare.currency'],
    [{ fare: { amount: '6.50', currency: 'CNY', extra: 1 } }, 'E_FORMAT', '$.records.advanced[0].rideDetails.fare.extra'],
    [{ carAndSeat: '2号车厢' }, 'E_FORMAT', '$.records.advanced[0].rideDetails.carAndSeat'],
  ];

  for (const [rideDetails, code, path] of cases) {
    const records = { basic: [], advanced: [{ ...baseRow, rideDetails }] };
    await assert.rejects(
      parseBackupPackageV1(await signedV1(m, records)),
      err => err?.code === code && err?.path === path,
    );
  }
});
