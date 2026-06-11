// lib/pipelines/compilers/geo.ts
// ═══════════════════════════════════════════════════════════════════
// Geospatial transforms — all rely on PostGIS being installed in the
// workspace database. If it isn't, the user gets a runtime error like
//   `function st_distance(geography, geography) does not exist`
// — surfaced verbatim from the run endpoint.
//
// Convention: anything that needs Earth-curvature-aware measurements
// (Area / Perimeter / Buffer / Distance) casts to `::geography`. Pure
// shape ops (centroid / envelope / contains / intersects / union /
// intersection) stay as `::geometry` for speed.
// ═══════════════════════════════════════════════════════════════════

import {
  addColumnStep,
  buildLenientGuard,
  CompiledStep,
  CompileFn,
  quoteIdent,
  requireColumn,
  requireNumber,
  requireString,
} from './_helpers';

const compileDistanceBetweenPoints: CompileFn = (state, inputRef, inputSchema) => {
  const left   = requireString(state.params.left,   'Distance: Point A');
  const right  = requireString(state.params.right,  'Distance: Point B');
  const unit   = String(state.params.unit ?? 'Meters');
  const output = requireString(state.params.output, 'Distance: output');
  requireColumn(inputSchema, left,  'Distance Point A');
  requireColumn(inputSchema, right, 'Distance Point B');

  // ST_Distance with geography returns metres. Divide for km / miles.
  const divisor = unit === 'Kilometers' ? 1000 : unit === 'Miles' ? 1609.344 : 1;
  const inner = `ST_Distance(${quoteIdent(left)}::geography, ${quoteIdent(right)}::geography)`;
  const expr = divisor === 1 ? inner : `(${inner} / ${divisor})`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Decimal');
};

const compileWithinPolygon: CompileFn = (state, inputRef, inputSchema) => {
  const point   = requireString(state.params.point,   'Within polygon: point');
  const polygon = requireString(state.params.polygon, 'Within polygon: polygon');
  const output  = String(state.params.output ?? 'within_polygon');
  requireColumn(inputSchema, point,   'Within polygon point');
  requireColumn(inputSchema, polygon, 'Within polygon polygon');
  return addColumnStep(
    inputRef, inputSchema,
    `ST_Within(${quoteIdent(point)}::geometry, ${quoteIdent(polygon)}::geometry)`,
    output, 'Boolean',
  );
};

const compileGeohashFromPoint: CompileFn = (state, inputRef, inputSchema) => {
  const point     = requireString(state.params.point, 'Geohash: point');
  const precision = requireNumber(state.params.precision ?? 6, 'Geohash: precision');
  const output    = String(state.params.output ?? '{col}_geohash').replace(/\{col\}/g, point);
  requireColumn(inputSchema, point, 'Geohash point');
  return addColumnStep(
    inputRef, inputSchema,
    `ST_GeoHash(${quoteIdent(point)}::geometry, ${Math.floor(precision)})`,
    output, 'String',
  );
};

// ── Q.Geospatial Phase A — foundational creation + measurement ──────

const compileCreateGeoPoint: CompileFn = (state, inputRef, inputSchema) => {
  const lat    = requireString(state.params.lat,    'Create GeoPoint: lat');
  const lng    = requireString(state.params.lng,    'Create GeoPoint: lng');
  const output = requireString(state.params.output, 'Create GeoPoint: output');
  requireColumn(inputSchema, lat, 'Create GeoPoint lat');
  requireColumn(inputSchema, lng, 'Create GeoPoint lng');
  // ST_MakePoint signature is (lng, lat) — opposite of the spec field
  // order. We expose lat/lng in the UI because that's how humans
  // think; the swap happens here.
  const expr = `ST_SetSRID(ST_MakePoint(${quoteIdent(lng)}, ${quoteIdent(lat)}), 4326)`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'GeoPoint');
};

const compileArea: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Area: column');
  const output = String(state.params.output ?? '{col}_area_m2').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Area');
  // ::geography → square metres on a spheroid, which is what users
  // mean when they say "area" of a real-world polygon.
  return addColumnStep(
    inputRef, inputSchema,
    `ST_Area(${quoteIdent(column)}::geography)`,
    output, 'Decimal',
  );
};

const compilePerimeter: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Perimeter: column');
  const output = String(state.params.output ?? '{col}_perimeter_m').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Perimeter');
  return addColumnStep(
    inputRef, inputSchema,
    `ST_Perimeter(${quoteIdent(column)}::geography)`,
    output, 'Decimal',
  );
};

const compileGeometryCentroid: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Geometry centroid: column');
  const output = String(state.params.output ?? '{col}_centroid').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Geometry centroid');
  return addColumnStep(
    inputRef, inputSchema,
    `ST_Centroid(${quoteIdent(column)}::geometry)`,
    output, 'GeoPoint',
  );
};

// ── Q.Geospatial Phase B — distance / direction ─────────────────────

const compileCalculateDestinationPoint: CompileFn = (state, inputRef, inputSchema) => {
  const point    = requireString(state.params.point,    'Calculate destination point: point');
  const bearing  = requireNumber(state.params.bearing,  'Calculate destination point: bearing');
  const distance = requireNumber(state.params.distance, 'Calculate destination point: distance');
  const output   = requireString(state.params.output,   'Calculate destination point: output');
  requireColumn(inputSchema, point, 'Calculate destination point');
  // ST_Project expects bearing in radians; UI exposes degrees.
  const bearingRad = (bearing * Math.PI) / 180;
  return addColumnStep(
    inputRef, inputSchema,
    `ST_Project(${quoteIdent(point)}::geography, ${distance}, ${bearingRad})::geometry`,
    output, 'GeoPoint',
  );
};

const compileGetBearing: CompileFn = (state, inputRef, inputSchema): CompiledStep => {
  const left   = requireString(state.params.left,   'Get bearing: start point');
  const right  = requireString(state.params.right,  'Get bearing: end point');
  const output = requireString(state.params.output, 'Get bearing: output');
  requireColumn(inputSchema, left,  'Get bearing start');
  requireColumn(inputSchema, right, 'Get bearing end');
  // Phase 4 — `ST_Azimuth` throws on identical points. We always
  // wrap with `ST_Equals` so duplicates yield NULL instead of
  // aborting the run; the audit gap was a real production hazard
  // (any data with two identical coordinates would crash).
  const lRef = quoteIdent(left);
  const rRef = quoteIdent(right);
  // ST_Azimuth returns radians; convert to degrees for ergonomic
  // outputs. Wrap in MOD(..., 360) to normalise the [0, 360) range.
  // Phase F4 — compute on ::geography, NOT ::geometry. ST_Azimuth on a
  // planar geometry measures the angle in raw lon/lat degree space,
  // where the east-west axis is compressed by cos(latitude) — so the
  // "compass bearing" the card promises was systematically wrong away
  // from the equator. The geography form gives the true great-circle
  // initial bearing. (geography ST_Azimuth still throws on coincident
  // points, so the identical-point guard below stays.)
  const strictExpr =
    `MOD(degrees(ST_Azimuth(${lRef}::geography, ${rRef}::geography)) + 360, 360)`;
  const safeGuard = `NOT ST_Equals(${lRef}::geometry, ${rRef}::geometry)`;
  const { expr, fallback } = buildLenientGuard({
    column: left,
    safeGuard,
    strictExpr,
    fallbackExpr: 'NULL',
    failPredicate:
      `ST_Equals(${lRef}::geometry, ${rRef}::geometry) AND ${lRef} IS NOT NULL AND ${rRef} IS NOT NULL`,
  });
  const step = addColumnStep(inputRef, inputSchema, expr, output, 'Decimal');
  return { ...step, runtimeFallbacks: [fallback] };
};

const compileGeometryShortestDistance: CompileFn = (state, inputRef, inputSchema) => {
  const left   = requireString(state.params.left,   'Geometry shortest distance: left');
  const right  = requireString(state.params.right,  'Geometry shortest distance: right');
  const unit   = String(state.params.unit ?? 'Meters');
  const output = requireString(state.params.output, 'Geometry shortest distance: output');
  requireColumn(inputSchema, left,  'Geometry shortest distance left');
  requireColumn(inputSchema, right, 'Geometry shortest distance right');
  const divisor = unit === 'Kilometers' ? 1000 : unit === 'Miles' ? 1609.344 : 1;
  const inner = `ST_Distance(${quoteIdent(left)}::geography, ${quoteIdent(right)}::geography)`;
  const expr = divisor === 1 ? inner : `(${inner} / ${divisor})`;
  return addColumnStep(inputRef, inputSchema, expr, output, 'Decimal');
};

// ── Q.Geospatial Phase C — predicates + buffer ──────────────────────

const compileGeometryContains: CompileFn = (state, inputRef, inputSchema) => {
  const left   = requireString(state.params.left,   'Geometry contains: container');
  const right  = requireString(state.params.right,  'Geometry contains: inner');
  const output = requireString(state.params.output, 'Geometry contains: output');
  requireColumn(inputSchema, left,  'Geometry contains container');
  requireColumn(inputSchema, right, 'Geometry contains inner');
  return addColumnStep(
    inputRef, inputSchema,
    `ST_Contains(${quoteIdent(left)}::geometry, ${quoteIdent(right)}::geometry)`,
    output, 'Boolean',
  );
};

const compileGeometriesHaveIntersection: CompileFn = (state, inputRef, inputSchema) => {
  const left   = requireString(state.params.left,   'Geometries have intersection: left');
  const right  = requireString(state.params.right,  'Geometries have intersection: right');
  const output = requireString(state.params.output, 'Geometries have intersection: output');
  requireColumn(inputSchema, left,  'Geometries have intersection left');
  requireColumn(inputSchema, right, 'Geometries have intersection right');
  return addColumnStep(
    inputRef, inputSchema,
    `ST_Intersects(${quoteIdent(left)}::geometry, ${quoteIdent(right)}::geometry)`,
    output, 'Boolean',
  );
};

const compileGeometryBuffer: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Geometry buffer: column');
  const radius = requireNumber(state.params.radius, 'Geometry buffer: radius');
  if (radius <= 0) throw new Error('Geometry buffer: radius must be positive');
  const output = String(state.params.output ?? '{col}_buffer').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Geometry buffer');
  // Buffer on geography uses true Earth-distance metres; cast back to
  // geometry so downstream geometry ops keep working.
  return addColumnStep(
    inputRef, inputSchema,
    `ST_Buffer(${quoteIdent(column)}::geography, ${radius})::geometry`,
    output, 'Geometry',
  );
};

// ── Q.Geospatial Phase D — combine + envelope ───────────────────────

const compileGeometryUnion: CompileFn = (state, inputRef, inputSchema) => {
  const left   = requireString(state.params.left,   'Geometry union: left');
  const right  = requireString(state.params.right,  'Geometry union: right');
  const output = requireString(state.params.output, 'Geometry union: output');
  requireColumn(inputSchema, left,  'Geometry union left');
  requireColumn(inputSchema, right, 'Geometry union right');
  return addColumnStep(
    inputRef, inputSchema,
    `ST_Union(${quoteIdent(left)}::geometry, ${quoteIdent(right)}::geometry)`,
    output, 'Geometry',
  );
};

const compileGeometryIntersection: CompileFn = (state, inputRef, inputSchema) => {
  const left   = requireString(state.params.left,   'Geometry intersection: left');
  const right  = requireString(state.params.right,  'Geometry intersection: right');
  const output = requireString(state.params.output, 'Geometry intersection: output');
  requireColumn(inputSchema, left,  'Geometry intersection left');
  requireColumn(inputSchema, right, 'Geometry intersection right');
  return addColumnStep(
    inputRef, inputSchema,
    `ST_Intersection(${quoteIdent(left)}::geometry, ${quoteIdent(right)}::geometry)`,
    output, 'Geometry',
  );
};

const compileGetGeometryEnvelope: CompileFn = (state, inputRef, inputSchema) => {
  const column = requireString(state.params.column, 'Get geometry envelope: column');
  const output = String(state.params.output ?? '{col}_envelope').replace(/\{col\}/g, column);
  requireColumn(inputSchema, column, 'Get geometry envelope');
  return addColumnStep(
    inputRef, inputSchema,
    `ST_Envelope(${quoteIdent(column)}::geometry)`,
    output, 'Geometry',
  );
};

export const GEO_COMPILERS = {
  'Distance between points': compileDistanceBetweenPoints,
  'Within polygon':          compileWithinPolygon,
  'Geohash from point':      compileGeohashFromPoint,
  // Q.Geospatial — Phase A
  'Create GeoPoint':                compileCreateGeoPoint,
  'Area':                           compileArea,
  'Perimeter':                      compilePerimeter,
  'Geometry centroid':              compileGeometryCentroid,
  // Q.Geospatial — Phase B
  'Calculate destination point':    compileCalculateDestinationPoint,
  'Get bearing':                    compileGetBearing,
  'Geometry shortest distance':     compileGeometryShortestDistance,
  // Q.Geospatial — Phase C
  'Geometry contains':              compileGeometryContains,
  'Geometries have intersection':   compileGeometriesHaveIntersection,
  'Geometry buffer':                compileGeometryBuffer,
  // Q.Geospatial — Phase D
  'Geometry union':                 compileGeometryUnion,
  'Geometry intersection':          compileGeometryIntersection,
  'Get geometry envelope':          compileGetGeometryEnvelope,
} as const;
