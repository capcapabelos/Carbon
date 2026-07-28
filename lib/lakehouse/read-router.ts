// lib/lakehouse/read-router.ts
//
// The Stage 0b read seam (doc 02 §4). Every dataset-row reader stops hand-rolling
// `from('dataset_rows')` and instead resolves through resolveDatasetRowSource(),
// which decides — per reader and per dataset — whether to serve from Postgres
// (today) or Iceberg (via ml-runner), enforcing the freshness oracle and a
// per-reader, DB-flippable mode with an always-warm Postgres fallback.
//
// P0 scope: the seam, the corrected freshness gate, mode resolution, and the
// run() helper with fallback semantics. The Iceberg executor itself (the call
// to ml-runner POST /lakehouse/read) is wired by each reader in P1+; P0 readers
// pass only a `postgres` closure, so the seam is inert-but-ready until a reader
// is flipped via lakehouse_read_flags.

import {
  getReaderSpec,
  makeFlagLoader,
  pickPortMode,
  type ReadMode,
  type Freshness,
  type FlagRow,
} from './port-registry';
import { icebergFreshness, type IcebergFreshness } from './freshness';
// El vocabulario de los DOS EJES vive en la piedra del contrato (Junction). El
// router resuelve el SUBSTRATO; el MOTOR viaja en el resuelto (F2, inerte hasta que
// `runQuery` despache por EngineAdapter). Import type-only → cero ciclo en runtime.
import type { Substrate, Engine } from '../compute/contract';

export interface ResolveOpts {
  /** Workspace scope for flag resolution (workspace-scoped overrides). */
  workspaceId?: string | null;
  /** Override the registry's freshness policy for this call (rare). */
  freshness?: Freshness;
}

/** Injectable seams for testing (defaults hit Supabase + the oracle). */
export interface RouterDeps {
  loadFlags?: (readerId: string) => Promise<FlagRow<ReadMode>[]>;
  getFreshness?: (datasetId: string) => Promise<IcebergFreshness>;
}

export interface ReadExecutors<T> {
  /**
   * The existing Postgres read (untouched). Always required — it is the
   * fallback. Typed as `PromiseLike<T>` (not `Promise<T>`) so callers can
   * pass a Supabase query builder directly — `PostgrestBuilder` is thenable
   * but isn't a native `Promise` (no `catch`/`finally`/`Symbol.toStringTag`).
   */
  postgres: () => PromiseLike<T>;
  /** The Iceberg read (proxy to ml-runner POST /lakehouse/read). Optional in P0. */
  iceberg?: (src: DatasetRowSource) => Promise<T>;
}

export interface DatasetRowSource {
  readerId: string;
  datasetId: string;
  /** The SUBSTRATE resolved for THIS read after mode + freshness gating — where the
   *  bytes live. Orthogonal to `engine` (who computes). */
  source: Substrate;
  /** The ENGINE that will execute on that substrate (F2). Today it is stamped for
   *  observability + so `runQuery` knows which `EngineAdapter` to dispatch to; the
   *  `run<T>` closures below are unchanged, so this is inert. Substrate `pg` always
   *  means the caller's own JSONB query (`pg`); substrate `iceberg` defaults to
   *  `mlrunner` (the read-client proxy) unless the port declares otherwise. */
  engine: Engine;
  mode: ReadMode;
  freshness: Freshness;
  caughtUp: boolean;
  hasSnapshot: boolean;
  icebergSnapshotId: number | null;
  /** Human-readable why, for logging/observability. */
  reason: string;
  /** Run the right executor with fallback semantics (see resolveDatasetRowSource). */
  run<T>(executors: ReadExecutors<T>): Promise<T>;
}

// Loader de flags con cache TTL — máquina compartida en port-registry.
const defaultLoadFlags = makeFlagLoader<ReadMode>(
  'lakehouse_read_flags',
  'reader_id',
  'read-router',
);

/**
 * Resolve the read source for a reader+dataset.
 *
 * Decision:
 *   - mode 'off'                  → Postgres.
 *   - mode shadow/iceberg/only    → consult the freshness oracle:
 *       · STRICT   eligible iff caughtUp
 *       · EVENTUAL eligible iff a succeeded snapshot exists
 *     If not eligible → Postgres (transparent fallback, correctness preserved).
 *     If eligible:
 *       · 'shadow'        → Postgres authoritative (Iceberg fired async by run()).
 *       · 'iceberg'       → Iceberg, with try/catch → Postgres on any error.
 *       · 'iceberg_only'  → Iceberg, no fallback (errors loudly if it fails).
 *
 * Any oracle error fails SAFE to Postgres.
 */
export async function resolveDatasetRowSource(
  readerId: string,
  datasetId: string,
  opts: ResolveOpts = {},
  deps: RouterDeps = {},
): Promise<DatasetRowSource> {
  const spec = getReaderSpec(readerId);
  if (!spec) {
    throw new Error(
      `[read-router] unknown readerId "${readerId}" — register it in lib/lakehouse/port-registry.ts`,
    );
  }

  const loadFlags = deps.loadFlags ?? defaultLoadFlags;
  const getFreshness = deps.getFreshness ?? icebergFreshness;
  const freshness = opts.freshness ?? spec.freshness;

  const flags = await loadFlags(readerId);
  const mode = pickPortMode(flags, datasetId, opts.workspaceId ?? null, spec.defaultMode);

  let source: Substrate = 'pg';
  let caughtUp = false;
  let hasSnapshot = false;
  let icebergSnapshotId: number | null = null;
  let reason = 'mode=off';

  if (mode !== 'off') {
    let fr: IcebergFreshness | null = null;
    try {
      fr = await getFreshness(datasetId);
    } catch (err: any) {
      // fail safe → Postgres; reason captured for observability
      reason = `freshness-error→pg: ${err?.message ?? err}`;
    }

    if (fr) {
      caughtUp = fr.caughtUp;
      hasSnapshot = fr.hasSucceededSnapshot;
      icebergSnapshotId = fr.latestSucceededSnapshotId;
      const eligible = freshness === 'STRICT' ? fr.caughtUp : fr.hasSucceededSnapshot;
      if (!eligible) {
        reason = freshness === 'STRICT' ? 'strict-not-caught-up→pg' : 'no-succeeded-snapshot→pg';
      } else if (mode === 'shadow') {
        reason = 'shadow→pg-authoritative';
      } else {
        source = 'iceberg';
        reason = `${mode}@${freshness.toLowerCase()}`;
      }
    }
    // fr null → getFreshness threw; reason already set in the catch.
  }

  // Motor por substrato: `pg` computa el propio caller (query JSONB); sobre `iceberg`
  // el ejecutor de HOY es siempre ml-runner, salvo que el puerto declare otro (F2).
  const engine: Engine = source === 'pg' ? 'pg' : (spec.engine ?? 'mlrunner');

  const resolved: DatasetRowSource = {
    readerId,
    datasetId,
    source,
    engine,
    mode,
    freshness,
    caughtUp,
    hasSnapshot,
    icebergSnapshotId,
    reason,
    async run<T>(executors: ReadExecutors<T>): Promise<T> {
      // Shadow keeps Postgres authoritative (source resolves to 'pg');
      // parity evidence is gathered by the canary at the dataset level
      // (scripts/lakehouse-canary.ts), not by diffing every request on the
      // hot path.
      if (source === 'pg') {
        return executors.postgres();
      }

      // source === 'iceberg'
      if (!executors.iceberg) {
        if (mode === 'iceberg_only') {
          throw new Error(
            `[read-router] ${readerId}: iceberg_only resolved but no iceberg executor was provided`,
          );
        }
        return executors.postgres();
      }

      try {
        return await executors.iceberg(resolved);
      } catch (err: any) {
        if (mode === 'iceberg_only') throw err;
        console.warn(
          `[read-router] ${readerId} ds=${datasetId} iceberg read failed → PG fallback: ${err?.message ?? err}`,
        );
        return executors.postgres();
      }
    },
  };

  return resolved;
}
