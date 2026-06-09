// lib/map/geo.ts
// ═══════════════════════════════════════════════════════════════════
// Map-app geospatial helpers. The dependency-free detection primitives
// live in lib/types/geo-detect (shared SSOT with the dataset sync); this
// module re-exports them and adds the GeoPoint base-type checks used by
// the "Add to map" filter.
// ═══════════════════════════════════════════════════════════════════

export * from '@/lib/types/geo-detect';

import { toCanonicalName } from '@/lib/types/base-types';

export interface GeoColumn {
  column_name: string;
  data_type?: string | null;
}

/** The first-class GeoPoint base type (after alias resolution). */
export function isGeoPointType(dataType?: string | null): boolean {
  return !!dataType && toCanonicalName(dataType) === 'GeoPoint';
}

/**
 * SCHEMA-level mappability: an object type can be added to the map iff it
 * has at least one property typed `GeoPoint`. Geo is a first-class type
 * assigned at sync time, so this is the single source of truth — no name
 * guessing. (extractGeo / typeHasCoordinates remain for value-level work.)
 */
export function typeHasGeoPoint(props: GeoColumn[]): boolean {
  return (props || []).some((p) => isGeoPointType(p.data_type));
}
