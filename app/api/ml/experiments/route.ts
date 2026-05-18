// app/api/ml/experiments/route.ts
//
// UI: List experiments.
//
// GET /api/ml/experiments
//   → { experiments }
//
// Auth: Clerk session (requirePermission)

import { NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';

interface ExperimentRow {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export async function GET() {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    try {
      const { data, error } = await supabaseRLS
        .from('ml_experiments')
        .select('id, workspace_id, name, description, created_by, created_at, updated_at')
        .eq('workspace_id', ctx.workspaceId)
        .order('updated_at', { ascending: false })
        .limit(200)
        .returns<ExperimentRow[]>();

      if (error) throw new MLError('INTERNAL_ERROR', error.message, { cause: error });

      const experiments = (data ?? []).map((r) => ({
        id: r.id,
        workspaceId: r.workspace_id,
        name: r.name,
        description: r.description,
        createdBy: r.created_by,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

      return NextResponse.json({ experiments });
    } catch (err) {
      return mlErrorResponse(err);
    }
  });
}
