// lib/schedules/buildable.ts
// ═══════════════════════════════════════════════════════════════════
// Schedule artifact capabilities — TWO orthogonal predicates.
//
// Role eligibility is NOT a single "buildable" flag. It derives from each
// artifact's NATURE, along two independent axes:
//
//   canBeTarget(node)  — the system can BUILD/refresh it (it has a run/build
//                        definition driven by a pipeline / worker / ingestion).
//                        It can be the thing a schedule keeps fresh.
//   canBeTrigger(node) — it emits a MONITORABLE update event (a committed
//                        dataset_transactions row, a sync run, or an ontology
//                        change event) that can fire the schedule.
//
// Three categories fall out: BOTH, TARGET-ONLY, TRIGGER-ONLY (plus
// not-selectable). Classification grounded in the codebase (see study):
//   dataset, unstructured_dataset, media_set → BOTH
//     (build path + committed dataset_transactions event)
//   table_export → TARGET-ONLY  (export RUN is the build; pure external sink,
//     writes only table_export_runs status — no platform update event)
//   trained_model / training_run (classical/tabular only) → TARGET-ONLY
//     (re-training is the build; the model is an inference endpoint — its
//     predictions land on a SEPARATE model_predictions dataset, which is the
//     trigger node, not the model). Fine-tune/LLM models → neither.
//   object_type → TRIGGER-ONLY  (NOT built on a schedule — the upstream
//     dataset is targeted instead; but it emits objects.upserted/updated/
//     deleted ontology events that are a real, addressable trigger source)
//   sync → TRIGGER-ONLY  (decision Victor: a sync is an INGESTION mechanism,
//     NOT a build artifact — you build the DATASET it produces, which re-runs
//     the sync; the sync's completion is a monitorable trigger event. So a sync
//     is contracted away in the build walk, like a credential.)
//   everything else (credential/source, link_type, graph, page, dashboard,
//     notebook, mapping, action_type, file, workflow) → neither.
//
// Tabular-vs-finetune discriminator: metadata.model_type === 'classical'
// (the established sentinel; StudioTab hides classical runs with the inverse).
// ═══════════════════════════════════════════════════════════════════

interface ArtifactLike { type: string; metadata?: Record<string, any> | null; }

/** Types the platform can build/refresh, regardless of metadata. `sync` is NOT
 *  here — a sync is the dataset's ingestion mechanism, not a build target. */
const ALWAYS_TARGET_TYPES: ReadonlySet<string> = new Set([
  'dataset', 'unstructured_dataset', 'media_set', 'table_export',
]);

/** Model node types whose target-ability depends on being tabular/classical. */
const MODEL_TYPES: ReadonlySet<string> = new Set(['trained_model', 'training_run']);

/** Types that emit a committed dataset_transactions event (or a sync run). */
const TX_EMITTING_TYPES: ReadonlySet<string> = new Set([
  'dataset', 'unstructured_dataset', 'media_set', 'sync',
]);

/** Types that emit a non-transaction monitorable event (ontology change stream). */
const EVENT_EMITTING_TYPES: ReadonlySet<string> = new Set(['object_type']);

/** Can a schedule BUILD this artifact (be its target)? */
export function canBeTarget(node: ArtifactLike | null | undefined): boolean {
  if (!node) return false;
  if (ALWAYS_TARGET_TYPES.has(node.type)) return true;
  if (MODEL_TYPES.has(node.type)) return node.metadata?.model_type === 'classical';
  return false;
}

/** Can this artifact's update fire a schedule (be its trigger)? */
export function canBeTrigger(node: ArtifactLike | null | undefined): boolean {
  if (!node) return false;
  return TX_EMITTING_TYPES.has(node.type) || EVENT_EMITTING_TYPES.has(node.type);
}

/** Selectable into a schedule at all (popover/right-rail appears). */
export function isSchedulable(node: ArtifactLike | null | undefined): boolean {
  return canBeTarget(node) || canBeTrigger(node);
}

/** Back-compat alias — `isBuildable` === `canBeTarget`. */
export const isBuildable = canBeTarget;

/** Can this artifact be a connecting-build INPUT boundary? Same nature as a
 *  target — a buildable dataset the connecting build stops at (and excludes). */
export const canBeInput = canBeTarget;

// ── Server-side type-level allowlists (defense-in-depth; no metadata needed) ──
// The client enforces the full predicate incl. the classical-model nuance; the
// server rejects gross role violations (e.g. object_type as target, table_export
// as trigger) using type alone.
export const TARGETABLE_TYPES: ReadonlySet<string> = new Set([
  ...ALWAYS_TARGET_TYPES, ...MODEL_TYPES,
]);
export const TRIGGERABLE_TYPES: ReadonlySet<string> = new Set([
  ...TX_EMITTING_TYPES, ...EVENT_EMITTING_TYPES,
]);
