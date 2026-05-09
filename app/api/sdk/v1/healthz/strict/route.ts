// app/api/sdk/v1/healthz/strict/route.ts
//
// GET /api/sdk/v1/healthz/strict
// Auth: Authorization: Bearer <kernel JWT>
// → 200 { ok: true,  checks: [...] }    todo OK
// → 503 { ok: false, checks: [...] }    al menos un componente falla
//
// Pre-flight self-check del Frente A. La SDK Python lo invoca una
// vez por sesión de kernel antes de la primera operación real. Si
// devuelve 503, la SDK aborta con NodeDeploymentError listando los
// componentes que faltan, en vez de dejar al usuario chocarse con
// 500s opacos cuando una migración no se aplicó.
//
// Componentes verificados (ver sdk_healthz_strict() en
// 20260635_sdk_healthz_strict_function.sql):
//   · Columnas críticas de sdk_dataset_transactions y datasets.
//   · RPCs SDK presentes (commit/append/abort + record_schema_version).
//   · Bucket dataset-files.
//   · FK legacy de dataset_rows.transaction_id NO presente.
//
// Auth: kernel JWT (mismo gating que el resto de /api/sdk/v1/*).
// Que un kernel pueda saber el estado de su propia infraestructura
// es el contrato del paradigma — no es info filtrable.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';

interface HealthCheck {
  component: string;
  ok: boolean;
  detail: string;
}

interface HealthzResponse {
  ok: boolean;
  checks: HealthCheck[];
  /** When ok=false, the names of the components that failed. The
   *  Python SDK uses this directly in the NodeDeploymentError
   *  exception's `missing` attribute. */
  missing: string[];
}

export const GET = withSdkInstrumentation(
  'GET /healthz/strict',
  async (req: NextRequest) => {
    const auth = await authenticateSdkRequest(req);
    if (!auth.ok) return auth.response;
    setSdkRequestScope({ workspaceId: auth.claims.ws });

    const { data, error } = await supabaseAdmin.rpc('sdk_healthz_strict');
    if (error) {
      return sdkError(
        'INTERNAL_ERROR',
        `healthz check failed to execute: ${error.message}`,
      );
    }

    const checks = ((data ?? []) as HealthCheck[]).map((c) => ({
      component: String(c.component ?? ''),
      ok: !!c.ok,
      detail: String(c.detail ?? ''),
    }));

    const missing = checks.filter((c) => !c.ok).map((c) => c.component);

    // M5.2: Inline branch paradigm checks
    try {
      // 1. Check for orphan branch_ids in transactions (should be 0 because it's NOT NULL now, but we verify)
      const { count: orphanTxnCount } = await supabaseAdmin
        .from('sdk_dataset_transactions')
        .select('*', { count: 'exact', head: true })
        .is('branch_id', null);

      checks.push({
        component: 'branch_paradigm_txn_branch_id',
        ok: orphanTxnCount === 0,
        detail: `Found ${orphanTxnCount ?? 'unknown'} transactions with null branch_id`,
      });

      // 2. Check for terminal PRs with incoherent timestamps (merged without merged_at OR closed without closed_at)
      const { count: invalidPrCount } = await supabaseAdmin
        .from('pull_requests')
        .select('*', { count: 'exact', head: true })
        .or('and(state.eq.merged,merged_at.is.null),and(state.eq.closed,closed_at.is.null)');

      checks.push({
        component: 'branch_paradigm_pr_timestamps',
        ok: invalidPrCount === 0,
        detail: `Found ${invalidPrCount ?? 'unknown'} terminal PRs with incoherent timestamps`,
      });

      // 3. Check for notebooks pointing to non-active branches
      // Using an inner join to fetch the branch state.
      const { data: notebooksWithBranch } = await supabaseAdmin
        .from('notebooks')
        .select('id, current_branch_id, workspace_branches!inner(state)')
        .not('current_branch_id', 'is', null);

      // We have to filter in memory since we can't easily filter on the joined table's column in a count query.
      const invalidNotebookCount = (notebooksWithBranch || []).filter(
        (nb: any) => nb.workspace_branches?.state !== 'active'
      ).length;

      checks.push({
        component: 'branch_paradigm_notebook_active_branch',
        ok: invalidNotebookCount === 0,
        detail: `Found ${invalidNotebookCount} notebooks pointing to non-active branches`,
      });

    } catch (err) {
      checks.push({
        component: 'branch_paradigm_inline_checks',
        ok: false,
        detail: `Failed to execute inline branch checks: ${err}`,
      });
    }

    const allOk = checks.every((c) => c.ok);
    if (!allOk) {
      // Update missing list if inline checks failed
      missing.push(...checks.filter((c) => !c.ok && !missing.includes(c.component)).map((c) => c.component));
    }

    const body: HealthzResponse = {
      ok: allOk,
      checks,
      missing,
    };

    return NextResponse.json(body, {
      status: allOk ? 200 : 503,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  },
);
