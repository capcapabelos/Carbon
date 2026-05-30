// app/api/notebooks/[id]/adapter/route.ts
//
// CRUD for the notebook's adapter-state pointer (the three columns
// added in migration 20260926). The Training Studio "Import from a
// notebook" picker reads this state DB-first so it doesn't have to
// list the named-server filesystem on every scan.
//
//   GET    /api/notebooks/:id/adapter   → { adapter: state | null }
//   POST   /api/notebooks/:id/adapter   { className, fileName }  → { adapter }
//   DELETE /api/notebooks/:id/adapter                            → 204
//
// `id` accepts either notebooks.id or project_files.id (file_id) —
// the helpers under lib/notebooks resolve both. Picker / AliasSidebar
// hand back the file row's id; the publish path uses the canonical id.
//
// Auth: view tier for GET, write tier for POST + DELETE. RLS on the
// notebooks table gates cross-workspace access; we don't add a
// dedicated policy.

import { NextRequest, NextResponse } from 'next/server';

import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { notebookErrorResponse } from '@/lib/notebooks';
import {
  adapterStateOf,
  forgetNotebookAdapter,
  recordNotebookAdapter,
} from '@/lib/notebooks/adapters';
import { getNotebookByIdOrFileId } from '@/lib/notebooks/queries';

// Validate inputs before they reach the helpers. Python identifiers
// for the class name (matches what AliasSidebar / ADAPTER_CLASS_RE
// would emit), and a constrained filename pattern that mirrors the
// `<alias>_adapter.py` convention without permitting traversal or
// odd characters.
const PY_IDENT_RE = /^[A-Z][A-Za-z0-9_]*$/;
const ADAPTER_FILE_RE = /^[A-Za-z_][A-Za-z0-9_]*_adapter\.py$/;

interface RecordRequestBody {
  className?: unknown;
  fileName?: unknown;
  kind?: unknown;
}

// ─────────────────────────────────────────────────────────────────
// GET — read current adapter state
// ─────────────────────────────────────────────────────────────────

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) {
      return NextResponse.json({ error: 'id_required' }, { status: 400 });
    }

    try {
      const notebook = await getNotebookByIdOrFileId(supabaseRLS, id);
      return NextResponse.json({ adapter: adapterStateOf(notebook) });
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}

// ─────────────────────────────────────────────────────────────────
// POST — record / refresh the adapter pointer
// ─────────────────────────────────────────────────────────────────

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) {
      return NextResponse.json({ error: 'id_required' }, { status: 400 });
    }

    let body: RecordRequestBody;
    try {
      body = (await request.json()) as RecordRequestBody;
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const className = typeof body.className === 'string' ? body.className.trim() : '';
    const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : '';
    if (!className || !fileName) {
      return NextResponse.json(
        { error: 'invalid_body', message: 'className and fileName are both required' },
        { status: 400 },
      );
    }
    if (!PY_IDENT_RE.test(className)) {
      return NextResponse.json(
        { error: 'invalid_class_name', message: 'className must look like a Python class (Capitalised identifier)' },
        { status: 400 },
      );
    }
    if (!ADAPTER_FILE_RE.test(fileName)) {
      return NextResponse.json(
        { error: 'invalid_file_name', message: 'fileName must match <slug>_adapter.py with no path separators' },
        { status: 400 },
      );
    }
    const kind =
      body.kind === 'external' ? 'external'
      : body.kind === 'upload' || body.kind === undefined ? 'upload'
      : null;
    if (kind === null) {
      return NextResponse.json(
        { error: 'invalid_kind', message: "kind must be 'upload', 'external', or omitted" },
        { status: 400 },
      );
    }

    try {
      const notebook = await recordNotebookAdapter(supabaseRLS, {
        notebookIdOrFileId: id,
        className,
        fileName,
        kind,
      });
      return NextResponse.json({ adapter: adapterStateOf(notebook) });
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}

// ─────────────────────────────────────────────────────────────────
// DELETE — clear the adapter pointer
// ─────────────────────────────────────────────────────────────────

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) {
      return NextResponse.json({ error: 'id_required' }, { status: 400 });
    }

    try {
      await forgetNotebookAdapter(supabaseRLS, id);
      return new NextResponse(null, { status: 204 });
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}
