// app/api/transform-paths/[id]/route.ts
//
// GET   /api/transform-paths/<id>
//   →   { transformPath }
//
// PATCH /api/transform-paths/<id>
//   Body: { widgetSnapshot? , name? }
//   →   { transformPath }
//
//   Saves the in-progress widget stack WITHOUT running Apply. Used
//   when the user edits widgets in the canvas and wants the changes
//   persisted — the canvas chip's "modified since last apply" badge
//   compares `updated_at` vs `applied_at` to detect dirty state.
//
//   `widgetSnapshot` accepts either:
//     - WidgetState[] (regular single-source transform_paths)
//     - JoinSpec object `{ kind: 'join', joinType, conditions, ... }`
//       (join transform_paths — `source_dataset_right IS NOT NULL`)
//   The PATCH doesn't enforce the shape against the row's
//   nullability — the Apply route is the gate, and the runtime
//   validator catches structural problems with a clear error.
//
//   Status NEVER changes here — that's the Apply route's job.
//
// DELETE /api/transform-paths/<id>
//   →   204 (no content)
//
//   Deletes the transform_path artifact. Cascades through the
//   project_files row; ON DELETE SET NULL on output_dataset_id leaves
//   the materialised dataset intact (it stays browsable in the Files
//   tab as a regular dataset).

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

interface TransformPathRow {
  id: string;
  workspace_id: string;
  file_id: string;
  pipeline_id: string;
  source_dataset_id: string;
  output_branch: 'matched' | 'unmatched' | null;
}

// Split branch suffixes — duplicated from lib/pipelines/transformPaths.ts
// rather than imported so the route stays self-contained against runtime
// drift. Must stay in lockstep with the apply-side logic that creates
// these names initially. */
const SPLIT_MATCHED_SUFFIX = ' — matched';
const SPLIT_UNMATCHED_SUFFIX = ' — unmatched';

/** Auto-disambiguate `desired` against `taken` by appending " (N)" for
 *  the smallest N ≥ 2 that frees the slot. Returns `desired` unchanged
 *  when no conflict exists. */
function disambiguate(desired: string, taken: Set<string>): string {
  if (!taken.has(desired)) return desired;
  let n = 2;
  while (taken.has(`${desired} (${n})`)) n++;
  return `${desired} (${n})`;
}

/** Same shape as `disambiguate`, but for Split pairs: a base name is
 *  acceptable only when BOTH `${base} — matched` and `${base} — unmatched`
 *  are free. Returns the disambiguated base. */
function disambiguateSplitBase(desiredBase: string, taken: Set<string>): string {
  const fits = (b: string) =>
    !taken.has(`${b}${SPLIT_MATCHED_SUFFIX}`) &&
    !taken.has(`${b}${SPLIT_UNMATCHED_SUFFIX}`);
  if (fits(desiredBase)) return desiredBase;
  let n = 2;
  while (!fits(`${desiredBase} (${n})`)) n++;
  return `${desiredBase} (${n})`;
}

// ──────────────────────────────────────────────────────────── GET

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    const { data, error } = await supabaseRLS
      .from('transform_paths')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: 'fetch_failed', message: error.message }, { status: 500 });
    }
    if (!data) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    return NextResponse.json({ transformPath: data });
  });
}

// ──────────────────────────────────────────────────────────── PATCH

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    // Whitelist the fields we accept — `widget_snapshot` (jsonb) and
    // `name` (text). Status / counts / output_dataset_id only mutate
    // through the Apply route.
    //
    // widget_snapshot accepts both an array (WidgetState[] for regular
    // transforms) and an object (JoinSpec for joins). Anything else
    // (string, number, null) is rejected so a malformed body doesn't
    // silently overwrite a good snapshot.
    const updates: Record<string, unknown> = {};
    const snap = body?.widgetSnapshot;
    if (Array.isArray(snap) || (snap !== null && typeof snap === 'object')) {
      updates.widget_snapshot = snap;
    } else if (snap !== undefined) {
      return NextResponse.json(
        { error: 'invalid_widget_snapshot',
          message: 'widgetSnapshot must be an array of widgets or a JoinSpec object.' },
        { status: 400 },
      );
    }
    // Name handling is below — needs auto-disambiguation AND pair-aware
    // logic for splits, so it's branched out after the auth fetch. Here
    // we only validate shape.
    let nameUpdate: string | null = null;
    if (typeof body?.name === 'string') {
      const trimmed = body.name.trim();
      // Empty / whitespace-only → revert (caller's job to not display
      // the new value). The route accepts the request but doesn't
      // persist a name change.
      if (trimmed === '') {
        // fall through — nothing to do for `name`
      } else if (trimmed.length > 200) {
        return NextResponse.json({ error: 'name_too_long' }, { status: 400 });
      } else {
        nameUpdate = trimmed;
      }
    }

    if (Object.keys(updates).length === 0 && nameUpdate === null) {
      return NextResponse.json({ error: 'nothing_to_update' }, { status: 400 });
    }

    // Authorise the row before update.
    const { data: existing, error: fetchErr } = await supabaseRLS
      .from('transform_paths')
      .select('id, workspace_id, file_id, pipeline_id, source_dataset_id, output_branch')
      .eq('id', id)
      .maybeSingle<TransformPathRow>();
    if (fetchErr) {
      return NextResponse.json({ error: 'fetch_failed', message: fetchErr.message }, { status: 500 });
    }
    if (!existing) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    if (existing.workspace_id !== ctx.workspaceId) {
      return NextResponse.json({ error: 'not_in_workspace' }, { status: 403 });
    }

    // ── Rename branch ────────────────────────────────────────────
    // If a name change is requested, run auto-disambiguation against
    // the UNIQUE(pipeline_id, name) index. For Splits (output_branch !=
    // null) we treat the request as a BASE name and update both branch
    // rows atomically via a pg tx — single-statement UPDATEs from
    // supabaseRLS can't span two rows transactionally.
    let renameSideEffects: { fileIds: string[]; appliedName: string } | null = null;
    if (nameUpdate !== null) {
      const isSplit = existing.output_branch !== null;

      // Collect every name currently in this pipeline EXCLUDING the
      // row(s) we're about to rewrite — otherwise "rename to same
      // base" would always disambiguate trivially.
      const excludeIds: string[] = [existing.id];
      let siblingId: string | null = null;
      let siblingFileId: string | null = null;
      if (isSplit) {
        const { data: sibling, error: sibErr } = await supabaseRLS
          .from('transform_paths')
          .select('id, file_id')
          .eq('pipeline_id', existing.pipeline_id)
          .eq('source_dataset_id', existing.source_dataset_id)
          .eq('output_branch', existing.output_branch === 'matched' ? 'unmatched' : 'matched')
          .maybeSingle<{ id: string; file_id: string }>();
        if (sibErr) {
          return NextResponse.json(
            { error: 'sibling_lookup_failed', message: sibErr.message },
            { status: 500 },
          );
        }
        if (sibling) {
          excludeIds.push(sibling.id);
          siblingId = sibling.id;
          siblingFileId = sibling.file_id;
        }
      }
      const { data: takenRows, error: takenErr } = await supabaseRLS
        .from('transform_paths')
        .select('name')
        .eq('pipeline_id', existing.pipeline_id)
        .not('id', 'in', `(${excludeIds.join(',')})`);
      if (takenErr) {
        return NextResponse.json(
          { error: 'taken_lookup_failed', message: takenErr.message },
          { status: 500 },
        );
      }
      const taken = new Set((takenRows ?? []).map((r) => r.name as string));

      if (isSplit) {
        const base = disambiguateSplitBase(nameUpdate, taken);
        const matchedName   = `${base}${SPLIT_MATCHED_SUFFIX}`;
        const unmatchedName = `${base}${SPLIT_UNMATCHED_SUFFIX}`;
        const thisIsMatched = existing.output_branch === 'matched';
        const thisName    = thisIsMatched ? matchedName : unmatchedName;
        const otherName   = thisIsMatched ? unmatchedName : matchedName;

        // Two-row UPDATE in one tx — use the runtime pool because the
        // supabase JS client lacks tx primitives.
        const { getRuntimePool } = await import('@/lib/pipelines/runtime');
        const pool = getRuntimePool();
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(
            `UPDATE transform_paths SET name = $1 WHERE id = $2`,
            [thisName, existing.id],
          );
          if (siblingId) {
            await client.query(
              `UPDATE transform_paths SET name = $1 WHERE id = $2`,
              [otherName, siblingId],
            );
          }
          await client.query('COMMIT');
        } catch (err: any) {
          await client.query('ROLLBACK').catch(() => { /* best-effort */ });
          return NextResponse.json(
            { error: 'rename_failed', message: err?.message ?? 'unknown' },
            { status: 500 },
          );
        } finally {
          client.release();
        }
        const fileIds = [existing.file_id];
        if (siblingFileId) fileIds.push(siblingFileId);
        renameSideEffects = { fileIds, appliedName: thisName };
      } else {
        const finalName = disambiguate(nameUpdate, taken);
        updates.name = finalName;
        renameSideEffects = { fileIds: [existing.file_id], appliedName: finalName };
      }
    }

    // ── Apply non-name updates (widget_snapshot) ────────────────
    let updatedRow: any = null;
    if (Object.keys(updates).length > 0) {
      const { data: updated, error: updErr } = await supabaseRLS
        .from('transform_paths')
        .update(updates)
        .eq('id', id)
        .select('*')
        .single();
      if (updErr || !updated) {
        return NextResponse.json(
          { error: 'update_failed', message: updErr?.message ?? 'unknown' },
          { status: 500 },
        );
      }
      updatedRow = updated;
    }

    // Mirror the (possibly-disambiguated) name to project_files so the
    // Files tab matches. For splits, fetch the freshly-updated pair and
    // mirror each branch's full suffixed name to its own project_files
    // row — best-effort: a failure here doesn't unwind the rename, the
    // Files tab will just look stale until something re-syncs it.
    if (renameSideEffects) {
      if (renameSideEffects.fileIds.length > 1) {
        const { data: pair } = await supabaseRLS
          .from('transform_paths')
          .select('file_id, name')
          .in('file_id', renameSideEffects.fileIds);
        for (const r of pair ?? []) {
          await supabaseRLS
            .from('project_files')
            .update({ name: r.name as string })
            .eq('id', r.file_id as string);
        }
      } else {
        await supabaseRLS
          .from('project_files')
          .update({ name: renameSideEffects.appliedName })
          .eq('id', existing.file_id);
      }
    }

    // Always return the freshest row state (re-fetch when only the name
    // changed via the pg-pool path, which bypassed the supabase write).
    if (!updatedRow) {
      const { data: refreshed } = await supabaseRLS
        .from('transform_paths')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      updatedRow = refreshed;
    }

    return NextResponse.json({ transformPath: updatedRow });
  });
}

// ──────────────────────────────────────────────────────────── DELETE

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    const { data: tp, error: fetchErr } = await supabaseRLS
      .from('transform_paths')
      .select('id, workspace_id, file_id')
      .eq('id', id)
      .maybeSingle<TransformPathRow>();
    if (fetchErr) {
      return NextResponse.json({ error: 'fetch_failed', message: fetchErr.message }, { status: 500 });
    }
    if (!tp) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    if (tp.workspace_id !== ctx.workspaceId) {
      return NextResponse.json({ error: 'not_in_workspace' }, { status: 403 });
    }

    // Deleting the project_files row cascades into the transform_paths
    // row (file_id FK, ON DELETE CASCADE). The output dataset survives
    // (output_dataset_id ON DELETE SET NULL) — it stays in the Files
    // tab as a regular dataset; admins can clean it up separately.
    const { error: delErr } = await supabaseRLS
      .from('project_files')
      .delete()
      .eq('id', tp.file_id);
    if (delErr) {
      return NextResponse.json(
        { error: 'delete_failed', message: delErr.message },
        { status: 500 },
      );
    }
    return new NextResponse(null, { status: 204 });
  });
}
