// lib/graphs/resolve-graph-id.ts
// ═══════════════════════════════════════════════════════════════════
// Helper to resolve a single graphId for a request when the new
// per-graph kuzu-service is enabled.
//
// Workspace-aware: ownership check now relies entirely on RLS. If the
// caller's JWT (org_id) doesn't have access to the workspace, RLS
// returns no row and we 404. If the caller is a member, the row is
// visible regardless of which user originally created it (Foundry-style
// shared workspace data).
//
// Migration story:
//   - Frontend hasn't been updated yet to pass graphId in every request.
//   - When KUZU_SERVICE_URL is enabled, the route layer needs to know
//     which graph to query.
//   - Workspaces with a single graph → auto-resolve transparently.
//   - Workspaces with multiple graphs → 400 asking for explicit graphId.
//
// This helper goes away once the frontend always sends graphId.
// ═══════════════════════════════════════════════════════════════════

import { supabaseRLS } from '@/lib/db/supabase-rls';

export type ResolveResult =
  | { ok: true; graphId: string }
  | { ok: false; status: number; error: string; message: string; details?: Record<string, unknown> };

/**
 * Returns the graphId to use for this request, scoped to the active
 * workspace (via RLS).
 *
 *   - If `requestedGraphId` is provided → verify it's visible (RLS).
 *     Hidden → 404 (never leak existence).
 *   - Otherwise look up graphs in the active workspace:
 *       - Exactly 1  → use it
 *       - 0          → 404 graph_not_found
 *       - 2+         → 400 ambiguous, demand explicit graphId
 */
export async function resolveGraphId(
  _userId: string, // kept in signature for backwards compat — RLS now handles tenancy
  requestedGraphId?: string,
): Promise<ResolveResult> {
  if (requestedGraphId) {
    // Visibility check: if RLS returns the row, the caller is in the
    // workspace that owns it. If not, 404.
    const { data, error } = await supabaseRLS
      .from('graph_explorer')
      .select('graph_id')
      .eq('graph_id', requestedGraphId)
      .maybeSingle();

    if (error) {
      return {
        ok: false,
        status: 500,
        error: 'graph_lookup_failed',
        message: error.message,
      };
    }
    if (!data) {
      return {
        ok: false,
        status: 404,
        error: 'graph_not_found',
        message: 'Graph does not exist or is not in your workspace',
      };
    }
    return { ok: true, graphId: requestedGraphId };
  }

  // Auto-resolve: list all graphs visible to current workspace.
  const { data, error } = await supabaseRLS
    .from('graph_explorer')
    .select('graph_id')
    .limit(2);

  if (error) {
    return {
      ok: false,
      status: 500,
      error: 'graph_lookup_failed',
      message: error.message,
    };
  }

  const rows = data ?? [];
  if (rows.length === 0) {
    return {
      ok: false,
      status: 404,
      error: 'graph_not_found',
      message: 'No imported graphs found in this workspace',
    };
  }
  if (rows.length > 1) {
    return {
      ok: false,
      status: 400,
      error: 'graph_id_required',
      message: 'Workspace has multiple graphs; specify graphId in request body',
    };
  }
  return { ok: true, graphId: String(rows[0].graph_id) };
}
