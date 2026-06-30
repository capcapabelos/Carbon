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
// Modes (lib/lakehouse/writer-flags.ts):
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
  WRITER_REGISTRY,
  clampSinkMode,
  rankSinkMode,
  type SinkMode,
} from './writer-flags';

export interface ResolveSinkOpts {
  /** Workspace scope for flag resolution (workspace-scoped overrides). */
  workspaceId?: string | null;
}

interface FlagRow {
  mode: SinkMode;
  scope_workspace_id: string | null;
  scope_dataset_id: string | null;
}

/** Injectable seam for testing (default hits Supabase). */
export interface SinkRouterDeps {
  loadFlags?: (writerId: string) => Promise<FlagRow[]>;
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
  /** The sink resolved for THIS write after mode resolution + capability clamp. */
  sink: 'postgres' | 'iceberg';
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

// Flags change only by operational UPDATE, so a short TTL cache keeps the
// per-write overhead near zero. A flip takes effect within the TTL.
const FLAG_CACHE_TTL_MS = 10_000;
const flagCache = new Map<string, { at: number; flags: FlagRow[] }>();

async function defaultLoadFlags(writerId: string): Promise<FlagRow[]> {
  const now = Date.now();
  const cached = flagCache.get(writerId);
  if (cached && now - cached.at < FLAG_CACHE_TTL_MS) return cached.flags;

  // Lazy import so this module is unit-testable without Supabase env vars.
  const mod = await import('@/lib/db/client');
  const supabaseAdmin = (mod as any).supabaseAdmin ?? (mod as any).default;
  const { data, error } = await supabaseAdmin
    .from('lakehouse_write_flags')
    .select('mode, scope_workspace_id, scope_dataset_id')
    .eq('writer_id', writerId);
  if (error) {
    console.warn(
      `[write-router] flag load failed for "${writerId}": ${error.message} — using registry default`,
    );
    return cached?.flags ?? [];
  }
  const flags = (data ?? []) as FlagRow[];
  flagCache.set(writerId, { at: now, flags });
  return flags;
}

/** Most specific scope wins: dataset > workspace > global > registry default. */
function pickMode(
  flags: FlagRow[],
  datasetId: string,
  workspaceId: string | null,
  fallback: SinkMode,
): SinkMode {
  const ds = flags.find((f) => f.scope_dataset_id === datasetId);
  if (ds) return ds.mode;
  if (workspaceId) {
    const ws = flags.find(
      (f) => f.scope_dataset_id == null && f.scope_workspace_id === workspaceId,
    );
    if (ws) return ws.mode;
  }
  const global = flags.find(
    (f) => f.scope_dataset_id == null && f.scope_workspace_id == null,
  );
  return global?.mode ?? fallback;
}

/**
 * Resolve the write sink for a writer+dataset.
 *
 * Decision:
 *   1. Resolve the requested mode from flags (dataset > workspace > global >
 *      the writer's compile-time defaultMode).
 *   2. Clamp it down to the writer's maxMode (capability ceiling) — this is how
 *      oleada-2 surfaces stay pinned to Postgres regardless of a flag.
 *   3. iceberg_native → sink 'iceberg'; pg | dual → sink 'postgres'.
 */
export async function resolveDatasetRowSink(
  writerId: string,
  datasetId: string,
  opts: ResolveSinkOpts = {},
  deps: SinkRouterDeps = {},
): Promise<DatasetRowSink> {
  const spec = WRITER_REGISTRY[writerId];
  if (!spec) {
    throw new Error(
      `[write-router] unknown writerId "${writerId}" — register it in lib/lakehouse/writer-flags.ts`,
    );
  }

  const loadFlags = deps.loadFlags ?? defaultLoadFlags;
  const flags = await loadFlags(writerId);
  const requestedMode = pickMode(
    flags,
    datasetId,
    opts.workspaceId ?? null,
    spec.defaultMode,
  );
  const mode = clampSinkMode(requestedMode, spec.maxMode);
  const clamped = rankSinkMode(requestedMode) > rankSinkMode(spec.maxMode);

  const sink: 'postgres' | 'iceberg' =
    mode === 'iceberg_native' ? 'iceberg' : 'postgres';

  const reason = clamped
    ? `clamped ${requestedMode}→${mode} (max=${spec.maxMode})`
    : mode === 'dual'
      ? 'dual→pg-authoritative'
      : `mode=${mode}`;

  const resolved: DatasetRowSink = {
    writerId,
    datasetId,
    sink,
    mode,
    requestedMode,
    clamped,
    reason,
    async run<T>(executors: WriteExecutors<T>): Promise<T> {
      // pg and dual both land in Postgres today. The synchronous reverse-shadow
      // dual write (PG + Iceberg in lockstep for the parity soak) is a P3 add;
      // until then `dual` is a label, not a second write.
      if (sink === 'postgres') {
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
