// lib/types/geo-detect.ts
// ═══════════════════════════════════════════════════════════════════
// Geospatial detection — dependency-free SSOT shared by the dataset sync
// (assigns the GeoPoint base type to geographic columns) and the Map app
// (filter + value extraction). Deliberately imports NOTHING so the type
// registry can use it without a cycle.
//
//   • detectGeoPointColumns(columns) — which columns of a sampled table
//     should be typed GeoPoint: a single column holding WKT/GeoJSON points
//     (or an explicitly geo-named coordinate-string column), OR a
//     latitude+longitude pair (name + numeric-range validated).
//   • extractGeo(properties) — pull a validated {lat,lng} from one object.
// ═══════════════════════════════════════════════════════════════════

// Column-name patterns (token-bounded: exact, `<pat>_…`, or `…_<pat>`).
export const LAT_PAT = ['latitude', 'lat_deg', 'lat', 'location_lat', 'geo_lat', 'geo_latitude', 'y_coord'];
export const LNG_PAT = ['longitude', 'lng_deg', 'lon_deg', 'lng', 'lon', 'location_lng', 'location_lon', 'geo_lng', 'geo_lon', 'geo_longitude', 'x_coord'];

// Explicit single-column geo field names (strict — no ambiguous
// 'location'/'position', which only count when their VALUES parse as coords).
export const COMBINED_COORD = ['coordinates', 'coords', 'latlng', 'latlon', 'geopoint', 'geo_point', 'geometry', 'geog', 'location', 'position'];

// Value-level combined patterns (extractGeo only, where values are parsed).
const COORD_PAT = ['coordinates', 'coords', 'coord', 'location', 'position', 'latlng', 'latlon'];

function tokenMatch(col: string, pat: string): boolean {
  const k = (col || '').toLowerCase();
  return k === pat || k.endsWith(`_${pat}`) || k.startsWith(`${pat}_`);
}

export function isLatName(col: string): boolean { return LAT_PAT.some((p) => tokenMatch(col, p)); }
export function isLngName(col: string): boolean { return LNG_PAT.some((p) => tokenMatch(col, p)); }

/**
 * A property name that holds (part of) a coordinate. Token-bounded, so
 * 'latency'/'composition' never match. Used to (a) accept a geo-named
 * [lng,lat] array value and (b) keep the map popups from echoing raw
 * coordinate columns as noise (single source for the HIDDEN_KEYS filters).
 */
export function isCoordinateKey(name: string): boolean {
  return isLatName(name) || isLngName(name) || COMBINED_COORD.some((p) => tokenMatch(name, p));
}

/**
 * SCHEMA-level (name only): a latitude AND a longitude column, or a single
 * explicit combined-coordinate column. Kept for callers that only have names.
 */
export function typeHasCoordinates(columnNames: string[]): boolean {
  const cols = (columnNames || []).filter(Boolean);
  if (cols.length === 0) return false;
  const hasLat = cols.some(isLatName);
  const hasLng = cols.some(isLngName);
  const hasCombined = cols.some((c) => COMBINED_COORD.some((p) => tokenMatch(c, p)));
  return (hasLat && hasLng) || hasCombined;
}

/** Parse a "lat,lng" or DMS ("40.7°N, 74.0°W") coordinate string. */
export function parseCoordString(s: string): { lat: number; lng: number } | null {
  if (!s || typeof s !== 'string') return null;
  const dms = s.match(/(-?\d+\.?\d*)\s*°?\s*([NSns])[\s,]+(-?\d+\.?\d*)\s*°?\s*([EWew])/);
  if (dms) {
    let lat = parseFloat(dms[1]);
    let lng = parseFloat(dms[3]);
    if (dms[2].toUpperCase() === 'S') lat = -lat;
    if (dms[4].toUpperCase() === 'W') lng = -lng;
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { lat, lng };
  }
  const plain = s.match(/(-?\d+\.?\d*)\s*[,;\s]+\s*(-?\d+\.?\d*)/);
  if (plain) {
    const a = parseFloat(plain[1]);
    const b = parseFloat(plain[2]);
    if (a >= -90 && a <= 90 && b >= -180 && b <= 180) return { lat: a, lng: b };
    if (b >= -90 && b <= 90 && a >= -180 && a <= 180) return { lat: b, lng: a };
  }
  return null;
}

function inLatLng(lat: number, lng: number): boolean {
  return !isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

const WKT_POINT_RE = /^point\s*\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)$/i;

/**
 * Coordinates from a single value that encodes a COMPLETE point: a GeoJSON
 * Point object, a WKT `POINT(lng lat)` string, or a geo-named `[lng,lat]`
 * array. Mirrors looksLikeGeoPointValue so a type the detector calls mappable
 * via a point column actually plots. The bare-array case demands a geo-named
 * column (isCoordinateKey) so a `[width,height]` pair is never mistaken for a
 * coordinate; object/WKT shapes are unambiguous and accepted by value alone.
 */
function coordsFromPointValue(v: unknown, name: string): { lat: number; lng: number } | null {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as any;
    if (typeof o.type === 'string' && o.type.toLowerCase() === 'point' && Array.isArray(o.coordinates)) {
      const lng = +o.coordinates[0], lat = +o.coordinates[1];
      return inLatLng(lat, lng) ? { lat, lng } : null;
    }
    return null;
  }
  if (typeof v === 'string') {
    const m = v.trim().match(WKT_POINT_RE);
    if (m) { const lng = +m[1], lat = +m[2]; return inLatLng(lat, lng) ? { lat, lng } : null; }
    return null;
  }
  if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number' && isCoordinateKey(name)) {
    const lng = v[0], lat = v[1];
    return inLatLng(lat, lng) ? { lat, lng } : null;
  }
  return null;
}

/** VALUE-level: extract a validated {lat,lng} from an object's properties. */
export function extractGeo(props: Record<string, any>): { lat: number; lng: number } | null {
  const keys = Object.keys(props || {});
  let lat: number | null = null;
  let lng: number | null = null;
  for (const key of keys) {
    const lower = key.toLowerCase();
    if (lat === null) {
      for (const p of LAT_PAT) {
        if (lower === p || lower.endsWith(`_${p}`) || lower.startsWith(`${p}_`)) {
          const v = parseFloat(String(props[key]));
          if (!isNaN(v) && v >= -90 && v <= 90) { lat = v; break; }
        }
      }
    }
    if (lng === null) {
      for (const p of LNG_PAT) {
        if (lower === p || lower.endsWith(`_${p}`) || lower.startsWith(`${p}_`)) {
          const v = parseFloat(String(props[key]));
          if (!isNaN(v) && v >= -180 && v <= 180) { lng = v; break; }
        }
      }
    }
  }
  if (lat !== null && lng !== null) return { lat, lng };
  // Single-value point encodings (GeoJSON Point object, WKT string, geo-named
  // [lng,lat] array) — keeps the plotter in lock-step with the detector.
  for (const key of keys) {
    const r = coordsFromPointValue(props[key], key);
    if (r) return r;
  }
  for (const key of keys) {
    // Token-bounded (not substring `includes`) so 'composition'/'allocation'
    // can't masquerade as a 'position'/'location' coordinate column.
    for (const p of COORD_PAT) {
      if (tokenMatch(key, p)) {
        const r = parseCoordString(String(props[key]));
        if (r) return r;
      }
    }
  }
  for (const key of keys) {
    const val = props[key];
    if (typeof val === 'string' && val.match(/\d+\.?\d*°?\s*[NSEWnsew]/)) {
      const r = parseCoordString(val);
      if (r) return r;
    }
  }
  return null;
}

// ── Sync-time column detection ────────────────────────────────────

const WKT_POINT = /^point\s*\(\s*-?\d+(\.\d+)?\s+-?\d+(\.\d+)?\s*\)$/i;

/** A single value that unambiguously encodes a geographic point. */
export function looksLikeGeoPointValue(v: unknown): boolean {
  if (v == null) return false;
  if (typeof v === 'object') {
    if (Array.isArray(v)) {
      // [lng, lat] numeric pair
      return v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number'
        && Math.abs(v[1]) <= 90 && Math.abs(v[0]) <= 180;
    }
    const o = v as any;
    return typeof o.type === 'string' && o.type.toLowerCase() === 'point' && Array.isArray(o.coordinates);
  }
  if (typeof v === 'string') {
    const s = v.trim();
    if (WKT_POINT.test(s)) return true;
    if (/"type"\s*:\s*"point"/i.test(s) && /"coordinates"/i.test(s)) return true;
  }
  return false;
}

function liveValues(values: unknown[]): unknown[] {
  return (values || []).filter((v) => v !== null && v !== undefined && v !== '');
}

function hitRatio(values: unknown[], pred: (v: unknown) => boolean): number {
  const nn = liveValues(values);
  if (nn.length === 0) return 0;
  return nn.filter(pred).length / nn.length;
}

function numericInRange(values: unknown[], min: number, max: number): boolean {
  const nn = liveValues(values);
  if (nn.length === 0) return false;
  let ok = 0;
  let anyNumber = false;
  for (const v of nn) {
    const n = typeof v === 'number' ? v : parseFloat(String(v));
    if (!isNaN(n)) { anyNumber = true; if (n >= min && n <= max) ok++; }
  }
  return anyNumber && ok / nn.length >= 0.95;
}

export interface ColumnSample {
  name: string;
  values: unknown[];
}

/**
 * Single columns that legitimately hold a COMPLETE point and should be typed
 * `GeoPoint` at sync time: an unambiguous geo encoding (WKT / GeoJSON Point /
 * [lng,lat]), or an explicitly geo-named column whose values parse as coords.
 *
 * NB: a latitude/longitude PAIR is deliberately NOT handled here — each axis
 * is a single number, so it stays Decimal. The pair is detected separately
 * (findGeoColumnCandidates + AI confirmation) and recorded as a geo mapping
 * (roles), never by re-typing the scalar columns.
 */
export function detectGeoPointColumns(cols: ColumnSample[]): Set<string> {
  const geo = new Set<string>();
  for (const c of cols) {
    if (hitRatio(c.values, looksLikeGeoPointValue) >= 0.8) {
      geo.add(c.name);
    } else if (
      COMBINED_COORD.some((p) => tokenMatch(c.name, p)) &&
      hitRatio(c.values, (v) => !!parseCoordString(String(v))) >= 0.8
    ) {
      geo.add(c.name);
    }
  }
  return geo;
}

function asNumber(v: unknown): number | null {
  if (typeof v === 'number') return isNaN(v) ? null : v;
  const n = parseFloat(String(v));
  return isNaN(n) ? null : n;
}

// Fraction of numeric values that carry a fractional part — coordinates do,
// integer ids/counts don't, so this cheaply excludes non-coordinate numbers.
function floatFraction(values: unknown[]): number {
  const nn = liveValues(values);
  let nums = 0;
  let floats = 0;
  for (const v of nn) {
    const n = asNumber(v);
    if (n !== null) { nums++; if (!Number.isInteger(n)) floats++; }
  }
  return nums === 0 ? 0 : floats / nums;
}

export interface GeoValueFacts {
  /** Single columns whose VALUES are full geo points (WKT/GeoJSON/[lng,lat]). */
  pointColumns: string[];
  /** Float-ish numeric columns whose values sit within latitude range. */
  latRangeColumns: string[];
  /** Float-ish numeric columns whose values sit within longitude range. */
  lngRangeColumns: string[];
}

/**
 * VALUE-based, language-agnostic candidate facts — relies on the data, never
 * the column name. These narrow + GROUND the AI confirmation step: the LLM
 * picks the lat/lng pairing (in any language), but can only choose columns
 * the values actually support.
 */
export function findGeoColumnCandidates(cols: ColumnSample[]): GeoValueFacts {
  const pointColumns = cols
    .filter((c) => hitRatio(c.values, looksLikeGeoPointValue) >= 0.8)
    .map((c) => c.name);
  const floatish = (c: ColumnSample) => floatFraction(c.values) >= 0.3;
  const latRangeColumns = cols.filter((c) => floatish(c) && numericInRange(c.values, -90, 90)).map((c) => c.name);
  const lngRangeColumns = cols.filter((c) => floatish(c) && numericInRange(c.values, -180, 180)).map((c) => c.name);
  return { pointColumns, latRangeColumns, lngRangeColumns };
}
