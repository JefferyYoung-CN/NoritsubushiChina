import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTRIBUTION,
  ODBL_LICENSE_URL,
  OSM_COPYRIGHT_URL,
  attachCoordinates,
  buildCoordinateTable,
  coordinateReferenceOf,
  coordinateRowsOf,
  decodeCoordinateTable,
} from '../coordinate-table.mjs';
import { sha256 } from '../validation.mjs';

const reader = { snapshot_id: 'snapshot-a', entities: { stations: [
  { id: 'station-a', lat: '12.125', lng: '45.25' },
  { id: 'station-b', lat: 12.5, lng: 45.5 },
] } };

const tableOf = () => buildCoordinateTable({ snapshotId: 'snapshot-a', coordinateSystem: 'WGS-84',
  provider: 'OpenStreetMap', attribution: ATTRIBUTION,
  license: { name: 'ODbL-1.0', url: ODBL_LICENSE_URL, copyright_url: OSM_COPYRIGHT_URL },
  stations: coordinateRowsOf(reader) });

const encode = async value => {
  const text = JSON.stringify(value);
  return { text, digest: await sha256(text) };
};

const errorCode = code => error => error.code === code && typeof error.path === 'string';

test('coordinate table round-trips the ODbL declaration and merges exactly onto the published stations', async () => {
  const { text, digest } = await encode(tableOf());
  const decoded = await decodeCoordinateTable(text, digest);
  assert.equal(decoded.snapshotId, 'snapshot-a');
  assert.equal(decoded.licenseUrl, ODBL_LICENSE_URL);
  assert.deepEqual(decoded.stations.map(row => [row.stationId, row.latitude, row.longitude]),
    [['station-a', 12.125, 45.25], ['station-b', 12.5, 45.5]]);
  const network = { snapshotId: 'snapshot-a', stations: [
    { id: 'station-a', name: 'A', latitude: null, longitude: null },
    { id: 'station-b', name: 'B', latitude: null, longitude: null },
  ] };
  const merged = attachCoordinates(network, decoded, { url: 'application-input/coordinates.json', sha256: digest });
  assert.deepEqual(merged.stations.map(row => [row.id, row.latitude, row.longitude]),
    [['station-a', 12.125, 45.25], ['station-b', 12.5, 45.5]]);
  assert.equal(merged.coordinateTable?.url, 'application-input/coordinates.json');
  // 原始网络不被就地改写，避免同一进程里别的快照共享旧对象。
  assert.equal(network.stations[0].latitude, null);
});

test('removing the ODbL URI, attribution or notice text from the table is a license failure', async () => {
  for (const mutate of [
    value => { value.license.url = ''; },
    value => { value.attribution = '© someone else'; },
    value => { value.notice = 'coordinates only'; },
  ]) {
    const table = tableOf();
    mutate(table);
    const { text, digest } = await encode(table);
    await assert.rejects(decodeCoordinateTable(text, digest), errorCode('E_LICENSE'));
  }
});

test('coordinate table rows admit nothing beyond station identity and WGS-84 values', async () => {
  const table = tableOf();
  table.stations[0].record_id = 'user-record-1';
  const { text, digest } = await encode(table);
  await assert.rejects(decodeCoordinateTable(text, digest), errorCode('E_FORMAT'));
  const outOfRange = tableOf();
  outOfRange.stations[0].latitude = 123;
  const encoded = await encode(outOfRange);
  await assert.rejects(decodeCoordinateTable(encoded.text, encoded.digest), errorCode('E_COORDINATE'));
});

test('a table for another snapshot or a partial station set is refused instead of merged', async () => {
  const { text, digest } = await encode(tableOf());
  const decoded = await decodeCoordinateTable(text, digest);
  const otherSnapshot = { snapshotId: 'snapshot-b', stations: [
    { id: 'station-a', latitude: null, longitude: null }, { id: 'station-b', latitude: null, longitude: null }] };
  assert.throws(() => attachCoordinates(otherSnapshot, decoded), errorCode('E_SOURCE_VERSION'));
  const partial = { snapshotId: 'snapshot-a', stations: [{ id: 'station-a', latitude: null, longitude: null }] };
  assert.throws(() => attachCoordinates(partial, decoded), errorCode('E_COORDINATE'));
});

test('a missing station coordinate blocks table generation and the declared reference is read safely', () => {
  const missing = { snapshot_id: 'snapshot-a', entities: { stations: [
    { id: 'station-a', lat: '12.1', lng: '45.2' }, { id: 'station-b', lat: null, lng: null }] } };
  assert.throws(() => coordinateRowsOf(missing), errorCode('E_COORDINATE'));
  const envelope = { derived: { coordinates: { url: 'application-input/coordinates-x.json', sha256: 'a'.repeat(64) } } };
  assert.deepEqual(coordinateReferenceOf(JSON.stringify(envelope)),
    { url: 'application-input/coordinates-x.json', sha256: 'a'.repeat(64) });
  assert.equal(coordinateReferenceOf('{"derived":{}}'), null);
  assert.equal(coordinateReferenceOf('not json'), null);
});
