/**
 * Coordinate-table publication boundary.
 *
 * The coordinates are extracted from OpenStreetMap, so they are published as a
 * separate ODbL-licensed table. The own-data envelope carries no coordinates at
 * all: it declares this table under envelope.derived.coordinates, and the
 * browser merges the two only after both digests check out.
 *
 * Boundary rules:
 * - The table only admits station id + WGS-84 latitude/longitude. Any other row
 *   shape (for example a user record or account column) is refused.
 * - The license URI and the exact OSM attribution are required fields, not
 *   free-form prose: deleting either from the published file makes decoding
 *   fail, which is what the reverse gate check relies on.
 * - A table may only be merged onto the snapshot it was generated for, and its
 *   station identities must exactly match that snapshot's stations.
 */
import { array, fields, freeze, independent, object, parseJson, requireValue, text, unique } from './validation.mjs';
import { sha256 } from './validation.mjs';

/** The one attribution string OSM's guidelines accept for this project. */
export const ATTRIBUTION = '© OpenStreetMap contributors · https://www.openstreetmap.org/copyright';
/** ODbL 1.0, the license of the upstream OSM database (§1.0, §4.2(b)). */
export const ODBL_LICENSE_URL = 'https://opendatacommons.org/licenses/odbl/1-0/';
export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';
export const COORDINATE_TABLE_SCHEMA = 'noritsubushi.coordinate-table.v1';
const MAXIMUM_BYTES = 8 * 1024 * 1024;
const SHA256 = /^[a-f0-9]{64}$/;

export const COORDINATE_NOTICE = '本文件仅含车站经纬度坐标（WGS-84），由 OpenStreetMap 数据提取，'
  + `按 Open Data Commons Open Database License (ODbL) 1.0 提供：${ODBL_LICENSE_URL} 。署名：${ATTRIBUTION} 。`
  + '本文件即完整坐标表，可直接下载；不含任何用户乘车记录或账号数据。';

function finiteCoordinate(value, limit, path) {
  requireValue(typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit,
    'E_COORDINATE', path, 'Expected a finite WGS-84 coordinate');
  return value;
}

/** Extract the complete coordinate set of a reader payload before it is stripped. */
export function coordinateRowsOf(reader) {
  const stations = reader?.entities?.stations;
  if (!Array.isArray(stations) || stations.length === 0) {
    throw new Error('Reader payload has no station collection; cannot build a coordinate table');
  }
  const missing = [];
  const rows = [];
  for (const row of stations) {
    if (row.lat === undefined || row.lat === null || row.lng === undefined || row.lng === null) {
      missing.push(String(row.id));
      continue;
    }
    rows.push({ station_id: String(row.id),
      latitude: finiteCoordinate(Number(row.lat), 90, 'stations.latitude'),
      longitude: finiteCoordinate(Number(row.lng), 180, 'stations.longitude') });
  }
  requireValue(missing.length === 0, 'E_COORDINATE', 'stations',
    `Reader payload lacks coordinates for ${missing.length} station(s): ${missing.slice(0, 3).join(', ')}`);
  return rows;
}

/** Build the published coordinate table for one package. */
export function buildCoordinateTable(input) {
  object(input, 'coordinateTableInput');
  const rows = array(input.stations, 'coordinateTable.stations');
  return {
    schema_version: COORDINATE_TABLE_SCHEMA,
    snapshot_id: text(input.snapshotId, 'snapshotId'),
    coordinate_system: text(input.coordinateSystem, 'coordinateSystem'),
    provider: text(input.provider, 'provider'),
    attribution: text(input.attribution, 'attribution', 2000),
    license: {
      name: text(input.license?.name, 'license.name'),
      url: text(input.license?.url, 'license.url', 2000),
      copyright_url: text(input.license?.copyright_url ?? OSM_COPYRIGHT_URL, 'license.copyright_url', 2000),
    },
    notice: COORDINATE_NOTICE,
    stations: rows.map(row => ({
      station_id: String(row.station_id),
      latitude: finiteCoordinate(Number(row.latitude), 90, 'stations.latitude'),
      longitude: finiteCoordinate(Number(row.longitude), 180, 'stations.longitude'),
    })),
  };
}

/** Decode one published coordinate table. The digest is checked before parsing. */
export async function decodeCoordinateTable(input, expectedSha256) {
  text(input, 'coordinateTable', MAXIMUM_BYTES);
  requireValue(typeof expectedSha256 === 'string' && SHA256.test(expectedSha256) &&
    await sha256(input) === expectedSha256, 'E_CHECKSUM', 'coordinateTable', 'Coordinate table digest differs');
  const table = parseJson(input, 'coordinateTable', MAXIMUM_BYTES);
  fields(table, ['schema_version', 'snapshot_id', 'coordinate_system', 'provider', 'attribution', 'license',
    'notice', 'stations'], [], 'coordinateTable');
  requireValue(table.schema_version === COORDINATE_TABLE_SCHEMA, 'E_SCHEMA', 'coordinateTable.schema_version',
    'Unsupported coordinate table version');
  const snapshotId = text(table.snapshot_id, 'coordinateTable.snapshot_id');
  requireValue(table.coordinate_system === 'WGS-84', 'E_COORDINATE', 'coordinateTable.coordinate_system',
    'Expected WGS-84 coordinates');
  requireValue(table.provider === 'OpenStreetMap', 'E_COORDINATE', 'coordinateTable.provider',
    'Expected OpenStreetMap as the coordinate provider');
  requireValue(table.attribution === ATTRIBUTION, 'E_LICENSE', 'coordinateTable.attribution',
    'Unexpected attribution');
  const license = object(table.license, 'coordinateTable.license');
  fields(license, ['name', 'url', 'copyright_url'], [], 'coordinateTable.license');
  requireValue(license.name === 'ODbL-1.0' && license.url === ODBL_LICENSE_URL &&
    license.copyright_url === OSM_COPYRIGHT_URL, 'E_LICENSE', 'coordinateTable.license',
  'Coordinate table must carry the ODbL 1.0 URI and the OSM copyright URI');
  text(table.notice, 'coordinateTable.notice', 4000);
  requireValue(table.notice.includes(ODBL_LICENSE_URL) && table.notice.includes(ATTRIBUTION),
    'E_LICENSE', 'coordinateTable.notice', 'Coordinate table notice must retain the license URI and attribution');
  const rows = array(table.stations, 'coordinateTable.stations').map((row, index) => {
    fields(row, ['station_id', 'latitude', 'longitude'], [], `coordinateTable.stations[${index}]`);
    return {
      stationId: text(row.station_id, `coordinateTable.stations[${index}].station_id`),
      latitude: finiteCoordinate(row.latitude, 90, `coordinateTable.stations[${index}].latitude`),
      longitude: finiteCoordinate(row.longitude, 180, `coordinateTable.stations[${index}].longitude`),
    };
  });
  unique(rows, row => row.stationId, 'coordinateTable.stations');
  return independent({ snapshotId, attribution: ATTRIBUTION, licenseUrl: ODBL_LICENSE_URL, notice: table.notice,
    stations: rows });
}

/**
 * Merge a decoded coordinate table onto a network whose stations carry no
 * coordinates. The identity set must match exactly; a partial table is refused
 * instead of silently leaving stations unplottable.
 */
export function attachCoordinates(network, table, reference) {
  object(network, 'network');
  object(table, 'coordinateTable');
  requireValue(table.snapshotId === network.snapshotId, 'E_SOURCE_VERSION', 'coordinateTable.snapshot_id',
    'Coordinate table belongs to another snapshot');
  const tableIds = new Set(table.stations.map(row => row.stationId));
  const networkIds = new Set(network.stations.map(row => row.id));
  requireValue(tableIds.size === networkIds.size && [...networkIds].every(id => tableIds.has(id)),
    'E_COORDINATE', 'coordinateTable.stations',
    `Coordinate table does not cover exactly the published stations (${tableIds.size} vs ${networkIds.size})`);
  const byId = new Map(table.stations.map(row => [row.stationId, row]));
  const stations = network.stations.map(station => {
    const row = byId.get(station.id);
    return freeze({ ...station, latitude: row.latitude, longitude: row.longitude });
  });
  const declared = reference === undefined ? { url: null, sha256: null } : reference;
  return freeze({ ...network, stations: freeze(stations),
    coordinateTable: freeze({ url: declared.url ?? null, sha256: declared.sha256 ?? null,
      attribution: ATTRIBUTION, licenseUrl: ODBL_LICENSE_URL }) });
}

/** The published derivation entry, shared by both envelope decoders. */
export function derivedFile(derived, filename, fallback) {
  if (derived === undefined || derived === null) return fallback;
  object(derived, 'derived');
  const entry = derived[filename];
  return entry === undefined ? fallback : entry;
}

/**
 * Read the coordinate-asset reference declared by an envelope without trusting
 * it: the caller still has to fetch the file and let the decoders verify every
 * digest. Malformed declarations return null and surface later as a boundary
 * error rather than a crash in the loader.
 */
export function coordinateReferenceOf(envelopeText) {
  let envelope;
  try { envelope = JSON.parse(envelopeText); } catch { return null; }
  const derived = envelope?.derived;
  if (derived === null || typeof derived !== 'object' || Array.isArray(derived)) return null;
  const entry = derived.coordinates;
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return null;
  if (typeof entry.url !== 'string' || entry.url.trim().length === 0 ||
    typeof entry.sha256 !== 'string' || !SHA256.test(entry.sha256)) return null;
  return { url: entry.url, sha256: entry.sha256 };
}
