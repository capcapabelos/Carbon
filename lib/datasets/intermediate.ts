// lib/datasets/intermediate.ts
// ═══════════════════════════════════════════════════════════════════
// SSOT for the "intermediate dataset" distinction (Foundry paradigm).
//
// An INTERMEDIATE dataset is the structural output of a pipeline
// operation (transform / join / split / model) that exists only to feed
// downstream steps — utilitarian scaffolding, not a deliberate artifact.
// A DELIBERATE dataset is one the user named on purpose: a pipeline
// `output` node, an ingested / uploaded / SDK dataset.
//
// The distinction ALREADY lives in `datasets.service` — every birth
// stamps it (transform/join/split → 'transform_path', model →
// 'model_predictions', output → 'pipeline_output', ingest → connector
// id, upload → 'upload', SDK → 'manual'). This module is the single
// place that decides intermediacy from that field, so every read filter
// and renderer agrees. The companion denormalised mirror lives in
// `project_files.metadata` (the same `service` value, written in the
// same INSERT) so surfaces that only touch project_files can branch
// without joining `datasets`.
//
// ORTHOGONAL to `datasets.kind` (the transient/reaper axis, P4a): an
// intermediate is usually `kind='standard'` (permanent); only the
// disk/memory checkpoint tier marks it `kind='checkpoint'`. Never
// conflate the two.
//
// ── THE UTILITY-ONLY INVARIANT (SSOT) ──────────────────────────────
// Intermediates are UTILITY-ONLY: bridges between transform/join/split/
// model steps and a substrate for lineage/traceability. They are NEVER
// browse-pickable as a data source for a downstream CONSUMER (graphs,
// dashboards, object-type backing, training, pipeline "Add data"…). The
// ONLY sanctioned bridge from a pipeline intermediate to first-class,
// reusable "fuel" is a DELIBERATE pipeline `output` node — which is born
// stamped `service='pipeline_output'` (NOT in INTERMEDIATE_SERVICES) and
// is therefore visible everywhere a deliberate dataset is.
//
// Two independent guards uphold this; consumer pickers MUST rely on at
// least one and add NO new path that bypasses both:
//   1. Read-filter (P-c): browse/list/search routes push
//      KEEP_NON_INTERMEDIATE_* into the query (see /api/datasets and
//      /api/projects). Opt back in ONLY with ?includeIntermediates=true
//      (canvas source-reuse) or an explicit intermediate `service=` by
//      name. By-id / by-file_id lookups are deliberately UNFILTERED
//      (lineage/traceability) — never wire a by-id lookup into a browse
//      picker.
//   2. Structural: intermediates are born with `credential_id = NULL`
//      (createDatasetArtifact omits it), so any `.eq('credential_id', …)`
//      picker (the connector-scoped graph/source pickers) cannot surface
//      them even if guard #1 were absent.
//
// A picker that lists dataset candidates WITHOUT a credentialId AND
// WITHOUT going through a KEEP_NON_INTERMEDIATE_* route — or that accepts
// a pasted/typed dataset id as a source — would LEAK. Audit any such
// surface against this invariant before shipping.
// ═══════════════════════════════════════════════════════════════════

/** `datasets.service` values that denote a structural pipeline
 *  intermediate. The single source of truth — extend HERE if a future
 *  birth splits e.g. 'join_output' / 'split_output' out of
 *  'transform_path'.
 *
 *  NOTE: the legacy runtime "materialize stack" path stamps
 *  `service='transform'` for a USER-NAMED derived dataset — deliberately
 *  EXCLUDED here (it's a named artifact, not utilitarian scaffolding).
 *  Revisit in this one place if that path should be hidden too. */
export const INTERMEDIATE_SERVICES: ReadonlySet<string> = new Set([
  'transform_path',
  'model_predictions',
  // A media set's / unstructured dataset's schema-only design-time row —
  // utilitarian scaffolding the canvas ensures so downstream artifacts can
  // source it; hide it from browse.
  'media_set',
  'unstructured_dataset',
]);

/** True when a `datasets.service` value denotes an intermediate. The
 *  backend source of truth — every read filter / classifier derives
 *  intermediacy from this. */
export function isIntermediateService(service?: string | null): boolean {
  return !!service && INTERMEDIATE_SERVICES.has(service);
}

/** True when a `project_files.metadata` blob denotes an intermediate
 *  dataset. Honours the optional `intermediate: true` convenience flag
 *  (stamped at birth from P-b onward) and falls back to the canonical
 *  `service` for rows born before the flag — so legacy rows discriminate
 *  with zero backfill. Use on surfaces that read project_files without
 *  joining datasets (the Files tree, search, breadcrumb). */
export function isIntermediateMetadata(
  metadata?: { intermediate?: unknown; service?: string | null } | null,
): boolean {
  if (!metadata) return false;
  if (metadata.intermediate === true) return true;
  return isIntermediateService(metadata.service ?? null);
}

// ── PostgREST filter fragments (P-c read filters) ───────────────────
// The browse surfaces hide intermediates by pushing the predicate into
// the query (never the renderer — avoids a TOCTOU 404 when a hidden row
// is later opened by id). These fragments are the SSOT for that filter
// so every surface drops exactly the same rows.

/** PostgREST value-list literal for `service [NOT] IN (...)`, e.g.
 *  `(transform_path,model_predictions)`. Values are plain identifiers, so
 *  no quoting is required. */
export const INTERMEDIATE_SERVICE_IN_LIST = `(${[...INTERMEDIATE_SERVICES].join(',')})`;

/** NULL-safe `.or(...)` predicate for the canonical `datasets` table
 *  (`service` column). KEEPS every row except intermediates; rows with a
 *  NULL service stay visible. */
export const KEEP_NON_INTERMEDIATE_DATASETS_OR =
  `service.is.null,service.not.in.${INTERMEDIATE_SERVICE_IN_LIST}`;

/** NULL-safe `.or(...)` predicate for MIXED-TYPE `project_files` browse
 *  queries (Files tree / search / omni-search). KEEPS every row except
 *  intermediate datasets — folders, graphs and deliberate datasets (whose
 *  `metadata->>'service'` is NULL or a non-intermediate value) are
 *  retained. The `is.null` arm is load-bearing: a plain `NOT IN` would
 *  evaluate to NULL for service-less rows and wrongly hide every folder. */
export const KEEP_NON_INTERMEDIATE_FILES_OR =
  `metadata->>service.is.null,metadata->>service.not.in.${INTERMEDIATE_SERVICE_IN_LIST}`;
