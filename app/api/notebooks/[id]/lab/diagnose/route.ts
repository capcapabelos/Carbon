// app/api/notebooks/[id]/lab/diagnose/route.ts
//
// GET /api/notebooks/:id/lab/diagnose  → JSON report
//
// Diagnostic endpoint that fetches the user-server's lab page HTML
// (server-side, with the platform token) and looks for the sentinel
// markers each Storely-injected extension plants. Designed to answer
// "is the snippet-bridge actually present in the iframe HTML?"
// without making the operator switch to the iframe DevTools console.
//
// Hit it from the browser (you're already authenticated via Clerk):
//   /api/notebooks/<id>/lab/diagnose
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
import { fetchLabPage } from '@/lib/notebooks/jupyterContents';
import { HubError } from '@/lib/notebooks/jupyterContents.errors';

function extractAllowlist(html: string): string | null {
  // The injected JS sets either `window.__storelyAllowedOrigins = [...]`
  // or `window.__storelyAllowedOrigins = (window.__storelyAllowedOrigins || []).concat([...])`.
  // Match the JSON array literal — the array body is what tells us
  // whether NEXT_PUBLIC_APP_URL propagated.
  const m = html.match(/__storelyAllowedOrigins[^[]*(\[[^\]]*\])/);
  return m ? m[1] : null;
}

function extractTitle(html: string): string | null {
  const m = html.match(/<title[^>]*>([^<]*)<\/title>/i);
  return m ? m[1].trim() : null;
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

      // Try a few path variants — JupyterLab often serves at `/lab/`
      // (with trailing slash) while `/lab` may 302 or hit a stub.
      // The lab handler we monkey-patch only fires on the real lab
      // page, so the variant that returns the largest 2xx HTML is
      // the one we should be measuring.
      const variants = ['/lab', '/lab/', '/lab/tree'];
      const probes = await Promise.all(
        variants.map((suffix) =>
          fetchLabPage({ clerkUserId: owner, notebookId: id, pathSuffix: suffix })
            .then((p) => ({ ...p, error: null as string | null }))
            .catch((err) => ({
              path: suffix,
              status: 0,
              ok: false,
              contentType: null as string | null,
              body: '',
              error: err instanceof Error ? err.message : String(err),
            })),
        ),
      );

      const probesReport = probes.map((p) => {
        const html = p.body || '';
        return {
          path: p.path,
          status: p.status,
          ok: p.ok,
          contentType: p.contentType,
          htmlBytes: html.length,
          bodyClosingFound: html.includes('</body>'),
          title: extractTitle(html),
          // First 400 chars so we can tell at a glance whether this
          // is the real lab page, a Hub login redirect, or an error.
          headPreview: html.slice(0, 400),
          themeBridgeInjected: html.includes('__storelyThemeBridge'),
          snippetBridgeInjected: html.includes('__storelySnippetBridge'),
          tabsEventsHookInjected: html.includes('__storelyTabsEventsWired'),
          allowlistInjected: html.includes('__storelyAllowedOrigins'),
          allowlistValue: extractAllowlist(html),
          error: p.error,
        };
      });

      // Pick the variant most likely to be the actual lab page —
      // largest 2xx response with a closing body tag.
      const best = probesReport
        .filter((p) => p.ok && p.bodyClosingFound)
        .sort((a, b) => b.htmlBytes - a.htmlBytes)[0]
        ?? probesReport[0];

      const report = {
        ok: true,
        notebookId: id,
        owner,
        probedVariants: probesReport,
        bestVariant: best ? { path: best.path, htmlBytes: best.htmlBytes } : null,
        themeBridge: { injected: !!best?.themeBridgeInjected },
        snippetBridge: {
          injected: !!best?.snippetBridgeInjected,
          tabsEventsHook: !!best?.tabsEventsHookInjected,
        },
        allowlist: {
          injected: !!best?.allowlistInjected,
          value: best?.allowlistValue ?? null,
        },
        verdict: deriveVerdict(
          !!best?.themeBridgeInjected,
          !!best?.snippetBridgeInjected,
          best?.allowlistValue ?? null,
          probesReport,
        ),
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

function deriveVerdict(
  theme: boolean,
  snippet: boolean,
  allowlist: string | null,
  probes: Array<{ status: number; ok: boolean; htmlBytes: number; bodyClosingFound: boolean }>,
): string {
  // First, sanity-check that we got SOMETHING resembling a lab page.
  // A 5KB response with no closing body usually means we hit a Hub
  // login redirect or "server not running" interstitial, not the
  // real lab page. In that case the bridge presence question is
  // moot — we're not even looking at the right page.
  const anyLikelyLab = probes.some(
    (p) => p.ok && p.bodyClosingFound && p.htmlBytes > 20_000,
  );
  if (!anyLikelyLab) {
    return 'NO_LAB_PAGE_REACHED — none of the probed variants returned a real-sized lab HTML. Either the named server is paused, the platform token lacks access:servers scope, or JupyterHub is rerouting our request to a login/error page. Inspect each probedVariants entry: status, contentType, title and headPreview tell us which page we are actually getting.';
  }
  if (!theme && !snippet) {
    return 'BOTH_EXTENSIONS_MISSING — got the lab page but neither extension patched LabHandler. Check Hub startup logs for `storely-*-bridge: LabHandler patched` (presence) or `LabHandler import failed` warnings.';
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
