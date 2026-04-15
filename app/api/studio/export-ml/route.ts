// app/api/studio/export-ml/route.ts — v2 (workspace migration)
/**
 * Classical ML Model Export API
 *
 * GET /api/studio/export-ml?trainingRunId=X&format=json|csv
 *   → Returns model config, metrics, and feature importance as a downloadable file
 *
 * v2: Clerk Organizations + RLS — auth via requirePermission, training-run
 * visibility enforced by RLS on project_files.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = request.nextUrl.searchParams;
  const trainingRunId = sp.get('trainingRunId');
  const format = sp.get('format') || 'json';

  if (!trainingRunId) {
    return NextResponse.json({ error: 'trainingRunId required' }, { status: 400 });
  }

  const { data: run, error } = await supabaseRLS
    .from('project_files')
    .select('name, metadata')
    .eq('id', trainingRunId)
    .single();

  if (error || !run) {
    return NextResponse.json({ error: 'Training run not found' }, { status: 404 });
  }

  const meta = run.metadata || {};
  const metrics = meta.metrics || {};
  const config = meta.config || {};
  const safeName = (run.name || 'model').replace(/[^a-zA-Z0-9_-]/g, '_');

  if (format === 'csv') {
    const lines = ['metric,value'];
    const add = (k: string, v: any) => { if (v !== undefined && v !== null) lines.push(`${k},${v}`); };

    lines.push(`name,${run.name}`);
    lines.push(`algorithm,${meta.base_model_name || meta.base_model}`);
    lines.push(`task,${config.ml_task || ''}`);
    add('target', config.target_column);
    add('accuracy', metrics.accuracy);
    add('f1', metrics.f1);
    add('precision', metrics.precision);
    add('recall', metrics.recall);
    add('rmse', metrics.rmse);
    add('mae', metrics.mae);
    add('r2', metrics.r2);
    add('mape', metrics.mape);
    add('cluster_count', metrics.cluster_count);
    add('anomaly_count', metrics.anomaly_count);
    add('train_size', metrics.train_size);
    add('test_size', metrics.test_size);
    add('training_time_ms', metrics.training_time_ms);

    if (metrics.feature_importance?.length > 0) {
      lines.push('', 'feature,importance');
      for (const f of metrics.feature_importance) {
        lines.push(`${f.name},${f.score.toFixed(4)}`);
      }
    }

    return new NextResponse(lines.join('\n'), {
      headers: {
        'Content-Type': 'text/csv',
        'Content-Disposition': `attachment; filename="${safeName}_metrics.csv"`,
      },
    });
  }

  // JSON
  const exportData = {
    name: run.name,
    trainingRunId,
    algorithm: meta.base_model_name || meta.base_model,
    task: config.ml_task,
    target_column: config.target_column,
    feature_columns: (metrics.feature_importance || []).map((f: any) => f.name),
    config,
    metrics: {
      accuracy: metrics.accuracy, f1: metrics.f1, precision: metrics.precision, recall: metrics.recall,
      rmse: metrics.rmse, mae: metrics.mae, r2: metrics.r2, mape: metrics.mape,
      cluster_count: metrics.cluster_count, cluster_sizes: metrics.cluster_sizes,
      anomaly_count: metrics.anomaly_count, anomaly_percentage: metrics.anomaly_percentage,
      confusion_matrix: metrics.confusion_matrix,
      train_size: metrics.train_size, test_size: metrics.test_size,
      training_time_ms: metrics.training_time_ms,
    },
    feature_importance: metrics.feature_importance || [],
    exported_at: new Date().toISOString(),
  };

  return new NextResponse(JSON.stringify(exportData, null, 2), {
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="${safeName}_model.json"`,
    },
  });
}
