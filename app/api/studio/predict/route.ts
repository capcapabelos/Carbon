// app/api/studio/predict/route.ts — v2 (workspace migration)
/**
 * Classical ML Prediction API
 *
 * POST /api/studio/predict
 *   Body: { trainingRunId, data: { col1: val1, ... } }
 *   → Loads serialized model from metadata (with LRU cache)
 *   → Preprocesses input using saved pipeline
 *   → Returns prediction + optional label + per-feature explanations
 *
 * v2: Clerk Organizations + RLS — auth via requirePermission, training-run
 * visibility enforced by RLS on project_files (workspace_id + created_by).
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { deserializeModel, getCachedModel, cacheModel } from '@/lib/training/model-store';
import type { SerializedModel } from '@/lib/training/model-store';

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  try {
    const { trainingRunId, data } = await request.json();

    if (!trainingRunId || !data) {
      return NextResponse.json({ error: 'trainingRunId and data required' }, { status: 400 });
    }

    // 1. Check cache
    let cached: any = getCachedModel(trainingRunId);

    if (!cached) {
      // 2. Fetch training run metadata — RLS scopes project_files to the
      //    active workspace, so no explicit created_by/user_id filter.
      const { data: run, error } = await supabaseRLS
        .from('project_files')
        .select('metadata')
        .eq('id', trainingRunId)
        .single();

      if (error || !run) {
        return NextResponse.json({ error: 'Training run not found' }, { status: 404 });
      }

      const serialized: SerializedModel = run.metadata?.model_artifact;
      if (!serialized) {
        return NextResponse.json({ error: 'No trained model found — train the model first' }, { status: 400 });
      }

      // 3. Deserialize
      const { model, predict, pipeline } = deserializeModel(serialized);

      const entry = {
        model,
        predict,
        pipeline,
        featureNames: serialized.featureNames,
        classLabels: serialized.classLabels,
      };

      cacheModel(trainingRunId, entry);
      cached = { ...entry, lastUsed: Date.now() };
    }

    // 4. Preprocess the input row
    const featureCols = cached.featureNames.filter((n: string) => !n.includes('_'));
    // For one-hot encoded features, use the original column names
    const allOrigCols = [...new Set(cached.featureNames.map((n: string) => n.split('_')[0]))];
    const inputRow = cached.pipeline.transformRow(data, allOrigCols.length > 0 ? allOrigCols : cached.featureNames);

    // 5. Predict
    const predictions = cached.predict([inputRow]);
    const pred = predictions[0];

    // 6. Build response
    const response: any = { prediction: pred };

    if (cached.classLabels && cached.classLabels.length > 0) {
      const labelIdx = Math.round(pred);
      response.label = cached.classLabels[labelIdx] || String(labelIdx);
      response.prediction = labelIdx;
    }

    return NextResponse.json(response);
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Prediction failed' }, { status: 500 });
  }
}
