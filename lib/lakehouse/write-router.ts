// lib/lakehouse/write-router.ts
//
// The Stage 0c write seam (doc 04 §3) — the mirror image of read-router.ts.
// Every dataset-row writer stops hard-coding "write dataset_rows" and instead
// resolves through resolveDatasetRowSink(), which decides — per writer and per
// dataset — whether to land rows in Postgres (today) or write a snapshot
// straight to the Iceberg lakehouse (iceberg_native), via a per-dataset,
// DB-flippable mode.
//
// What is DIFFERENT from the read seam:
//   - No freshness oracle. A write PRODUCES the truth; there is nothing to be
//     fresh against. The decision is purely the resolved mode.
//   - No silent fallback. A read can fall back to Postgres on an Iceberg error
//     and stay correct. A WRITE cannot: falling back to dataset_rows after
//     committing (or failing to commit) an Iceberg snapshot would split-brain
//     the source of truth. So iceberg_native is fail-LOUD, like iceberg_only on
//     the read side.
//
// Modes (lib/lakehouse/port-registry.ts):
//   pg              → PostgresBackend, exactly as today.
//   dual            → Postgres-authoritative. In P1 behaves as `pg` at the
//                     writer (the async poller mirror already runs globally under
//                     ENABLE_ICEBERG_SYNC); the SYNCHRONOUS reverse-shadow dual
//                     write lands in P3. Reserved here so the flag value exists.
//   iceberg_native  → write the snapshot to the lakehouse, skip dataset_rows.
//                     The poller must skip these datasets (doc 04 §3, fact 3).
//
// P1 scope: the seam, mode resolution + capability clamp, and the run() helper.
// The iceberg executor itself (POST /lakehouse/ingest) is wired in P2; until then
// the seam is inert — every writer defaults to `pg`, so run() never touches the
// iceberg branch in production.

import {
  getWriterSpec,
  clampSinkMode,
  rankSinkMode,
  makeFlagLoader,
  pickPortMode,
  type SinkMode,
  type FlagRow,
} from './port-registry';
// Mismo vocabulario de ejes que el read seam (la piedra del contrato de Junction):
// el router resuelve el SUBSTRATO; el MOTOR viaja en el resuelto. Type-only.
import type { Substrate, Engine } from '../compute/contract';

export interface ResolveSinkOpts {
  /** Workspace scope for flag resolution (workspace-scoped overrides). */
  workspaceId?: string | null;
}

/** Injectable seam for testing (default hits Supabase). */
export interface SinkRouterDeps {
  loadFlags?: (writerId: string) => Promise<FlagRow<SinkMode>[]>;
}

export interface WriteExecutors<T> {
  /** The existing Postgres write (untouched). Always required. */
  postgres: () => Promise<T>;
  /** The Iceberg-native write (POST /lakehouse/ingest). Optional in P1. */
  iceberg?: (sink: DatasetRowSink) => Promise<T>;
}

export interface DatasetRowSink {
  writerId: string;
  datasetId: string;
  /** The SUBSTRATE resolved for THIS write after mode resolution + capability clamp
   *  — where the bytes land. Orthogonal to `engine` (who writes them). */
  sink: Substrate;
  /** The ENGINE that will perform the write on that substrate (F2). Inert today:
   *  the `run<T>` closures are unchanged; this is observability + the input that
   *  lets `runQuery`'s DML path pick an `EngineAdapter`. Substrate `pg` → the
   *  caller's own writer (`pg`); substrate `iceberg` → `mlrunner` (the native
   *  control-plane) unless the port declares otherwise. */
  engine: Engine;
  /** Effective mode after clamping to the writer's maxMode. */
  mode: SinkMode;
  /** Mode resolved from flags BEFORE the clamp (observability). */
  requestedMode: SinkMode;
  /** True when requestedMode was clamped down to the writer's ceiling. */
  clamped: boolean;
  /** Human-readable why, for logging/observability. */
  reason: string;
  /** Run the right executor (no fallback for iceberg — see module header). */
  run<T>(executors: WriteExecutors<T>): Promise<T>;
}

// Loader de flags con cache TTL — máquina compartida en port-registry.
const defaultLoadFlags = makeFlagLoader<SinkMode>(
  'lakehouse_write_flags',
  'writer_id',
  'write-router',
);

/**
 * Resolve the write sink for a writer+dataset.
 *
 * Decision:
 *   1. Resolve the requested mode from flags (dataset > workspace > global >
 *      the writer's compile-time defaultMode).
 *   2. Clamp it down to the writer's maxMode (capability ceiling) — this is how
 *      oleada-2 surfaces stay pinned to Postgres regardless of a flag.
 *   3. iceberg_native → substrate 'iceberg'; pg | dual → substrate 'pg'.
 */
export async function resolveDatasetRowSink(
  writerId: string,
  datasetId: string,
  opts: ResolveSinkOpts = {},
  deps: SinkRouterDeps = {},
): Promise<DatasetRowSink> {
  const spec = getWriterSpec(writerId);
  if (!spec) {
    throw new Error(
      `[write-router] unknown writerId "${writerId}" — register it in lib/lakehouse/port-registry.ts`,
    );
  }

  const loadFlags = deps.loadFlags ?? defaultLoadFlags;
  const flags = await loadFlags(writerId);
  const requestedMode = pickPortMode(
    flags,
    datasetId,
    opts.workspaceId ?? null,
    spec.defaultMode,
  );
  const mode = clampSinkMode(requestedMode, spec.maxMode);
  const clamped = rankSinkMode(requestedMode) > rankSinkMode(spec.maxMode);

  const sink: Substrate = mode === 'iceberg_native' ? 'iceberg' : 'pg';
  // Motor por substrato (F2): sobre `pg` escribe el writer del propio caller; sobre
  // `iceberg` el ejecutor de HOY es el control-plane nativo (ml-runner).
  const engine: Engine = sink === 'pg' ? 'pg' : (spec.engine ?? 'mlrunner');

  const reason = clamped
    ? `clamped ${requestedMode}→${mode} (max=${spec.maxMode})`
    : mode === 'dual'
      ? 'dual→pg-authoritative'
      : `mode=${mode}`;

  const resolved: DatasetRowSink = {
    writerId,
    datasetId,
    sink,
    engine,
    mode,
    requestedMode,
    clamped,
    reason,
    async run<T>(executors: WriteExecutors<T>): Promise<T> {
      // pg and dual both land in Postgres today. The synchronous reverse-shadow
      // dual write (PG + Iceberg in lockstep for the parity soak) is a P3 add;
      // until then `dual` is a label, not a second write.
      if (sink === 'pg') {
        return executors.postgres();
      }

      // sink === 'iceberg' (iceberg_native) — NO fallback to Postgres, ever.
      if (!executors.iceberg) {
        throw new Error(
          `[write-router] ${writerId}: iceberg_native resolved but no iceberg executor was provided`,
        );
      }
      return executors.iceberg(resolved);
    },
  };

  return resolved;
}
