/** Independent ODbL section geometry for map rendering only. */
import { array, fields, independent, parseJson, requireValue, sha256, text, unique } from './validation.mjs';
import { ATTRIBUTION, ODBL_LICENSE_URL, OSM_COPYRIGHT_URL } from './coordinate-table.mjs';

export { ATTRIBUTION, ODBL_LICENSE_URL, OSM_COPYRIGHT_URL };
export const SECTION_GEOMETRY_SCHEMA = 'noritsubushi.section-geometry.v1';
export const SECTION_GEOMETRY_NOTICE = '本表仅含源自 OpenStreetMap 的区间 WGS-84 折线几何，'
  + `以 ODbL 1.0 独立发布：${ODBL_LICENSE_URL} 。署名：${ATTRIBUTION} 。`
  + '仅用于地图绘制，不参与完乘统计。';
const MAXIMUM_BYTES = 8 * 1024 * 1024;
const SHA256 = /^[a-f0-9]{64}$/;

function checkedTable(table) {
  fields(table, ['schema_version', 'snapshot_id', 'coordinate_system', 'provider', 'attribution',
    'license', 'notice', 'sections'], [], 'sectionGeometry');
  requireValue(table.schema_version === SECTION_GEOMETRY_SCHEMA, 'E_SCHEMA', 'sectionGeometry.schema_version',
    'Unsupported section geometry version');
  const snapshotId = text(table.snapshot_id, 'sectionGeometry.snapshot_id');
  requireValue(table.coordinate_system === 'WGS-84', 'E_COORDINATE', 'sectionGeometry.coordinate_system',
    'Expected WGS-84 coordinates');
  requireValue(table.provider === 'OpenStreetMap', 'E_COORDINATE', 'sectionGeometry.provider',
    'Expected OpenStreetMap as the coordinate provider');
  requireValue(table.attribution === ATTRIBUTION, 'E_LICENSE', 'sectionGeometry.attribution',
    'Unexpected attribution');
  fields(table.license, ['name', 'url', 'copyright_url'], [], 'sectionGeometry.license');
  requireValue(table.license.name === 'ODbL-1.0' && table.license.url === ODBL_LICENSE_URL &&
    table.license.copyright_url === OSM_COPYRIGHT_URL, 'E_LICENSE', 'sectionGeometry.license',
    'Section geometry must carry the ODbL 1.0 URI and the OSM copyright URI');
  text(table.notice, 'sectionGeometry.notice', 4000);
  requireValue(table.notice.includes(ODBL_LICENSE_URL) && table.notice.includes(ATTRIBUTION),
    'E_LICENSE', 'sectionGeometry.notice', 'Notice must retain the license URI and attribution');
  const sections = array(table.sections, 'sectionGeometry.sections').map((row, index) => {
    const path = `sectionGeometry.sections[${index}]`;
    fields(row, ['section_id', 'coordinates'], [], path);
    const sectionId = text(row.section_id, `${path}.section_id`);
    const points = array(row.coordinates, `${path}.coordinates`);
    requireValue(points.length >= 2, 'E_COORDINATE', `${path}.coordinates`, 'Expected at least two points');
    const coordinates = points.map((point, pointIndex) => {
      requireValue(Array.isArray(point) && point.length === 2 &&
        [0, 1].every(axis => typeof point[axis] === 'number' && Number.isFinite(point[axis]) &&
          Math.abs(point[axis]) <= (axis === 0 ? 180 : 90)),
      'E_COORDINATE', `${path}.coordinates[${pointIndex}]`, 'Expected a WGS-84 longitude/latitude pair');
      return [point[0], point[1]];
    });
    return { sectionId, coordinates };
  });
  unique(sections, row => row.sectionId, 'sectionGeometry.sections');
  return { snapshotId, attribution: ATTRIBUTION, licenseUrl: ODBL_LICENSE_URL, notice: table.notice, sections };
}

/** Build a serializable table without admitting business or user fields. */
export function buildSectionGeometryTable(input) {
  fields(input, ['snapshotId', 'coordinateSystem', 'provider', 'attribution', 'license', 'sections'],
    [], 'sectionGeometryInput');
  fields(input.license, ['name', 'url'], ['copyright_url'], 'sectionGeometryInput.license');
  const table = {
    schema_version: SECTION_GEOMETRY_SCHEMA,
    snapshot_id: input.snapshotId,
    coordinate_system: input.coordinateSystem,
    provider: input.provider,
    attribution: input.attribution,
    license: { ...input.license, copyright_url: input.license.copyright_url ?? OSM_COPYRIGHT_URL },
    notice: SECTION_GEOMETRY_NOTICE,
    sections: input.sections,
  };
  const checked = checkedTable(table);
  return { ...table, sections: checked.sections
    .sort((a, b) => a.sectionId < b.sectionId ? -1 : a.sectionId > b.sectionId ? 1 : 0)
    .map(row => ({ section_id: row.sectionId, coordinates: row.coordinates })) };
}

/** Verify the digest before parsing the independent database. */
export async function decodeSectionGeometryTable(input, expectedSha256) {
  text(input, 'sectionGeometry', MAXIMUM_BYTES);
  requireValue(typeof expectedSha256 === 'string' && SHA256.test(expectedSha256) &&
    await sha256(input) === expectedSha256, 'E_CHECKSUM', 'sectionGeometry', 'Section geometry digest differs');
  return independent(checkedTable(parseJson(input, 'sectionGeometry', MAXIMUM_BYTES)));
}

/** An untrusted locator only; callers must still verify the fetched digest. */
export function sectionGeometryReferenceOf(envelopeText) {
  let envelope;
  try { envelope = JSON.parse(envelopeText); } catch { return null; }
  const derived = envelope?.derived;
  if (derived === null || typeof derived !== 'object' || Array.isArray(derived)) return null;
  const entry = derived.section_geometry;
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return null;
  if (typeof entry.url !== 'string' || entry.url.trim().length === 0 ||
    typeof entry.sha256 !== 'string' || !SHA256.test(entry.sha256)) return null;
  return { url: entry.url, sha256: entry.sha256 };
}

/** Missing geometry is allowed; geometry belonging to another network is not. */
export function verifySectionGeometryBinding(network, table) {
  requireValue(table.snapshotId === network.snapshotId, 'E_SOURCE_VERSION', 'sectionGeometry.snapshot_id',
    'Section geometry belongs to another snapshot');
  const ids = new Set(network.sections.map(row => row.id));
  requireValue(table.sections.every(row => ids.has(row.sectionId)), 'E_COORDINATE', 'sectionGeometry.sections',
    'Section geometry contains an unknown section');
  // A frozen record avoids Map's mutable set/delete methods.
  return independent(Object.fromEntries(table.sections.map(row => [row.sectionId, row.coordinates])));
}
