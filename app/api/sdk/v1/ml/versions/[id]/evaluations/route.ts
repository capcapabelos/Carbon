// app/api/sdk/v1/ml/versions/[id]/evaluations/route.ts
//
// SDK: Record an evaluation metric for a model version.
//
// POST /api/sdk/v1/ml/versions/:id/evaluations
//   body: { metricName: "accuracy", metricValue: 0.95 }
//   → 201 { evaluation }

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, { params }: RouteContext) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    const { id: versionId } = await params;

    let body: Record<string, unknown>;
    try { body = await req.json(); } catch {
      throw new MLError('INVALID_INPUT', 'Request body must be valid JSON');
    }

    const metricName = body.metricName;
    const metricValue = body.metricValue;

    if (typeof metricName !== 'string' || !metricName) {
      throw new MLError('INVALID_INPUT', '"metricName" is required');
    }
    if (typeof metricValue !== 'number') {
      throw new MLError('INVALID_INPUT', '"metricValue" must be a number');
    }

    const { data, error } = await supabaseAdmin
      .from('ml_version_evaluations')
      .insert({
        version_id: versionId,
        metric_name: metricName,
        metric_value: metricValue,
      })
      .select('id, version_id, metric_name, metric_value, created_at')
      .single<{
        id: string;
        version_id: string;
        metric_name: string;
        metric_value: number;
        created_at: string;
      }>();

    if (error) throw new MLError('INTERNAL_ERROR', `record evaluation failed: ${error.message}`, { cause: error });

    return NextResponse.json({
      evaluation: {
        id: data!.id,
        versionId: data!.version_id,
        metricName: data!.metric_name,
        metricValue: data!.metric_value,
        createdAt: data!.created_at,
      },
    }, { status: 201 });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
