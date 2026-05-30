// app/api/ml/notebooks/[id]/scan/route.ts
//
// POST /api/ml/notebooks/:id/scan
//   →  200 {
//        status: 'ready' | 'no-adapter' | 'server-not-running' | 'unknown',
//        adapterClass?: string,
//        adapterFile?: string,
//      }
//
// Foundry-strict adapter gate, DB-first.
//
// Strategy (elegantly layered):
//
//   1. Read the notebook's adapter_class / adapter_file_name columns
//      (populated by AliasSidebar after it materialises the .py).
//      If non-null → return ready in O(1), no Hub call.
//
//   2. If the DB has no record, fall back to listing the named server's
//      root and scanning sibling `_adapter.py` files for a BaseAdapter
//      subclass. If we find one, write it back to DB so the next scan
//      hits Path 1.
//
//   3. (Self-heal) If DB says ready AND `adapter_last_verified_at` is
//      stale (>SELF_HEAL_INTERVAL_MS), do a cheap fileExists HEAD. If
//      the file disappeared, nullify the DB columns and return
//      no-adapter. Verification bumps `adapter_last_verified_at`.
//      Failures of the HEAD (Hub down, etc) are NOT considered a
//      negative result — we trust the DB if we can't confirm otherwise.
//
// Net result: the picker can scan even when the Hub is paused / 403'd
// — DB has the canonical truth. Hub is only consulted opportunistically
// to discover unknown adapters and to detect external deletions.

import { NextRequest, NextResponse } from 'next/server';

import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { detectAdapter } from '@/lib/ml/adapter-templates';
import {
  forgetNotebookAdapter,
  recordNotebookAdapter,
  touchAdapterVerification,
} from '@/lib/notebooks/adapters';
import {
  fileExistsInNotebook,
  listUserNotebookDir,
  readUserNotebookFile,
} from '@/lib/notebooks/jupyterContents';
import {
  HubError,
  HubNotFoundError,
  HubServerNotRunningError,
} from '@/lib/notebooks/jupyterContents.errors';
import { getNotebookByIdOrFileId } from '@/lib/notebooks/queries';

interface ScanResponse {
  status: 'ready' | 'no-adapter' | 'server-not-running' | 'unknown';
  adapterClass?: string;
  adapterFile?: string;
  /** Routing hint for the picker: 'upload' or 'external'. Present on
   *  'ready'. The import POST runs the authoritative contract check. */
  kind?: 'upload' | 'external';
}

/** How long a DB-side adapter record stays trusted without a fresh
 *  Hub verification. After this, the scan opportunistically HEADs the
 *  file to catch external deletions / renames. Picked to balance
 *  responsiveness (catching deletions quickly enough) against Hub
 *  chatter (every picker open shouldn't probe the Hub). */
const SELF_HEAL_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) {
      return NextResponse.json<ScanResponse>({ status: 'unknown' });
    }

    let notebook;
    try {
      notebook = await getNotebookByIdOrFileId(supabaseRLS, id);
    } catch {
      return NextResponse.json<ScanResponse>({ status: 'unknown' });
    }
    const owner = notebook.createdBy ?? ctx.userId;

    // ── Path 1: DB has the canonical record ─────────────────────
    if (notebook.adapterClass && notebook.adapterFileName) {
      // Optionally self-heal: if the record is stale, verify the
      // file still exists. Owner-guarded — we need the named server's
      // owner clerkId for the Hub call.
      const last = notebook.adapterLastVerifiedAt
        ? new Date(notebook.adapterLastVerifiedAt).getTime()
        : 0;
      const stale = Date.now() - last > SELF_HEAL_INTERVAL_MS;

      if (stale && owner) {
        try {
          const stillThere = await fileExistsInNotebook({
            clerkUserId: owner,
            notebookId: notebook.id,
            path: notebook.adapterFileName,
          });
          if (stillThere) {
            // Confirmed. Reset the cooldown without changing the
            // pointer (saves a row write when nothing changed).
            await touchAdapterVerification(supabaseRLS, notebook.id);
          } else {
            // File gone externally. Clear DB and report no-adapter.
            await forgetNotebookAdapter(supabaseRLS, notebook.id);
            return NextResponse.json<ScanResponse>({ status: 'no-adapter' });
          }
        } catch (err) {
          // HubServerNotRunningError / 502 / network: keep trusting
          // the DB. A real verification will happen next scan.
          if (!(err instanceof HubServerNotRunningError) && !(err instanceof HubError)) {
            // eslint-disable-next-line no-console
            console.warn('[ml/notebooks/scan] self-heal failed, trusting DB', err);
          }
        }
      }

      return NextResponse.json<ScanResponse>({
        status: 'ready',
        adapterClass: notebook.adapterClass,
        adapterFile: notebook.adapterFileName,
        kind: notebook.adapterKind ?? undefined,
      });
    }

    // ── Path 2: DB doesn't know, try the Hub ────────────────────
    if (!owner) {
      return NextResponse.json<ScanResponse>({ status: 'unknown' });
    }

    try {
      const entries = await listUserNotebookDir({
        clerkUserId: owner,
        notebookId: notebook.id,
      });
      const adapterPyFiles = entries
        .filter((e) => e.type === 'file' && /_adapter\.py$/.test(e.name))
        .map((e) => e.name)
        .sort();

      if (adapterPyFiles.length === 0) {
        return NextResponse.json<ScanResponse>({ status: 'no-adapter' });
      }

      for (const pyFile of adapterPyFiles) {
        try {
          const src = await readUserNotebookFile({
            clerkUserId: owner,
            notebookId: notebook.id,
            path: pyFile,
          });
          const detected = detectAdapter(src);
          if (detected && 'ambiguous' in detected) {
            // Both kinds present in one file — don't guess; the picker
            // surfaces 'no-adapter' so the user keeps exactly one.
            return NextResponse.json<ScanResponse>({ status: 'no-adapter' });
          }
          if (detected) {
            // Opportunistic write-back: persist what we found (incl. kind)
            // so future scans skip the Hub entirely.
            try {
              await recordNotebookAdapter(supabaseRLS, {
                notebookIdOrFileId: notebook.id,
                className: detected.className,
                fileName: pyFile,
                kind: detected.kind,
              });
            } catch (err) {
              // Cache-miss recovery write — failure is non-fatal.
              // eslint-disable-next-line no-console
              console.warn('[ml/notebooks/scan] DB write-back failed', err);
            }
            return NextResponse.json<ScanResponse>({
              status: 'ready',
              adapterClass: detected.className,
              adapterFile: pyFile,
              kind: detected.kind,
            });
          }
        } catch {
          // Skip unreadable file, keep looking.
        }
      }

      return NextResponse.json<ScanResponse>({ status: 'no-adapter' });
    } catch (err) {
      if (err instanceof HubServerNotRunningError) {
        return NextResponse.json<ScanResponse>({ status: 'server-not-running' });
      }
      if (err instanceof HubNotFoundError) {
        // Server never provisioned. The user can still create one by
        // opening the notebook tab — picker will say no-adapter
        // (not server-not-running, since there's no server to spawn).
        return NextResponse.json<ScanResponse>({ status: 'no-adapter' });
      }
      if (err instanceof HubError) {
        // eslint-disable-next-line no-console
        console.warn('[ml/notebooks/scan] hub error, returning unknown', {
          code: err.code,
          message: err.message,
        });
        return NextResponse.json<ScanResponse>({ status: 'unknown' });
      }
      // eslint-disable-next-line no-console
      console.error('[ml/notebooks/scan]', err);
      return NextResponse.json<ScanResponse>({ status: 'unknown' });
    }
  });
}
