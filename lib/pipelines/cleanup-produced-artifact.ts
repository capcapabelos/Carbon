// lib/pipelines/cleanup-produced-artifact.ts
// ═══════════════════════════════════════════════════════════════════
// Client-side helper for tearing down the artifact a pipeline output
// produced when the user removes that output node from the canvas.
//
// Without this, deleting a `pipeline_output` node strips it from
// `spec.nodes` (auto-save handles that) but the produced dataset
// or object_type lingers in `datasets` / `object_types` + their
// `project_files` rows — the Files tab fills up with orphans the
// user thought they deleted.
//
// We reuse the existing artifact DELETE endpoints rather than
// duplicating their cascade logic:
//   • `DELETE /api/datasets` body=`{ datasetId }` — archives linked
//     objects, deletes dataset_rows / dataset_transactions / the
//     datasets row / the project_files row.
//   • `DELETE /api/model?id=<uuid>&resource=object_type` — cascades
//     through link_types / object_links / objects / object_extractions
//     / object_type_properties / the object_types row / project_files.
//
// Both are RLS-aware (workspace-scoped via the user's session cookie),
// so calling them client-side honours the same tenancy guard the
// canvas operates under — no admin pool, no defense-in-depth gap.
//
// Caller-side error policy: returns a result object rather than
// throwing. The canvas needs to know whether the delete succeeded
// (so it can release the optimistic node-removal) or failed (so it
// can roll back + surface the error). A throw would force the
// caller into a try/catch wrapper for every invocation.
// ═══════════════════════════════════════════════════════════════════

export interface ProducedArtifactDescriptor {
  kind: 'dataset' | 'object_type';
  /** UUID of the produced artifact stored on the node's
   *  `producedDatasetId` / `producedObjectTypeId` field. */
  id: string;
}

export interface CleanupResult {
  ok: boolean;
  /** HTTP status from the underlying DELETE call. `0` for network /
   *  fetch failures that never reached the server. */
  status: number;
  /** Human-readable error message when `ok === false`. Bounded to
   *  the first 200 chars of the server response so we don't surface
   *  full HTML error pages in a toast. */
  error?: string;
}

/** Extract a produced artifact descriptor from a `pipeline_output`
 *  node's data, or return `null` when the node hasn't been deployed
 *  yet (no produced id is stamped). Lets the canvas treat the
 *  "delete an un-deployed output" case as a no-op — there's nothing
 *  to clean up server-side. */
export function inferProducedArtifact(
  nodeData: {
    kind?: 'dataset' | 'object_type';
    producedDatasetId?: string | null;
    producedObjectTypeId?: string | null;
  } | undefined,
): ProducedArtifactDescriptor | null {
  if (!nodeData) return null;
  if (nodeData.kind === 'dataset' && nodeData.producedDatasetId) {
    return { kind: 'dataset', id: nodeData.producedDatasetId };
  }
  if (nodeData.kind === 'object_type' && nodeData.producedObjectTypeId) {
    return { kind: 'object_type', id: nodeData.producedObjectTypeId };
  }
  return null;
}

/** Fires the appropriate DELETE call for the artifact kind. Catches
 *  network errors so the caller always receives a `CleanupResult`
 *  rather than an exception. */
export async function cleanupProducedArtifact(
  artifact: ProducedArtifactDescriptor,
): Promise<CleanupResult> {
  try {
    const res = artifact.kind === 'dataset'
      ? await fetch('/api/datasets', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ datasetId: artifact.id }),
        })
      : await fetch(
          `/api/model?id=${encodeURIComponent(artifact.id)}&resource=object_type`,
          { method: 'DELETE' },
        );

    if (!res.ok) {
      const raw = await res.text().catch(() => '');
      const tag = artifact.kind === 'dataset' ? 'Dataset' : 'Object type';
      return {
        ok: false,
        status: res.status,
        error: `${tag} cleanup failed (${res.status}): ${raw.slice(0, 200)}`,
      };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

/** UX helper — generates the confirm() prompt text for the artifact
 *  about to be cascade-deleted. Surfaces the artifact KIND + ID so
 *  the user knows exactly what's about to be torn down. ID is
 *  truncated to the first 8 chars to keep the prompt readable. */
export function deletionConfirmMessage(
  artifact: ProducedArtifactDescriptor,
  outputName: string,
): string {
  const kindLabel = artifact.kind === 'dataset' ? 'dataset' : 'object type';
  const shortId = artifact.id.slice(0, 8);
  return (
    `Delete the output "${outputName}" and its produced ${kindLabel} ` +
    `(${shortId}…)?\n\n` +
    `This also removes all rows / objects it contains. ` +
    `The action can't be undone.`
  );
}
