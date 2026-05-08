// app/api/notebooks/[id]/lab/insert-cell/route.ts
//
// POST /api/notebooks/:id/lab/insert-cell
//   body: { tabPath: string; code: string }
//   → 200 { ok: true; cellIndex: number; totalCells: number }
//
// Phase 5 hardening: this endpoint is now the official "headless
// cell injection" lane. It complements the iframe postMessage
// bridge (services/jupyterhub/extensions/snippet-bridge) — when
// the bridge is degraded for any reason (extension not loaded,
// stale Hub image, restricted iframe context) the side-panel falls
// through to this route and writes the cell directly to the
// .ipynb on the named server's filesystem via Jupyter's contents
// API.
//
// The two paths are deliberately redundant: the bridge is fast
// (in-process, no HTTP) but fragile (depends on the singleuser
// extension); this route is slow but reliable. Side-panel callers
// should try the bridge first and fall back here on timeout.
//
// Generation contract: the ``code`` payload should be the verbatim
// output of one of the canonical builders in ``lib/sdk/snippets``.
// Server-side scripts that bypass the UI (e.g. a future automation)
// can build snippets the same way and POST them here.
//
// Auth: Clerk session via ``requirePermission('write')``. Notebook
// scope: the named server's filesystem is owned by the artifact's
// creator; this route resolves that owner from the notebook record
// and falls back to the caller for legacy rows without one.

import { NextRequest, NextResponse } from 'next/server';

import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getNotebookById, notebookErrorResponse } from '@/lib/notebooks';
import { appendCellToNotebook } from '@/lib/notebooks/jupyterContents';
import { HubError } from '@/lib/notebooks/jupyterContents.errors';

// Caps:
//   · MAX_CODE_BYTES — single cell payload upper bound. The kernel
//     can technically execute much larger cells but anything past
//     this is almost certainly a caller bug or abuse vector. Bytes
//     (not chars) so multibyte characters count fairly.
//   · TAB_PATH_RE — only accept paths that look like JupyterLab
//     workspace-relative .ipynb references. Rejects ``..`` traversal,
//     absolute paths, and shell-control bytes before they reach
//     ``appendCellToNotebook``.
const MAX_CODE_BYTES = 64 * 1024;
const TAB_PATH_RE = /^[A-Za-z0-9_./\- ]{1,512}\.ipynb$/;

interface InsertCellRequestBody {
  /** Workspace-relative path to the target .ipynb. Must end in
   *  ``.ipynb`` and not contain ``..`` segments. */
  tabPath: string;
  /** Python source for the new cell. UTF-8, ≤ 64 KB. */
  code: string;
}

function isInsertCellBody(value: unknown): value is InsertCellRequestBody {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.tabPath === 'string' && typeof v.code === 'string';
}

function bytesOf(s: string): number {
  return Buffer.byteLength(s, 'utf-8');
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    if (!isInsertCellBody(body)) {
      return NextResponse.json(
        { error: 'invalid_body', message: 'Body must be { tabPath: string, code: string }' },
        { status: 400 },
      );
    }

    const tabPath = body.tabPath.trim();
    const code = body.code;

    if (!tabPath) {
      return NextResponse.json({ error: 'tabPath_required' }, { status: 400 });
    }
    if (tabPath.includes('..') || !TAB_PATH_RE.test(tabPath)) {
      return NextResponse.json(
        {
          error: 'tabPath_invalid',
          message:
            'tabPath must be a workspace-relative .ipynb path with no parent traversal',
        },
        { status: 400 },
      );
    }
    if (!code) {
      return NextResponse.json({ error: 'code_required' }, { status: 400 });
    }
    const codeSize = bytesOf(code);
    if (codeSize > MAX_CODE_BYTES) {
      return NextResponse.json(
        {
          error: 'code_too_large',
          message: `Cell payload ${codeSize} bytes exceeds max ${MAX_CODE_BYTES}.`,
        },
        { status: 413 },
      );
    }

    try {
      const notebook = await getNotebookById(supabaseRLS, id);
      // Ownership: the named server is owned by the artifact's
      // creator; falls back to the current viewer for legacy rows.
      const owner = notebook.createdBy ?? ctx.userId;

      // eslint-disable-next-line no-console
      console.info('[insert-cell] → request', {
        notebookId: id,
        tabPath,
        owner,
        codeBytes: codeSize,
      });

      const result = await appendCellToNotebook({
        clerkUserId: owner,
        notebookId: id,
        ipynbPath: tabPath,
        code,
      });

      // eslint-disable-next-line no-console
      console.info('[insert-cell] ✓ success', {
        notebookId: id,
        tabPath,
        ...result,
      });

      return NextResponse.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof HubError) {
        // eslint-disable-next-line no-console
        console.error('[insert-cell] ✗ HubError', {
          notebookId: id,
          tabPath,
          code: err.code,
          message: err.message,
        });
        return NextResponse.json(
          { error: err.code, message: err.message },
          { status: 502 },
        );
      }
      // eslint-disable-next-line no-console
      console.error('[insert-cell] ✗ exception', {
        notebookId: id,
        tabPath,
        error: err instanceof Error ? err.message : err,
      });
      return notebookErrorResponse(err);
    }
  });
}
