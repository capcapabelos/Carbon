// app/api/sdk/v1/ml/experiments/route.ts
//
// SDK: List and create experiments.
//
// GET  /api/sdk/v1/ml/experiments
//   → { experiments }
// POST /api/sdk/v1/ml/experiments
//   body: { name, description? }
//   → 201 { experiment }

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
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

export async function GET(req: NextRequest) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    const { data, error } = await supabaseAdmin
      .from('ml_experiments')
      .select('id, workspace_id, name, description, created_by, created_at, updated_at')
      .eq('workspace_id', auth.claims.ws)
      .order('updated_at', { ascending: false })
      .limit(200)
      .returns<ExperimentRow[]>();

    if (error) throw new MLError('INTERNAL_ERROR', `list experiments failed: ${error.message}`, { cause: error });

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
}

export async function POST(req: NextRequest) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch {
      throw new MLError('INVALID_INPUT', 'Request body must be valid JSON');
    }

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) throw new MLError('INVALID_INPUT', '"name" is required');

    const { data, error } = await supabaseAdmin
      .from('ml_experiments')
      .insert({
        workspace_id: auth.claims.ws,
        name,
        description: typeof body.description === 'string' ? body.description : null,
        created_by: auth.claims.sub,
      })
      .select('id, workspace_id, name, description, created_by, created_at, updated_at')
      .single<ExperimentRow>();

    if (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new MLError('MODEL_NAME_TAKEN', `experiment "${name}" already exists`);
      }
      throw new MLError('INTERNAL_ERROR', `create experiment failed: ${error.message}`, { cause: error });
    }

    return NextResponse.json({
      experiment: {
        id: data!.id,
        workspaceId: data!.workspace_id,
        name: data!.name,
        description: data!.description,
        createdBy: data!.created_by,
        createdAt: data!.created_at,
        updatedAt: data!.updated_at,
      },
    }, { status: 201 });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
