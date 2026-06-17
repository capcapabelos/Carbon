// lib/pipelines/readMode.ts
// ═══════════════════════════════════════════════════════════════════
// Input read mode (computation mode) catalog + resolver. Mirrors the
// structure of `writeMode.ts` (output side) — together they form the
// two ends of the incremental-pipeline contract.
//
//   Snapshot computation    → transforms reprocess the WHOLE input
//                             every build; the output is fully replaced.
//   Incremental computation → transforms process only data APPENDED to
//                             the input since the last build.
//
// The load-bearing rule (Foundry's): incremental computation only runs
// if the input actually changed via non-destructive APPEND / additive
// UPDATE transactions. Requesting incremental on a SNAPSHOT-written
// input is a NO-OP — the build falls back to a full snapshot. So the
// per-input read mode is a REQUEST; the build resolves the EFFECTIVE
// mode from the request + the input's transaction history.
//
// Today every dataset is written via SNAPSHOT transactions (the APPEND
// substrate — H1+ of the node.transforms SDK — isn't emitting yet), so
// `resolveEffectiveReadMode` downgrades every incremental request to
// snapshot. It flips automatically the day APPEND transactions land —
// no change needed here or at the call sites.
// ═══════════════════════════════════════════════════════════════════

export type ReadMode = 'snapshot' | 'incremental';

export const DEFAULT_READ_MODE: ReadMode = 'snapshot';

/** `dataset_transactions.type` values (Foundry vocabulary). Only
 *  SNAPSHOT and APPEND are emitted by the current substrate; UPDATE /
 *  DELETE are reserved. */
export type TransactionKind = 'SNAPSHOT' | 'APPEND' | 'UPDATE' | 'DELETE';

/** Transaction kinds that grow/extend the input WITHOUT rewriting
 *  existing files — the precondition for incremental computation. */
const INCREMENTAL_FRIENDLY_KINDS: readonly TransactionKind[] = ['APPEND', 'UPDATE'];

/** Coerce a possibly-undefined / legacy / forward stored value to a
 *  valid mode. Anything that isn't the literal 'incremental' resolves
 *  to the snapshot default — the safe, lossless fallback. */
export function resolveReadMode(raw: string | null | undefined): ReadMode {
  return raw === 'incremental' ? 'incremental' : 'snapshot';
}

export function readModeLabel(mode: ReadMode): string {
  return mode === 'incremental' ? 'Incremental' : 'Snapshot';
}

export interface EffectiveReadMode {
  /** What the user asked for (persisted on the input node). */
  requested: ReadMode;
  /** What the build will actually do. */
  effective: ReadMode;
  /** True when an incremental request was forced down to snapshot. */
  downgraded: boolean;
  /** Human-readable why, when downgraded; null otherwise. */
  reason: string | null;
}

/**
 * Resolve the EFFECTIVE computation mode for one input from its
 * requested mode and the committed transaction kinds observed on it.
 *
 * - `snapshot` requested → always snapshot.
 * - `incremental` requested → stays incremental ONLY if at least one
 *   committed transaction is APPEND / additive UPDATE; otherwise it
 *   downgrades to snapshot with a reason (the "has no effect" case).
 *
 * `committedTxnKinds` should be the committed transaction types seen on
 * the input dataset (recent history is enough for the request/no-op
 * distinction). Pass the `type` of each committed `dataset_transactions`
 * row. The check is forward-compatible: it upgrades the moment the
 * substrate starts emitting APPEND.
 */
export function resolveEffectiveReadMode(
  requested: ReadMode,
  committedTxnKinds: readonly string[],
): EffectiveReadMode {
  if (requested === 'snapshot') {
    return { requested, effective: 'snapshot', downgraded: false, reason: null };
  }
  const supportsIncremental = committedTxnKinds.some((k) =>
    (INCREMENTAL_FRIENDLY_KINDS as readonly string[]).includes(k),
  );
  if (supportsIncremental) {
    return { requested, effective: 'incremental', downgraded: false, reason: null };
  }
  return {
    requested,
    effective: 'snapshot',
    downgraded: true,
    reason:
      'This input is written via SNAPSHOT transactions, so incremental computation has no effect — the build runs a full snapshot.',
  };
}

// ── "Computation modes for inputs" help content ─────────────────────
// Drives the centered Example modal. Text mirrors Foundry's modal so
// the two-column layout reads identically.

export const READ_MODE_RESTRICTION =
  'A pipeline will only run with incremental computation if the selected input changes through APPEND or UPDATE transactions that do not modify existing files. Marking a snapshot input as incremental will have no effect.';

export interface ReadModeCatalogEntry {
  value: ReadMode;
  /** Column heading in the Example modal. */
  label: string;
  description: string;
  /** "BEST USED WHEN" bullets — heading + supporting detail. */
  bestUsedWhen: { title: string; detail: string }[];
}

export const READ_MODE_CATALOG: ReadModeCatalogEntry[] = [
  {
    value: 'snapshot',
    label: 'Snapshot computation',
    description:
      'Performs transforms over the entire input, not just newly added data. The output is fully replaced by the latest pipeline output every build.',
    bestUsedWhen: [
      {
        title: 'The input is not updating via APPEND transactions.',
        detail:
          'When the input is written using SNAPSHOT transactions, incrementally reading the input is not possible.',
      },
      {
        title: 'The output cannot update via APPEND transactions.',
        detail:
          'Example: the entire output is subject to change with each run, requiring snapshot outputs.',
      },
      {
        title: 'The input is small.',
        detail: 'Snapshot computation is similarly efficient to incremental computation in this case.',
      },
    ],
  },
  {
    value: 'incremental',
    label: 'Incremental computation',
    description:
      'Performs transforms only on new data that has been appended to the selected input since the last build. This can reduce compute resources, but comes with important restrictions.',
    bestUsedWhen: [
      {
        title: 'The input changes via APPEND transactions or additive UPDATE transactions.',
        detail:
          'This indicates the previous output stays the same as new data is added. Incremental computation cuts down the amount of data processed with each build.',
      },
      {
        title: 'You do not need to reference the previous output.',
        detail:
          'Pipeline Builder currently supports add and current read modes. Some output write modes support common use cases with the previous read mode.',
      },
      {
        title: 'The input is large and new data is often added.',
        detail: 'Incremental builds can save compute resources and time and lead to performance benefits.',
      },
    ],
  },
];

export function readModeCatalogEntry(mode: ReadMode): ReadModeCatalogEntry {
  return READ_MODE_CATALOG.find((e) => e.value === mode) ?? READ_MODE_CATALOG[0];
}

// ── Downstream propagation ──────────────────────────────────────────
// Read mode is SET on leaf inputs (dataset nodes) and PROPAGATES through
// the DAG so every artifact computes consistently. The rule:
//
//   dataset  → its own requested mode (default snapshot)
//   source   → snapshot (connectors don't carry a read mode)
//   operator → incremental IFF *every* input resolves to incremental;
//              any snapshot input forces the whole artifact to snapshot
//              (a join/transform can't read part of its data as a delta
//              and part as a full scan and stay consistent)
//   no inputs / unknown → snapshot
//
// This is the CONFIG/declaration layer — what the pipeline is defined to
// do. Whether a given BUILD actually runs a delta is a separate,
// build-time decision (`resolveEffectiveReadMode` against committed
// transactions), gated on the APPEND substrate.

interface GraphNodeLike {
  id: string;
  type?: string;
  data?: { defaultReadMode?: ReadMode } & Record<string, unknown>;
}
interface GraphEdgeLike {
  source: string;
  target: string;
}

/**
 * Transforms whose output depends on the WHOLE input, so processing only
 * the appended rows would produce a WRONG result. A transform_path that
 * contains any of these is forced to snapshot regardless of its input
 * mode — and since downstream inherits, the rest of the chain snapshots
 * too. That's the correct behaviour: after a full-dataset operation the
 * data is recomputed, so everything below reads a fresh snapshot.
 *
 * Keyed by `WidgetState.type` (= `TransformSpec.name`). Everything not
 * listed is row-wise / append-safe (filter, map, derive, cast, rename,
 * fill, coalesce, parse, and even Unpivot — a row-wise reshape).
 */
export const INCREMENTAL_BREAKING_TRANSFORMS: ReadonlySet<string> = new Set([
  // Whole-dataset aggregation / reshape-to-fewer-rows
  'Aggregate', 'Pivot', 'Rollup', 'Window',
  // Ordering / dedup / row-count-bounded — all need the full set
  'Top rows', 'Order by', 'Drop duplicates', 'Limit', 'Sample',
]);

function transformPathPreservesIncrementality(node: GraphNodeLike): boolean {
  const widgets = (node.data?.widgetSnapshot as Array<{ type?: string }> | undefined) ?? [];
  return !widgets.some((w) => INCREMENTAL_BREAKING_TRANSFORMS.has(w?.type ?? ''));
}

/**
 * Resolve the propagated computation mode of every node in the DAG.
 * Returns a Map keyed by node id. Pure — derived entirely from the
 * leaf datasets' modes + the edge topology. Memoised DFS with a cycle
 * guard (pipelines are DAGs, but the guard keeps a malformed spec from
 * looping).
 */
export function propagateReadModes(
  nodes: readonly GraphNodeLike[],
  edges: readonly GraphEdgeLike[],
): Map<string, ReadMode> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const inputsOf = new Map<string, string[]>();
  for (const e of edges) {
    const arr = inputsOf.get(e.target);
    if (arr) arr.push(e.source);
    else inputsOf.set(e.target, [e.source]);
  }

  const memo = new Map<string, ReadMode>();
  const resolving = new Set<string>();

  const resolve = (id: string): ReadMode => {
    const cached = memo.get(id);
    if (cached) return cached;
    if (resolving.has(id)) return 'snapshot'; // cycle guard
    resolving.add(id);

    const node = byId.get(id);
    let mode: ReadMode;
    if (!node || node.type === 'source') {
      mode = 'snapshot';
    } else if (node.type === 'dataset' || node.type === 'media_set') {
      // Leaf inputs — their own requested mode IS the mode (a media set, like
      // a dataset, has no upstream to inherit from).
      mode = resolveReadMode(node.data?.defaultReadMode);
    } else {
      // Operator: incremental only when EVERY input is incremental…
      const ins = inputsOf.get(id) ?? [];
      const allInputsIncremental = ins.length > 0 && ins.every((src) => resolve(src) === 'incremental');
      // …AND, for a transform_path, none of its widgets breaks
      // incrementality (an Aggregate / Order by / Drop duplicates / … in
      // the chain forces snapshot). Splits/joins/models are row-wise /
      // incrementalizable and inherit purely from their inputs.
      const selfBreaks = node.type === 'transform_path' && !transformPathPreservesIncrementality(node);
      mode = allInputsIncremental && !selfBreaks ? 'incremental' : 'snapshot';
    }

    resolving.delete(id);
    memo.set(id, mode);
    return mode;
  };

  for (const n of nodes) resolve(n.id);
  return memo;
}
