// ═══════════════════════════════════════════════════════════════════
// lib/types/geo-detect.test.ts
//
// Locks in the value-grounded geo detection SSOT (the single parser that
// gates /api/map/geo-detect AND plots every pin in useMapData /
// MapDataLayer). Every case here is a behavior the Map app's robustness
// depends on; if extractGeo / parseCoordString / findGeoColumnCandidates
// drift, a pin lands in the wrong place or a non-geo type leaks onto the
// "Add to map" picker.
//
// Design invariants under test:
//   · detection is VALUE-grounded, never NAME-only (location="Warehouse A")
//   · coordinate ranges hold at every parse site (lat ±90, lng ±180)
//   · the AI candidate facts only flag float-ish in-range numeric columns
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  extractGeo,
  parseCoordString,
  isLatName,
  isLngName,
  typeHasCoordinates,
  looksLikeGeoPointValue,
  findGeoColumnCandidates,
  detectGeoPointColumns,
  type ColumnSample,
} from './geo-detect';

// ════════════════════════════════════════════════════════════════════
// extractGeo — TRUE grounding (real coordinates must plot)
// ════════════════════════════════════════════════════════════════════

describe('extractGeo — yields coords for genuine geo data', () => {
  it('lat/lng numeric columns', () => {
    expect(extractGeo({ latitude: 40.7128, longitude: -74.006 })).toEqual({ lat: 40.7128, lng: -74.006 });
  });

  it('lat/lng as numeric strings (objects_resolved stores JSON; numbers may arrive stringified)', () => {
    expect(extractGeo({ lat: '40.7128', lng: '-74.006' })).toEqual({ lat: 40.7128, lng: -74.006 });
  });

  it('token-bounded names only (geo_lat / y_coord / x_coord)', () => {
    expect(extractGeo({ geo_lat: 51.5, geo_lng: -0.12 })).toEqual({ lat: 51.5, lng: -0.12 });
    expect(extractGeo({ y_coord: 48.85, x_coord: 2.35 })).toEqual({ lat: 48.85, lng: 2.35 });
  });

  it('combined "lat,lng" string in an explicitly geo-named column', () => {
    expect(extractGeo({ coordinates: '40.7128, -74.006' })).toEqual({ lat: 40.7128, lng: -74.006 });
  });

  it('DMS string anywhere (last fallback branch, no geo-named column)', () => {
    expect(extractGeo({ where: '40.7128° N, 74.0060° W' })).toEqual({ lat: 40.7128, lng: -74.006 });
  });
});

// ════════════════════════════════════════════════════════════════════
// extractGeo — FALSE grounding (the false-positive class the name-only
// shortcut was REMOVED to avoid must stay rejected)
// ════════════════════════════════════════════════════════════════════

describe('extractGeo — rejects non-geo data even with geo-suggestive names', () => {
  it('location="Warehouse A" is NOT geo (the canonical regression)', () => {
    expect(extractGeo({ location: 'Warehouse A' })).toBeNull();
  });

  it('position="Aisle 12, Bay 34" is NOT geo (non-numeric token splits the pair)', () => {
    // The plain "lat,lng" regex requires the two numbers adjacent (only
    // separators between); "Bay" between them must defeat the match.
    expect(extractGeo({ position: 'Aisle 12, Bay 34' })).toBeNull();
  });

  it('a lat column whose value is out of [-90,90] is rejected (not clamped)', () => {
    expect(extractGeo({ latitude: 123.4, longitude: 10 })).toBeNull();
  });

  it('a lng column whose value is out of [-180,180] is rejected', () => {
    expect(extractGeo({ latitude: 10, longitude: 999 })).toBeNull();
  });

  it('NaN / non-numeric lat value is rejected', () => {
    expect(extractGeo({ latitude: 'north', longitude: 'east' })).toBeNull();
  });

  it('empty / missing properties → null (never throws on null input)', () => {
    expect(extractGeo({})).toBeNull();
    // @ts-expect-error — runtime null guard
    expect(extractGeo(null)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// KNOWN FALSE-POSITIVE GAP — documents current behavior so a future fix
// flips these expectations deliberately rather than silently.
//   (See finding tests-swap and tests-bare-pair.)
// ════════════════════════════════════════════════════════════════════

describe('extractGeo — bare-number-pair gaps (CURRENT behavior, candidate for hardening)', () => {
  it('"5, 9" (Section 5 / Shelf 9 rendered bare) is accepted as a point today', () => {
    // Both numbers fall in lat range; nothing distinguishes them from coords.
    // Locked so a future tightening (require a geo-named column for the plain
    // branch, or demand a fractional part) is a conscious change.
    expect(extractGeo({ coordinates: '5, 9' })).toEqual({ lat: 5, lng: 9 });
  });

  it('plain branch SILENTLY SWAPS "120.5, 45.6" (first num out of lat range)', () => {
    // A user writing "lng, lat" gets reordered to lat=45.6,lng=120.5. This is
    // intentional leniency but means order is data-dependent — pin still lands
    // in-range, so it is a placement choice, not an out-of-bounds bug.
    expect(parseCoordString('120.5, 45.6')).toEqual({ lat: 45.6, lng: 120.5 });
  });
});

// ════════════════════════════════════════════════════════════════════
// extractGeo — single-value point shapes (GeoJSON / WKT / geo-named array).
// 'mappable' (detector) must imply 'plottable' (this parser).
// ════════════════════════════════════════════════════════════════════

describe('extractGeo — single-value point encodings', () => {
  it('parses a GeoJSON Point object ([lng,lat] convention)', () => {
    expect(extractGeo({ geom: { type: 'Point', coordinates: [-74.006, 40.7128] } }))
      .toEqual({ lat: 40.7128, lng: -74.006 });
  });

  it('parses a WKT POINT string in ANY column name (PostGIS geometry/geom/the_geom)', () => {
    expect(extractGeo({ the_geom: 'POINT(-74.006 40.7128)' })).toEqual({ lat: 40.7128, lng: -74.006 });
  });

  it('parses a [lng,lat] array ONLY in a geo-named column', () => {
    expect(extractGeo({ location: [-74.006, 40.7128] })).toEqual({ lat: 40.7128, lng: -74.006 });
  });

  it('does NOT treat a non-geo [num,num] array as a point (size=[w,h])', () => {
    expect(extractGeo({ size: [5, 9] })).toBeNull();
  });

  it('rejects out-of-range GeoJSON / array points (range holds at the parse site)', () => {
    expect(extractGeo({ geom: { type: 'Point', coordinates: [200, 40] } })).toBeNull();
    expect(extractGeo({ location: [10, 200] })).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// extractGeo — combined-coord names are TOKEN-bounded, not substring.
// 'composition'/'allocation' must not masquerade as 'position'/'location'.
// ════════════════════════════════════════════════════════════════════

describe('extractGeo — token-bounded coordinate names', () => {
  it('a name merely CONTAINING a coord token is not a coordinate column', () => {
    expect(extractGeo({ composition: '5, 9' })).toBeNull();       // 'position' substring
    expect(extractGeo({ allocation: '40.7, -74' })).toBeNull();   // 'location' substring
  });

  it('an exact / token-bounded coord name still parses', () => {
    expect(extractGeo({ coordinates: '40.7, -74' })).toEqual({ lat: 40.7, lng: -74 });
    expect(extractGeo({ geo_location: '40.7, -74' })).toEqual({ lat: 40.7, lng: -74 });
  });
});

// ════════════════════════════════════════════════════════════════════
// parseCoordString — range validation at the parse site
// ════════════════════════════════════════════════════════════════════

describe('parseCoordString — DMS + plain + range bounds', () => {
  it('DMS south/west negate', () => {
    expect(parseCoordString('33.8688° S, 151.2093° E')).toEqual({ lat: -33.8688, lng: 151.2093 });
  });

  it('both axes out of range → null (never escapes to a <Marker>)', () => {
    expect(parseCoordString('500, 500')).toBeNull();
  });

  it('non-string / empty input → null', () => {
    expect(parseCoordString('')).toBeNull();
    // @ts-expect-error — runtime guard
    expect(parseCoordString(42)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// Name helpers (token-bounded; never substring-match "rating" → "lat")
// ════════════════════════════════════════════════════════════════════

describe('isLatName / isLngName — token-bounded', () => {
  it('matches exact / suffixed / prefixed tokens', () => {
    expect(isLatName('lat')).toBe(true);
    expect(isLatName('geo_lat')).toBe(true);
    expect(isLatName('lat_deg')).toBe(true);
    expect(isLngName('lon')).toBe(true);
    expect(isLngName('location_lng')).toBe(true);
  });

  it('does NOT match names that merely CONTAIN a token', () => {
    expect(isLatName('latency_ms')).toBe(false);   // 'lat' is a substring, not a token
    expect(isLatName('plate_id')).toBe(false);
    expect(isLngName('long_description')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// typeHasCoordinates — name-only; must stay OUT of the map decision
// ════════════════════════════════════════════════════════════════════

describe('typeHasCoordinates — pure name-trust (NOT wired into mappability)', () => {
  it('returns true on a name pair (this is exactly why it must not gate the map)', () => {
    // Documents the foot-gun: this would call a "location"-named text column
    // mappable. The /api/map/geo-detect route must never call this.
    expect(typeHasCoordinates(['location'])).toBe(true);
    expect(typeHasCoordinates(['latitude', 'longitude'])).toBe(true);
  });

  it('returns false with no geo-named columns', () => {
    expect(typeHasCoordinates(['name', 'sku', 'price'])).toBe(false);
    expect(typeHasCoordinates([])).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// looksLikeGeoPointValue — unambiguous single-value encodings
// ════════════════════════════════════════════════════════════════════

describe('looksLikeGeoPointValue', () => {
  it('accepts WKT, GeoJSON Point, and in-range [lng,lat] arrays', () => {
    expect(looksLikeGeoPointValue('POINT(-74.006 40.7128)')).toBe(true);
    expect(looksLikeGeoPointValue({ type: 'Point', coordinates: [-74, 40] })).toBe(true);
    expect(looksLikeGeoPointValue([-74, 40])).toBe(true);
  });

  it('rejects an out-of-range [lng,lat] array (lng>180)', () => {
    expect(looksLikeGeoPointValue([200, 40])).toBe(false);
  });

  it('rejects plain strings and nullish', () => {
    expect(looksLikeGeoPointValue('Warehouse A')).toBe(false);
    expect(looksLikeGeoPointValue(null)).toBe(false);
    expect(looksLikeGeoPointValue(undefined)).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// findGeoColumnCandidates — value FACTS that GROUND the AI step.
// These must over-include float-ish in-range numerics (that's the design)
// AND must NOT flag integer-id columns. The known disagreement with the
// deterministic plotter is documented.
// ════════════════════════════════════════════════════════════════════

describe('findGeoColumnCandidates — value facts', () => {
  const col = (name: string, values: unknown[]): ColumnSample => ({ name, values });

  it('flags float-ish in-range columns as lat/lng candidates', () => {
    const facts = findGeoColumnCandidates([
      col('breddegrad', [40.71, 51.50, -33.86]),
      col('lengdegrad', [-74.0, -0.12, 151.2]),
    ]);
    expect(facts.latRangeColumns).toContain('breddegrad');
    expect(facts.lngRangeColumns).toContain('lengdegrad');
  });

  it('does NOT flag integer-id columns (floatFraction < 0.3)', () => {
    const facts = findGeoColumnCandidates([col('user_id', [1, 2, 3, 4, 5])]);
    expect(facts.latRangeColumns).not.toContain('user_id');
    expect(facts.lngRangeColumns).not.toContain('user_id');
  });

  it('DOCUMENTS the over-inclusion: a 0–5 float rating reads as a lat candidate', () => {
    // This is the AI-vs-plotter disagreement seed: detection can call a type
    // mappable from two unrelated float columns, then extractGeo (name-gated)
    // finds nothing and the map plots zero pins. Locked to make any future
    // disambiguation (e.g. requiring a name signal too) a deliberate change.
    const facts = findGeoColumnCandidates([
      col('rating', [4.5, 3.2, 1.8, 4.9]),
      col('discount_pct', [0.15, 0.42, 0.07, 0.33]),
    ]);
    expect(facts.latRangeColumns).toContain('rating');
    expect(facts.lngRangeColumns).toContain('discount_pct');
  });

  it('detects single-column point values (WKT/GeoJSON ≥0.8 hit ratio)', () => {
    const facts = findGeoColumnCandidates([
      col('geom', ['POINT(-74 40)', 'POINT(-0.1 51.5)', 'POINT(2.3 48.8)']),
    ]);
    expect(facts.pointColumns).toContain('geom');
  });
});

// ════════════════════════════════════════════════════════════════════
// detectGeoPointColumns — sync-time GeoPoint typing
// ════════════════════════════════════════════════════════════════════

describe('detectGeoPointColumns', () => {
  const col = (name: string, values: unknown[]): ColumnSample => ({ name, values });

  it('types a column of WKT points as GeoPoint', () => {
    const geo = detectGeoPointColumns([col('geom', ['POINT(-74 40)', 'POINT(-0.1 51.5)'])]);
    expect(geo.has('geom')).toBe(true);
  });

  it('does NOT type a lat/lng numeric PAIR (each axis stays Decimal)', () => {
    const geo = detectGeoPointColumns([
      col('latitude', [40.7, 51.5]),
      col('longitude', [-74.0, -0.1]),
    ]);
    expect(geo.has('latitude')).toBe(false);
    expect(geo.has('longitude')).toBe(false);
  });
});
