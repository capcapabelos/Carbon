// lib/lakehouse/karma-sql.ts
// ═══════════════════════════════════════════════════════════════════
// The Build-5 **seam swap** for the SQL Editor: route the query to the Karma engine
// when it can serve it, else fall back to the Postgres shim.
//
// "Can serve it" = every referenced table is a BASE table (views deferred) whose
// source resolves to **Iceberg-native** under the SAME freshness oracle + reader-
// flags that gate the PG hydrate path (`isIcebergSource`). So Karma and PG never
// diverge on what's fresh — Karma just reads Iceberg natively instead of hydrating
// it to jsonb. A mixed PG/Iceberg query, a view, an unknown table, a disabled
// engine, or ANY Karma error returns `null` → the caller runs the PG shim.
//
// Gated + fail-safe + inert-by-default (no `KARMA_SQL_URL` → always `null`): the
// canary-gated rollout the codebase uses everywhere. When Iceberg is authoritative
// for a dataset the shim it replaces (`translateQuery` → `dialect.ts`) is retired.
// ═══════════════════════════════════════════════════════════════════

import { isIcebergSource } from '@/lib/lakehouse/sql-source-hydration';
import {
  karmaExecuteSql,
  karmaSqlEnabled,
  type KarmaSqlResponse,
  type KarmaTableRef,
} from '@/lib/lakehouse/karma-client';

/** The reader id under which the SQL Editor's per-dataset source is gated
 *  (`lib/lakehouse/reader-flags.ts`). Karma reuses it so its gate == the PG gate. */
const READER_ID = 'sql-editor.query';

/** One referenced table, reduced to what the gate needs (decoupled from the route's
 *  `DatasetCatalogEntry`). */
export interface KarmaTableInput {
  /** The name as written/detected in the query. */
  name: string;
  /** The resolved dataset id, or null when the name isn't a known table. */
  datasetId: string | null;
  /** True when the name resolves to a view (view expansion is a follow-on). */
  isView: boolean;
}

export interface KarmaAttempt {
  /** The user's SQL, verbatim (NOT dialect-shimmed — Karma is native). */
  sql: string;
  tables: KarmaTableInput[];
  limit: number;
  userId: string;
  workspaceId?: string | null;
}

/** The Iceberg coordinate a dataset lives at (proposal 0002 §2): namespace
 *  `datasets`, table `ds_<uuid-no-dashes>`. */
export function icebergTableRef(datasetId: string): KarmaTableRef {
  return { datasetId, namespace: 'datasets', table: `ds_${datasetId.replace(/-/g, '')}` };
}

/**
 * Try to serve `sql` with Karma. Returns the result, or **null** to signal the
 * caller to fall back to the Postgres shim. **Never throws** — a Karma hiccup must
 * not break a query that PG can still serve.
 */
export async function tryKarmaSql(attempt: KarmaAttempt): Promise<KarmaSqlResponse | null> {
  if (!karmaSqlEnabled()) return null;

  const tables = await buildKarmaTables(attempt.tables, attempt.workspaceId ?? null);
  if (!tables) return null; // a view, an unknown table, or a non-Iceberg source → PG

  try {
    return await karmaExecuteSql({
      sql: attempt.sql,
      tables,
      limit: attempt.limit,
      user: attempt.userId,
    });
  } catch (err) {
    // Fail-safe: Karma error must never break a working query → PG shim.
    console.warn(`[karma-sql] falling back to PG: ${(err as Error)?.message ?? err}`);
    return null;
  }
}

/**
 * Build the lower(name)→Iceberg-coordinate map, or `null` if the query isn't Karma-
 * eligible: an unknown name, a view, or ANY referenced table not served from Iceberg
 * (mixed queries stay whole on the PG hydrate path — Karma can't read `dataset_rows`).
 */
async function buildKarmaTables(
  tables: KarmaTableInput[],
  workspaceId: string | null,
): Promise<Record<string, KarmaTableRef> | null> {
  const out: Record<string, KarmaTableRef> = {};
  for (const t of tables) {
    if (!t.datasetId) return null; // unknown → let the PG path produce the "not found" error
    if (t.isView) return null; // views: deferred (the PG path expands them to CTEs today)
    if (!(await isIcebergSource(t.datasetId, READER_ID, workspaceId))) return null; // PG-sourced → PG
    out[t.name.toLowerCase()] = icebergTableRef(t.datasetId);
  }
  return out;
}
