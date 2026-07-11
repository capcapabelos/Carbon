// lib/workers/polling/table-selection.ts
/**
 * Schema-aware table selection resolver.
 *
 * ── The problem this solves ──────────────────────────────────────────────
 * A sync stores its picked tables as `selectedTables: string[]`. Historically
 * those were BARE names (`"orders"`) and the worker's discovery was pinned to a
 * SINGLE schema (`creds.schema || 'public'`), so a bare name matched by string
 * equality against that one schema. The moment a source's tables lived in
 * another schema (e.g. `olist.orders`), the worker discovered `public`, found
 * nothing named `orders`, and skipped the whole sync with a misleading
 * "None of the selected tables exist" — even though the explorer happily
 * showed and let the user pick `olist.orders`.
 *
 * ── The model ────────────────────────────────────────────────────────────
 * A selection is now a *canonical table reference* that is EITHER:
 *   • qualified — `"olist.orders"` (schema + name; what new selections send)
 *   • bare      — `"orders"`       (legacy; schema unknown)
 *
 * `resolveSelectedTables` maps those references onto whatever the adapter (or
 * the discovery cache) actually found — across ALL schemas — with explicit,
 * deterministic collision handling instead of silent single-schema pinning.
 *
 * The resolver is intentionally free of any worker/adapter imports so it can be
 * unit-tested in isolation and reused by every job handler (full + incremental).
 */

/** A parsed selection reference. `schema` is null for bare/legacy selections. */
export interface TableRef {
  schema: string | null;
  name: string;
  /** The original selection string, verbatim (kept for diagnostics + config keys). */
  raw: string;
}

/** Minimal shape the resolver needs from a discovered/cached table. */
export interface DiscoveredTableLite {
  name: string;
  schema?: string | null;
}

export interface MatchedTable<T> {
  /** The original selection string this table resolved from. */
  selection: string;
  ref: TableRef;
  table: T;
}

export interface AmbiguousSelection {
  selection: string;
  name: string;
  /** The schemas that all contain a table with this bare name. */
  schemas: string[];
}

export interface ResolveResult<T> {
  matched: MatchedTable<T>[];
  /** Selections that matched no discovered table at all. */
  unmatched: string[];
  /**
   * Bare selections whose name exists in MORE than one schema and could not be
   * disambiguated (none of them is the preferred schema). Skipped, not guessed.
   */
  ambiguous: AmbiguousSelection[];
}

export interface ResolveOptions {
  /**
   * When a bare selection matches the same table name in multiple schemas,
   * prefer this schema. Legacy syncs implicitly targeted the credential's
   * default schema, which is `public` for Postgres — so that's the default.
   */
  preferSchema?: string | null;
}

const DEFAULT_PREFER_SCHEMA = 'public';

/**
 * Parse a selection string into a schema-qualified reference.
 *
 * Splits on the FIRST '.', mirroring the convention the source explorer uses
 * when it builds `${schema}.${name}` paths. A string with no interior dot is a
 * bare (schema-less, legacy) name. Leading/trailing dots are treated as part of
 * a bare name rather than producing an empty schema or empty table name.
 */
export function parseTableRef(raw: string): TableRef {
  const dot = raw.indexOf('.');
  if (dot <= 0 || dot === raw.length - 1) {
    return { schema: null, name: raw, raw };
  }
  return { schema: raw.slice(0, dot), name: raw.slice(dot + 1), raw };
}

/** Canonical `schema.name` key (or bare `name` when schema is absent). */
export function tableRefKey(schema: string | null | undefined, name: string): string {
  return schema ? `${schema}.${name}` : name;
}

function schemaEq(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? '') === (b ?? '');
}

/**
 * Resolve a list of selection strings against the set of tables the adapter (or
 * cache) actually discovered.
 *
 * The matching is **verbatim-first**, then qualified — and the order matters:
 *
 *   1. Verbatim: a discovered table whose `name` equals the selection string
 *      exactly. This is first ON PURPOSE. Not every source is a SQL database —
 *      the same shared worker also drives Excel (`fileId:Sheet.1`), S3
 *      (`logs.2024`), DynamoDB and CosmosDB, whose selection ids are OPAQUE and
 *      routinely contain dots. Splitting those on '.' would wreck them. Verbatim
 *      matching also covers SQL bare names (`orders`).
 *        • exactly one hit           → matched.
 *        • many hits (SQL bare name  → prefer the default schema; else ambiguous.
 *          present in >1 schema)
 *   2. Qualified: only if verbatim found nothing AND the selection parses as
 *      `schema.name`, match on (schema, name). This is what new, precise SQL
 *      selections send (`olist.orders`). A qualified ref that hits nothing is
 *      unmatched — we never silently fall back to a different schema.
 *
 * Deterministic and side-effect free. The generic `T` flows straight through so
 * callers get their own discovered objects back (adapter `TableSchema`, cached
 * `TableMetadata`, or a wrapper carrying the original).
 */
export function resolveSelectedTables<T extends DiscoveredTableLite>(
  selected: string[],
  discovered: T[],
  opts: ResolveOptions = {},
): ResolveResult<T> {
  const preferSchema = opts.preferSchema ?? DEFAULT_PREFER_SCHEMA;
  const matched: MatchedTable<T>[] = [];
  const unmatched: string[] = [];
  const ambiguous: AmbiguousSelection[] = [];

  for (const selection of selected) {
    // ── 1) Verbatim name match (opaque ids + SQL bare names) ──
    const byName = discovered.filter((d) => d.name === selection);
    if (byName.length === 1) {
      matched.push({
        selection,
        ref: { schema: null, name: selection, raw: selection },
        table: byName[0],
      });
      continue;
    }
    if (byName.length > 1) {
      // Only SQL bare names collide across schemas (opaque ids are unique).
      // Prefer the credential's default schema — exactly what the old
      // single-schema worker resolved to — and refuse to guess otherwise.
      const preferred = byName.find((d) => schemaEq(d.schema, preferSchema));
      if (preferred) {
        matched.push({
          selection,
          ref: { schema: null, name: selection, raw: selection },
          table: preferred,
        });
      } else {
        ambiguous.push({
          selection,
          name: selection,
          schemas: byName.map((d) => d.schema ?? '(none)'),
        });
      }
      continue;
    }

    // ── 2) Qualified interpretation (`schema.name`) ──
    const ref = parseTableRef(selection);
    if (ref.schema) {
      const exact = discovered.find(
        (d) => schemaEq(d.schema, ref.schema) && d.name === ref.name,
      );
      if (exact) {
        matched.push({ selection, ref, table: exact });
        continue;
      }
    }

    unmatched.push(selection);
  }

  return { matched, unmatched, ambiguous };
}

/**
 * Look up a table's per-table sync config, tolerating both keying conventions:
 * qualified (`schema.name`, what new syncs write) and bare (`name`, legacy).
 * Qualified takes precedence so a precise key always wins over a bare one.
 */
export function syncConfigEntryFor<V = any>(
  syncConfig: Record<string, V> | null | undefined,
  name: string,
  schema?: string | null,
): V | undefined {
  if (!syncConfig) return undefined;
  if (schema) {
    const q = syncConfig[`${schema}.${name}`];
    if (q !== undefined) return q;
  }
  return syncConfig[name];
}

/**
 * Group matched tables by their bare name and return the names that resolved to
 * MORE than one schema. Those collide on the Warehouse coordinate
 * `(workspace, schema_id, name)` — two source tables writing the same dataset
 * name into the same destination schema will clobber each other. The worker
 * logs these so the situation is visible instead of silently lossy.
 */
export function warehouseNameCollisions<T extends DiscoveredTableLite>(
  matched: MatchedTable<T>[],
): Array<{ name: string; schemas: string[] }> {
  const byName = new Map<string, string[]>();
  for (const m of matched) {
    const schema = m.table.schema ?? '(none)';
    const list = byName.get(m.table.name);
    if (list) {
      if (!list.includes(schema)) list.push(schema);
    } else {
      byName.set(m.table.name, [schema]);
    }
  }
  const out: Array<{ name: string; schemas: string[] }> = [];
  for (const [name, schemas] of byName) {
    if (schemas.length > 1) out.push({ name, schemas });
  }
  return out;
}
