// lib/sdk/resolveDatasetForKernel.ts
//
// Resolve a `nameOrId` from a kernel-side SDK call to a concrete
// `datasets` row, with workspace tenancy enforced from the kernel
// JWT's `ws` claim.
//
// Resolution rules (intentionally narrower than lib/datasets/
// resolveDatasetId.ts — that helper accepts project_files.id and
// other UI-side aliases; here we only accept what `Dataset.get(...)`
// can legitimately receive from user code):
//
//   1. UUID-shaped string → `datasets.id` direct, then verify
//      `workspace_id === claims.ws`. If a UUID matches a row in a
//      different workspace, that's a `workspace_mismatch` (403), not
//      `not_found` (404) — distinguishing them helps the SDK raise
//      the right exception.
//
//   2. Anything else → `datasets.name` filtered by workspace_id.
//      Names that don't exist in the kernel's workspace are 404; the
//      kernel can't tell whether the same name exists elsewhere, by
//      design.
//
// Uses supabaseAdmin (service-role) — RLS policies are scoped to
// Clerk session cookies and a kernel JWT can't satisfy them. Tenancy
// is enforced explicitly here via the workspace_id filter.

import supabaseAdmin from '@/lib/db/client';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ResolvedDataset {
  id: string;
  name: string;
  workspaceId: string;
  schema: unknown;
  rowCount: number;
  /** Populated from `datasets.current_transaction_id` (the most-recent
   *  SDK commit, or the polling sync the migration backfilled from).
   *  `null` for datasets that have never been written. */
  currentTransactionId: string | null;
  /** ISO 8601; `null` for never-committed datasets. */
  lastCommittedAt: string | null;
  /** 'table' | 'page' | 'file'. Lets `Dataset.files()` reject
   *  non-tabular reads against a tabular dataset (and vice versa). */
  contentType: string | null;
}

export type ResolveResult =
  | { kind: 'found'; dataset: ResolvedDataset }
  | { kind: 'not_found' }
  | { kind: 'workspace_mismatch' };

export async function resolveDatasetForKernel(
  nameOrId: string,
  workspaceId: string,
): Promise<ResolveResult> {
  const ref = nameOrId.trim();
  if (!ref) return { kind: 'not_found' };

  const cols =
    'id, name, workspace_id, schema, row_count, current_transaction_id, last_committed_at, content_type';

  if (UUID_RE.test(ref)) {
    const { data } = await supabaseAdmin
      .from('datasets')
      .select(cols)
      .eq('id', ref)
      .maybeSingle();
    if (!data) return { kind: 'not_found' };
    if (data.workspace_id !== workspaceId) {
      return { kind: 'workspace_mismatch' };
    }
    return { kind: 'found', dataset: shape(data) };
  }

  const { data } = await supabaseAdmin
    .from('datasets')
    .select(cols)
    .eq('workspace_id', workspaceId)
    .eq('name', ref)
    .limit(1)
    .maybeSingle();
  if (!data) return { kind: 'not_found' };
  return { kind: 'found', dataset: shape(data) };
}

function shape(row: {
  id: string;
  name: string;
  workspace_id: string;
  schema: unknown;
  row_count: number | null;
  current_transaction_id: string | null;
  last_committed_at: string | null;
  content_type: string | null;
}): ResolvedDataset {
  return {
    id: row.id,
    name: row.name,
    workspaceId: row.workspace_id,
    schema: row.schema,
    rowCount: typeof row.row_count === 'number' ? row.row_count : 0,
    currentTransactionId: row.current_transaction_id ?? null,
    lastCommittedAt: row.last_committed_at ?? null,
    contentType: row.content_type ?? null,
  };
}
