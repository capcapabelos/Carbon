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
  READER_REGISTRY,
  type ReadMode,
  type Freshness,
} from './reader-flags';
import { icebergFreshness, type IcebergFreshness } from './freshness';

export interface ResolveOpts {
  /** Workspace scope for flag resolution (workspace-scoped overrides). */
  workspaceId?: string | null;
  /** Override the registry's freshness policy for this call (rare). */
  freshness?: Freshness;
}

interface FlagRow {
  mode: ReadMode;
  scope_workspace_id: string | null;
  scope_dataset_id: string | null;
}

/** Injectable seams for testing (defaults hit Supabase + the oracle). */
export interface RouterDeps {
  loadFlags?: (readerId: string) => Promise<FlagRow[]>;
  getFreshness?: (datasetId: string) => Promise<IcebergFreshness>;
}

export interface ReadExecutors<T> {
  /** The existing Postgres read (untouched). Always required — it is the fallback. */
  postgres: () => Promise<T>;
  /** The Iceberg read (proxy to ml-runner POST /lakehouse/read). Optional in P0. */
  iceberg?: (src: DatasetRowSource) => Promise<T>;
}

export interface DatasetRowSource {
  readerId: string;
  datasetId: string;
  /** The source resolved for THIS read after mode + freshness gating. */
  source: 'postgres' | 'iceberg';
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

async function defaultLoadFlags(readerId: string): Promise<FlagRow[]> {
  // Lazy import so this module is unit-testable without Supabase env vars.
  const mod = await import('@/lib/db/client');
  const supabaseAdmin = (mod as any).supabaseAdmin ?? (mod as any).default;
  const { data, error } = await supabaseAdmin
    .from('lakehouse_read_flags')
    .select('mode, scope_workspace_id, scope_dataset_id')
    .eq('reader_id', readerId);
  if (error) {
    console.warn(
      `[read-router] flag load failed for "${readerId}": ${error.message} — using registry default`,
    );
    return [];
  }
  return (data ?? []) as FlagRow[];
}

/** Most specific scope wins: dataset > workspace > global > registry default. */
function pickMode(
  flags: FlagRow[],
  datasetId: string,
  workspaceId: string | null,
  fallback: ReadMode,
): ReadMode {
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
  const spec = READER_REGISTRY[readerId];
  if (!spec) {
    throw new Error(
      `[read-router] unknown readerId "${readerId}" — register it in lib/lakehouse/reader-flags.ts`,
    );
  }

  const loadFlags = deps.loadFlags ?? defaultLoadFlags;
  const getFreshness = deps.getFreshness ?? icebergFreshness;
  const freshness = opts.freshness ?? spec.freshness;

  const flags = await loadFlags(readerId);
  const mode = pickMode(flags, datasetId, opts.workspaceId ?? null, spec.defaultMode);

  let source: 'postgres' | 'iceberg' = 'postgres';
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

  const resolved: DatasetRowSource = {
    readerId,
    datasetId,
    source,
    mode,
    freshness,
    caughtUp,
    hasSnapshot,
    icebergSnapshotId,
    reason,
    async run<T>(executors: ReadExecutors<T>): Promise<T> {
      // Shadow: Postgres stays authoritative, Iceberg is probed off the latency
      // path (parity persistence to lakehouse_read_parity lands in P2). Only
      // probe when there is a snapshot to compare against.
      if (mode === 'shadow' && executors.iceberg && hasSnapshot) {
        void Promise.resolve()
          .then(() => executors.iceberg!(resolved))
          .catch(() => {
            /* shadow probe is best-effort in P0 */
          });
      }

      if (source === 'postgres') {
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
