// app/api/notebooks/[id]/lab/_diagnose/route.ts
//
// GET /api/notebooks/:id/lab/_diagnose  → JSON report
//
// Diagnostic endpoint that fetches the user-server's lab page HTML
// (server-side, with the platform token) and looks for the sentinel
// markers each Storely-injected extension plants. Designed to answer
// "is the snippet-bridge actually present in the iframe HTML?"
// without making the operator switch to the iframe DevTools console.
//
// Hit it from the browser (you're already authenticated via Clerk):
//   /api/notebooks/<id>/lab/_diagnose
//
// Interpretation:
//   themeBridge.injected=true,  snippetBridge.injected=true
//     → Both extensions are loaded; if the picker still doesn't auto-
//       insert, the bug is JS-runtime (allowlist mismatch, JupyterLab
//       API drift, etc.). Open the iframe console.
//
//   themeBridge.injected=true,  snippetBridge.injected=false
//     → Theme bridge was patched into LabHandler but snippet-bridge
//       wasn't. The pip install / extension activation failed for
//       snippet-bridge specifically. Check Railway build logs for
//       the snippet-bridge install step.
//
//   both injected=false
//     → No extension is patching LabHandler. Either both extensions
//       failed to install, or the LabHandler.write monkey-patch
//       isn't applying (JupyterLab API breakage).
//
//   allowlistInjected=true with empty allowlist value
//     → Extensions loaded but STORELY_BRIDGE_ORIGINS env var is
//       empty. NEXT_PUBLIC_APP_URL on the Hub deployment is missing
//       or doesn't match where the parent runs.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getNotebookById, notebookErrorResponse } from '@/lib/notebooks';
import { fetchLabHtml } from '@/lib/notebooks/jupyterContents';
import { HubError } from '@/lib/notebooks/jupyterContents.errors';

function extractAllowlist(html: string): string | null {
  // The injected JS sets either `window.__storelyAllowedOrigins = [...]`
  // or `window.__storelyAllowedOrigins = (window.__storelyAllowedOrigins || []).concat([...])`.
  // Match the JSON array literal — the array body is what tells us
  // whether NEXT_PUBLIC_APP_URL propagated.
  const m = html.match(/__storelyAllowedOrigins[^[]*(\[[^\]]*\])/);
  return m ? m[1] : null;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    try {
      const notebook = await getNotebookById(supabaseRLS, id);
      const owner = notebook.createdBy ?? ctx.userId;

      const html = await fetchLabHtml({
        clerkUserId: owner,
        notebookId: id,
      });

      const allowlist = extractAllowlist(html);

      const report = {
        ok: true,
        notebookId: id,
        owner,
        htmlBytes: html.length,
        bodyClosingFound: html.includes('</body>'),
        themeBridge: {
          injected: html.includes('__storelyThemeBridge'),
        },
        snippetBridge: {
          injected: html.includes('__storelySnippetBridge'),
          tabsEventsHook: html.includes('__storelyTabsEventsWired'),
        },
        allowlist: {
          injected: html.includes('__storelyAllowedOrigins'),
          value: allowlist,
        },
        verdict: deriveVerdict(html, allowlist),
      };

      return NextResponse.json(report, {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch (err) {
      if (err instanceof HubError) {
        return NextResponse.json(
          { ok: false, error: err.code, message: err.message },
          { status: 502 },
        );
      }
      return notebookErrorResponse(err);
    }
  });
}

function deriveVerdict(html: string, allowlist: string | null): string {
  const theme = html.includes('__storelyThemeBridge');
  const snippet = html.includes('__storelySnippetBridge');
  if (!theme && !snippet) {
    return 'BOTH_EXTENSIONS_MISSING — LabHandler patch is not applying. Check Hub build logs for pip install errors and verify both extensions are installed in the running image.';
  }
  if (theme && !snippet) {
    return 'SNIPPET_BRIDGE_ONLY_MISSING — theme-bridge patches LabHandler but snippet-bridge does not. The pip install of services/jupyterhub/extensions/snippet-bridge failed in the Hub image, OR _load_jupyter_server_extension raised an import error specific to snippet-bridge. Check Hub startup logs for the warning line.';
  }
  if (!theme && snippet) {
    return 'THEME_BRIDGE_MISSING_BUT_SNIPPET_PRESENT — unusual, only matters if you also use dark-mode toggling.';
  }
  // Both present.
  const allowlistEmpty = !allowlist || allowlist === '[]' || allowlist.trim() === '[]';
  if (allowlistEmpty) {
    return 'EXTENSIONS_PRESENT_BUT_ALLOWLIST_EMPTY — STORELY_SNIPPET_BRIDGE_ORIGINS resolved to empty. Set NEXT_PUBLIC_APP_URL on the Hub deployment to the parent app URL(s).';
  }
  return 'EXTENSIONS_PRESENT — bridge JS should be running. If the picker still does not auto-insert, the bug is at runtime: open the iframe console and look for [storely-snippet-bridge] warnings, or check if the parent origin matches the allowlist.';
}
