// lib/pipelines/capabilities.ts
// ═══════════════════════════════════════════════════════════════════
// Phase 5 — Runtime DB capability detection.
//
// Some transforms depend on optional Postgres extensions (PostGIS for
// Geo, pgcrypto for Hash) or modern PG features (`pg_input_is_valid`
// for IPv4/IPv6 validation, requires PG14+). Pre-Phase-5, missing
// dependencies surfaced as opaque PG runtime errors deep in the
// transform chain.
//
// This module:
//   1. Defines the `RuntimeCapabilities` shape (extensions + version).
//   2. Provides `probeCapabilities(query)` — pure logic, no pool.
//      Takes a query function and returns the detected caps. Used
//      from `runtime.ts` (with a real client) and from tests (with a
//      mocked function).
//   3. Lives separate from `runtime.ts` so unit tests don't drag the
//      pg pool in.
//
// Cache + connection management lives in `runtime.ts`; this module
// stays pure for testability.
// ═══════════════════════════════════════════════════════════════════

/** Capabilities the transform compiler / runtime depends on. */
export interface RuntimeCapabilities {
  /** PostGIS extension is installed (Geo transforms — 16 of the
   *  catalog). Detected via `SELECT 1 FROM pg_extension WHERE
   *  extname = 'postgis'`. */
  postgis: boolean;
  /** pgcrypto extension is installed (Hash SHA-256/SHA-1/MD5 use
   *  `digest()` from this extension). Available by default on
   *  Supabase. */
  pgcrypto: boolean;
  /** Server major version. Phase 5 uses this to gate
   *  `pg_input_is_valid` (PG14+) which IPv4/IPv6 validators rely on. */
  pgVersion: number;
}

/** Names of capability-flag keys — used by `requiresCapability` in
 *  TransformSpec. Keep in sync with `RuntimeCapabilities` keys for
 *  the boolean caps; `'pg13'`/`'pg14'` map to `pgVersion >= 13/14`.
 *  ('pg13' gates NORMALIZE() and core gen_random_uuid(); 'pg14' gates
 *  pg_input_is_valid for the IP validators.) */
export type CapabilityKey = 'postgis' | 'pgcrypto' | 'pg13' | 'pg14';

/** Function shape `probeCapabilities` accepts. Decouples the probe
 *  from pg's `Pool`/`Client` so the logic is unit-testable with a
 *  plain mock. */
export type ProbeQueryFn = (sql: string) => Promise<{ rows: any[] }>;

/** Detect capabilities by querying the database. The caller passes a
 *  query function; we keep this dependency thin so tests can mock. */
export async function probeCapabilities(
  query: ProbeQueryFn,
): Promise<RuntimeCapabilities> {
  // pg_extension is RLS-free and always queryable. Both probes share
  // the same SELECT to minimise round-trips.
  const ext = await query(
    `SELECT extname FROM pg_extension WHERE extname IN ('postgis', 'pgcrypto')`,
  );
  const installed = new Set<string>(ext.rows.map((r) => String(r.extname)));

  const ver = await query(`SHOW server_version_num`);
  const verRaw = String(ver.rows[0]?.server_version_num ?? '0');
  // server_version_num format: 150004 → "PG 15.0.4". The integer part
  // before the last 4 digits is the major version. PG10+ uses 6
  // digits; PG9.x used 5 digits but is out of support.
  const verNum = parseInt(verRaw, 10) || 0;
  const pgVersion = Math.floor(verNum / 10000);

  return {
    postgis:  installed.has('postgis'),
    pgcrypto: installed.has('pgcrypto'),
    pgVersion,
  };
}

/** Returns `true` when the runtime satisfies the requested capability.
 *  Centralises the mapping from `CapabilityKey` (used in specs) to
 *  the `RuntimeCapabilities` field. */
export function hasCapability(
  caps: RuntimeCapabilities,
  key: CapabilityKey,
): boolean {
  switch (key) {
    case 'postgis':  return caps.postgis;
    case 'pgcrypto': return caps.pgcrypto;
    case 'pg13':     return caps.pgVersion >= 13;
    case 'pg14':     return caps.pgVersion >= 14;
  }
}

/** Human-readable label for a capability, used in error messages and
 *  UI tooltips. */
export function capabilityLabel(key: CapabilityKey): string {
  switch (key) {
    case 'postgis':  return 'the PostGIS extension';
    case 'pgcrypto': return 'the pgcrypto extension';
    case 'pg13':     return 'PostgreSQL 13 or newer';
    case 'pg14':     return 'PostgreSQL 14 or newer';
  }
}
