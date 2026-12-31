import test from 'node:test';
import assert from 'node:assert/strict';
import { ATTRIBUTION, ODBL_LICENSE_URL, OSM_COPYRIGHT_URL, SECTION_GEOMETRY_NOTICE,
  buildSectionGeometryTable, decodeSectionGeometryTable, sectionGeometryReferenceOf,
  verifySectionGeometryBinding } from '../section-geometry.mjs';
import { sha256 } from '../validation.mjs';

const inputOf = () => ({ snapshotId: 'snapshot-a', coordinateSystem: 'WGS-84',
  provider: 'OpenStreetMap', attribution: ATTRIBUTION,
  license: { name: 'ODbL-1.0', url: ODBL_LICENSE_URL, copyright_url: OSM_COPYRIGHT_URL },
  sections: [
    { section_id: 'section-b', coordinates: [[45, 12], [46, 13]] },
    { section_id: 'section-a', coordinates: [[-180, -90], [180, 90]] },
  ] });
const tableOf = () => buildSectionGeometryTable(inputOf());
const decode = async table => {
  const text = JSON.stringify(table);
  return decodeSectionGeometryTable(text, await sha256(text));
};
const errorCode = code => error => error.code === code && typeof error.path === 'string';

test('section geometry builds in stable order and decodes into independent frozen values', async () => {
  const input = inputOf();
  const table = buildSectionGeometryTable(input);
  assert.deepEqual(table.sections.map(row => row.section_id), ['section-a', 'section-b']);
  assert.equal(input.sections[0].section_id, 'section-b');
  input.sections[0].coordinates[0][0] = 0;
  const decoded = await decode(table);
  assert.equal(decoded.snapshotId, 'snapshot-a');
  assert.equal(decoded.attribution, ATTRIBUTION);
  assert.equal(decoded.licenseUrl, ODBL_LICENSE_URL);
  assert.equal(decoded.notice, SECTION_GEOMETRY_NOTICE);
  assert.deepEqual(decoded.sections[1], { sectionId: 'section-b', coordinates: [[45, 12], [46, 13]] });
  for (const value of [decoded, decoded.sections, decoded.sections[0],
    decoded.sections[0].coordinates, decoded.sections[0].coordinates[0]]) assert.ok(Object.isFrozen(value));
});

test('digest mismatch is rejected before JSON parsing', async () => {
  await assert.rejects(decodeSectionGeometryTable('not json', '0'.repeat(64)), errorCode('E_CHECKSUM'));
});

test('business and user fields are rejected at every database boundary', async () => {
  for (const mutate of [value => { value.user_id = 'user'; },
    value => { value.license.extra = true; }, value => { value.sections[0].length_m = 100; }]) {
    const table = tableOf();
    mutate(table);
    await assert.rejects(decode(table), errorCode('E_FORMAT'));
    const input = inputOf();
    mutate(input);
    assert.throws(() => buildSectionGeometryTable(input), errorCode('E_FORMAT'));
  }
});

test('invalid points, short polylines and duplicate or empty identities are rejected', async () => {
  for (const coordinates of [[], [[0, 0]], [[181, 0], [0, 0]], [[0, -91], [0, 0]],
    [[0, 0, 0], [0, 0]], [['0', 0], [0, 0]], [[NaN, 0], [0, 0]], [[0, Infinity], [0, 0]]]) {
    const input = inputOf();
    input.sections[0].coordinates = coordinates;
    assert.throws(() => buildSectionGeometryTable(input), errorCode('E_COORDINATE'));
    const table = tableOf();
    table.sections[0].coordinates = coordinates;
    await assert.rejects(decode(table), errorCode('E_COORDINATE'));
  }
  for (const [id, code] of [['section-a', 'E_DUPLICATE'], ['', 'E_FORMAT']]) {
    const input = inputOf();
    input.sections[0].section_id = id;
    assert.throws(() => buildSectionGeometryTable(input), errorCode(code));
    const table = tableOf();
    table.sections[1].section_id = id;
    await assert.rejects(decode(table), errorCode(code));
  }
});

test('schema, provider, coordinate system and ODbL declarations are required', async () => {
  for (const [mutate, code] of [
    [value => { value.schema_version = 'unknown'; }, 'E_SCHEMA'],
    [value => { value.coordinate_system = 'other'; }, 'E_COORDINATE'],
    [value => { value.provider = 'other'; }, 'E_COORDINATE'],
    [value => { value.attribution = ''; }, 'E_LICENSE'],
    [value => { value.license.url = ''; }, 'E_LICENSE'],
    [value => { value.license.copyright_url = ''; }, 'E_LICENSE'],
    [value => { value.license.name = 'other'; }, 'E_LICENSE'],
    [value => { value.notice = 'geometry'; }, 'E_LICENSE'],
    [value => { delete value.attribution; }, 'E_FORMAT'],
    [value => { delete value.license.url; }, 'E_FORMAT'],
  ]) {
    const table = tableOf();
    mutate(table);
    await assert.rejects(decode(table), errorCode(code));
  }
});

test('envelope references are extracted without trusting their contents', () => {
  const reference = { url: 'section-geometry.json', sha256: 'a'.repeat(64) };
  assert.deepEqual(sectionGeometryReferenceOf(JSON.stringify({ derived: { section_geometry: reference } })), reference);
  for (const text of ['not json', 'null', '{}', '{"derived":[]}',
    '{"derived":{"section_geometry":[]}}', '{"derived":{"section_geometry":{"url":"x","sha256":"bad"}}}',
    JSON.stringify({ derived: { section_geometry: { ...reference, url: ' ' } } })]) {
    assert.equal(sectionGeometryReferenceOf(text), null);
  }
});

test('binding permits subsets, freezes geometry and leaves the network unchanged', async () => {
  const table = await decode(tableOf());
  const network = { snapshotId: 'snapshot-a', sections: [
    { id: 'section-a' }, { id: 'section-b' }, { id: 'section-c' }] };
  const before = structuredClone(network);
  const geometry = verifySectionGeometryBinding(network, table);
  assert.deepEqual(geometry['section-b'], [[45, 12], [46, 13]]);
  assert.ok(Object.isFrozen(geometry));
  assert.ok(Object.isFrozen(geometry['section-b'][0]));
  assert.deepEqual(network, before);
  assert.throws(() => verifySectionGeometryBinding({ ...network, snapshotId: 'snapshot-b' }, table),
    errorCode('E_SOURCE_VERSION'));
  assert.throws(() => verifySectionGeometryBinding({ ...network, sections: [{ id: 'section-a' }] }, table),
    errorCode('E_COORDINATE'));
});
