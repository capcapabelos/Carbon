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
import { notebookErrorResponse } from '@/lib/notebooks';
import { getNotebookByIdOrFileId } from '@/lib/notebooks/queries';
import {
  appendCellToNotebook,
  fileExistsInNotebook,
  writeSeededNotebookFile,
} from '@/lib/notebooks/jupyterContents';
import {
  HubError,
  HubServerNotRunningError,
} from '@/lib/notebooks/jupyterContents.errors';
import { derivePythonVarName } from '@/lib/sdk/snippets';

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
   *  ``.ipynb`` and not contain ``..`` segments. Optional — when
   *  omitted, the endpoint defaults to the notebook's canonical
   *  `path` field (the primary .ipynb provisioned with the artifact).
   *  Callers that want to target a non-default tab still pass it. */
  tabPath?: string;
  /** Python source for the new cell. UTF-8, ≤ 64 KB. */
  code: string;
}

function isInsertCellBody(value: unknown): value is InsertCellRequestBody {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (typeof v.code !== 'string') return false;
  if (v.tabPath !== undefined && typeof v.tabPath !== 'string') return false;
  return true;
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

    const code = body.code;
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

    // Declared outside the try so the catch-block log statements can
    // include the resolved path. Filled in below once we have the
    // notebook row + canonical-path default.
    let tabPath = '';
    try {
      // Accept either notebooks.id or project_files.id (= file_id).
      // FileBrowserModal-driven flows hand us the file row's id; older
      // server-to-server callers hand notebooks.id. Both resolve to
      // the same row here.
      const notebook = await getNotebookByIdOrFileId(supabaseRLS, id);
      // Resolve a usable tabPath in priority order:
      //   1. caller's explicit body.tabPath
      //   2. notebook.path (legacy single-.ipynb pointer; nullable in
      //      Phase 3.4+ so commonly empty for modern rows)
      //   3. derive a slug from the notebook name + ".ipynb"
      // The third branch lets brand-new notebooks (no path tracked,
      // no .ipynb on disk yet) bootstrap themselves on first insert.
      tabPath = (body.tabPath?.trim() || notebook.path || '').trim();
      if (!tabPath) {
        const slug = derivePythonVarName(notebook.name, 'analysis');
        tabPath = `${slug}.ipynb`;
      }
      if (tabPath.includes('..') || !TAB_PATH_RE.test(tabPath)) {
        return NextResponse.json(
          {
            error: 'tabPath_invalid',
            message: 'tabPath must be a workspace-relative .ipynb path with no parent traversal',
          },
          { status: 400 },
        );
      }
      // Ownership: the named server is owned by the artifact's
      // creator; falls back to the current viewer for legacy rows.
      const owner = notebook.createdBy ?? ctx.userId;

      // If the target .ipynb doesn't exist yet, seed it with the
      // publish cell as cell #0 instead of appending. Matches the
      // mental model "Open in JupyterLab → I see my cell ready to
      // run" even for never-touched notebook artifacts.
      const exists = await fileExistsInNotebook({
        clerkUserId: owner,
        notebookId: notebook.id,
        path: tabPath,
      }).catch((err) => {
        // Re-throw server-down errors so the outer catch surfaces a
        // clean 409 — exists-check failures we just treat as "no" and
        // let the seed attempt below decide.
        if (err instanceof HubServerNotRunningError) throw err;
        return false;
      });

      if (!exists) {
        // eslint-disable-next-line no-console
        console.info('[insert-cell] → seeding fresh .ipynb', {
          notebookId: notebook.id,
          tabPath,
          owner,
          codeBytes: codeSize,
        });
        await writeSeededNotebookFile({
          clerkUserId: owner,
          notebookId: notebook.id,
          ipynbName: tabPath,
          code,
        });
        return NextResponse.json({
          ok: true,
          notebookId: notebook.id,
          tabPath,
          cellIndex: 0,
          totalCells: 1,
          seeded: true,
        });
      }

      // eslint-disable-next-line no-console
      console.info('[insert-cell] → request', {
        notebookId: id,
        tabPath,
        owner,
        codeBytes: codeSize,
      });

      // Use the resolved notebooks.id (not the URL param, which may
      // be a project_files.id) — the JupyterHub named server is keyed
      // by notebooks.id, so passing the file row's id here would 404
      // even when the row exists.
      const result = await appendCellToNotebook({
        clerkUserId: owner,
        notebookId: notebook.id,
        ipynbPath: tabPath,
        code,
      });

      // eslint-disable-next-line no-console
      console.info('[insert-cell] ✓ success', {
        notebookId: notebook.id,
        tabPath,
        ...result,
      });

      return NextResponse.json({ ok: true, notebookId: notebook.id, ...result });
    } catch (err) {
      if (err instanceof HubServerNotRunningError) {
        return NextResponse.json(
          {
            error: 'server_not_running',
            message: 'Notebook server is paused. Open the notebook tab once to spawn it, then retry.',
          },
          { status: 409 },
        );
      }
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
