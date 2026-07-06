// ═══════════════════════════════════════════════════════════════════
// lib/warehouse/qualified-name.ts
//
// Warehouse qualified-name addressing — the shared helper behind every
// building block that addresses data by its Warehouse coordinate
// `catalog.schema.table`.
//
// Extracted from `app/api/sql-editor/execute/route.ts:buildCatalog` — the
// SQL console was the first block to address by qualified name (it registers
// the qualified key `catalog.schema.table` so `FROM "main.default.a"`
// resolves through the same machinery as a bare name). Every subsequent
// block reuses this so the derivation lives in ONE place.
//
// The `datasetId` stays the facade key (`loadItemForConsumption({ datasetId })`);
// the qualified name is the ADDRESSING / DISPLAY layer on top of it.
// ═══════════════════════════════════════════════════════════════════

// PostgREST types a to-one embed (`schemas(name, catalogs(name))`) as an
// object, but the generated Supabase types can widen it to an array. Accept
// both shapes so callers don't each have to normalize.
type Nested<T> = T | T[] | null | undefined;

/** The joined shape a caller must `.select(...)` to derive a coordinate:
 *  `schemas(name, catalogs(name))`. */
export interface QualifiedNameJoin {
  schemas?: Nested<{ name: string; catalogs?: Nested<{ name: string }> }>;
}

function firstOf<T>(rel: Nested<T>): T | undefined {
  return Array.isArray(rel) ? rel[0] : rel ?? undefined;
}

export interface WarehouseCoordinate {
  catalog: string;
  schema: string;
  /** `catalog.schema` — the coordinate prefix (matches the `projectName`
   *  slot of the legacy selection contracts). */
  prefix: string;
}

/**
 * Resolve a dataset's Warehouse coordinate from its joined
 * `schemas(name, catalogs(name))` relation. Returns null when the dataset
 * isn't placed in the catalog hierarchy yet (no schema / catalog).
 */
export function datasetCoordinate(row: QualifiedNameJoin): WarehouseCoordinate | null {
  const sch = firstOf(row.schemas);
  const schema = sch?.name;
  const catalog = firstOf(sch?.catalogs)?.name;
  if (!catalog || !schema) return null;
  return { catalog, schema, prefix: `${catalog}.${schema}` };
}

/**
 * `catalog.schema.table` for a dataset row. `table` defaults to the dataset's
 * `name`; pass `display_name` to build the display-name variant. Returns null
 * when the dataset has no Warehouse coordinate.
 */
export function qualifiedName(
  row: QualifiedNameJoin & { name: string },
  table: string = row.name,
): string | null {
  const coord = datasetCoordinate(row);
  return coord ? `${coord.prefix}.${table}` : null;
}

/**
 * Parse a `catalog.schema.table` string into its parts. Tolerant of
 * surrounding double-quotes / whitespace (the SQL console writes the FQN as a
 * single quoted identifier). Returns null unless there are exactly three
 * non-empty dot-separated segments.
 *
 * CAVEAT: splits naively on `.`, so a table name that itself contains a dot
 * won't round-trip. For NAME→datasetId resolution against arbitrary names,
 * prefer building a resolver map (see `buildQualifiedNameIndex`) which keys on
 * the exact stored name rather than re-parsing the display string.
 */
export function parseQualifiedName(
  fqn: string,
): { catalog: string; schema: string; table: string } | null {
  const cleaned = fqn.trim().replace(/^"(.*)"$/, '$1');
  const parts = cleaned.split('.');
  if (parts.length !== 3) return null;
  const [catalog, schema, table] = parts.map((p) => p.trim());
  if (!catalog || !schema || !table) return null;
  return { catalog, schema, table };
}

/**
 * Build a name→datasetId resolver from a list of dataset rows joined to
 * `schemas(name, catalogs(name))`. Registers each dataset under, lowercased:
 *   • its bare `name` (and `display_name`)
 *   • its qualified `catalog.schema.name` (and the display-name variant)
 *
 * This is the reverse direction (`resolveQualifiedName`): given a name a user
 * typed or a stored coordinate, return the `datasetId` the facade addresses by.
 * Bare names win ties by first-registered; qualified names disambiguate across
 * schemas. Mirrors the key-registration `buildCatalog` does inline.
 */
export function buildQualifiedNameIndex(
  rows: Array<QualifiedNameJoin & { id: string; name: string; display_name?: string | null }>,
): Map<string, string> {
  const index = new Map<string, string>();
  const put = (key: string | null | undefined, id: string) => {
    if (!key) return;
    const k = key.toLowerCase();
    if (!index.has(k)) index.set(k, id);
  };
  for (const row of rows) {
    put(row.name, row.id);
    if (row.display_name && row.display_name.toLowerCase() !== row.name.toLowerCase()) {
      put(row.display_name, row.id);
    }
    const coord = datasetCoordinate(row);
    if (coord) {
      put(`${coord.prefix}.${row.name}`, row.id);
      if (row.display_name && row.display_name !== row.name) {
        put(`${coord.prefix}.${row.display_name}`, row.id);
      }
    }
  }
  return index;
}
