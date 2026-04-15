// app/api/studio/train-classical/route.ts — v2.0 (workspace migration)
/**
 * Classical ML Training API — Full pipeline.
 *
 * POST /api/studio/train-classical
 *   Body: { trainingRunId }
 *
 * Pipeline:
 *   1. Fetch dataset rows from Supabase
 *   2. Profile data (stats, correlations, class balance)
 *   3. Preprocess (impute, encode, scale)
 *   4. AutoML (multi-algo grid search with k-fold CV)
 *   5. Serialize best model for fast predictions
 *   6. Compute explainability (correlation matrix, class balance)
 *   7. Save everything to training run metadata
 *
 * v2.0: Clerk Organizations + RLS
 *   - Auth via requirePermission('write'); no body.userId.
 *   - project_files and dataset_rows read/written through supabaseRLS —
 *     tenancy enforced by Postgres RLS policies.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { profileDataset } from '@/lib/training/data-profiler';
import { PreprocessingPipeline } from '@/lib/training/preprocessing';
import { runAutoML, runClusteringAutoML } from '@/lib/training/automl';
import { serializeModel } from '@/lib/training/model-store';
import { computeCorrelationMatrix, computeClassBalance } from '@/lib/training/explainability';

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  try {
    const { trainingRunId } = await request.json();

    if (!trainingRunId) {
      return NextResponse.json({ error: 'trainingRunId required' }, { status: 400 });
    }

    // 1. Fetch the training run (RLS-scoped)
    const { data: run, error: runErr } = await supabaseRLS
      .from('project_files')
      .select('id, metadata')
      .eq('id', trainingRunId)
      .single();

    if (runErr || !run) {
      return NextResponse.json({ error: 'Training run not found' }, { status: 404 });
    }

    const meta = run.metadata || {};
    const config = meta.config || {};
    const dataSources = meta.data_sources || [];

    if (dataSources.length === 0) {
      return NextResponse.json({ error: 'No dataset selected' }, { status: 400 });
    }

    const datasetId = dataSources[0].id;
    const task = config.ml_task || 'classification';
    const targetColumn = config.target_column || '';
    const algorithm = meta.base_model || 'random-forest';

    // 2. Update status
    await supabaseRLS.from('project_files').update({
      metadata: { ...meta, status: 'training', started_at: new Date().toISOString(), training_job: { status: 'running' } },
    }).eq('id', trainingRunId);

    // 3. Fetch dataset rows (RLS-scoped)
    const { data: rowData, error: rowErr } = await supabaseRLS
      .from('dataset_rows')
      .select('row_index, data')
      .eq('dataset_id', datasetId)
      .order('row_index', { ascending: true })
      .limit(10000);

    if (rowErr) {
      await markFailed(trainingRunId, meta, `Failed to fetch data: ${rowErr.message}`);
      return NextResponse.json({ error: `Failed to fetch data: ${rowErr.message}` }, { status: 500 });
    }

    const rows = (rowData || []).map(r => r.data).filter((r: any) => r && typeof r === 'object' && Object.keys(r).length > 0);

    if (rows.length < 2) {
      await markFailed(trainingRunId, meta, 'Not enough data rows');
      return NextResponse.json({ error: 'Not enough data rows (need at least 2)' }, { status: 400 });
    }

    console.log(`[train-classical] ${rows.length} rows, task="${task}", target="${targetColumn}", algo="${algorithm}"`);

    try {
      // ── 4. Data Profile ──
      const dataProfile = profileDataset(rows, { targetColumn, mlTask: task });

      // ── 5. Preprocess ──
      const pipeline = new PreprocessingPipeline();

      let X: number[][];
      let y: number[];
      let featureNames: string[];

      if (task === 'clustering' || task === 'anomaly-detection') {
        // No target column — use all columns as features
        const result = pipeline.fit(rows, '__dummy__', algorithm);
        // Re-fit without dummy — just use all cols
        const allCols = Object.keys(rows[0]);
        const rawMatrix = rows.map(row => allCols.map(col => {
          const v = Number(row[col]);
          return isNaN(v) ? 0 : v;
        }));
        X = rawMatrix;
        y = [];
        featureNames = allCols;
      } else {
        const result = pipeline.fit(rows, targetColumn, algorithm);
        X = result.X;
        y = result.y;
        featureNames = result.featureNames;
      }

      if (X.length < 2 || (X[0] && X[0].length === 0)) {
        throw new Error('Not enough features after preprocessing');
      }

      // ── 6. AutoML ──
      let automlResult;
      if (task === 'clustering') {
        automlResult = runClusteringAutoML(X, featureNames);
      } else {
        automlResult = runAutoML(X, y, featureNames, {
          task: task as any,
          kFolds: Math.min(5, Math.floor(X.length / 2)),
        });
      }

      // ── 7. Serialize best model ──
      const serialized = serializeModel(
        automlResult.bestModel,
        automlResult.bestAlgorithm,
        task,
        pipeline,
        featureNames,
        pipeline.classLabels,
      );

      // ── 8. Explainability ──
      const correlationMatrix = X[0] && X[0].length <= 30
        ? computeCorrelationMatrix(X, featureNames)
        : null;

      const classBalance = (task === 'classification' && y.length > 0)
        ? computeClassBalance(y, pipeline.classLabels)
        : null;

      // ── 9. Build metrics ──
      const metrics = {
        ...automlResult.testMetrics,
        feature_importance: automlResult.featureImportance,
        train_size: Math.floor(X.length * 0.8),
        test_size: X.length - Math.floor(X.length * 0.8),
        training_time_ms: automlResult.totalTimeMs,
        total_trials: automlResult.totalTrials,
      };

      // Clustering extras
      if (task === 'clustering' && automlResult.bestModel?.clusters) {
        const clusters = automlResult.bestModel.clusters;
        const k = Math.max(...clusters) + 1;
        const sizes = new Array(k).fill(0);
        clusters.forEach((c: number) => sizes[c]++);
        (metrics as any).cluster_count = k;
        (metrics as any).cluster_sizes = sizes;
      }

      // ── 10. Save everything ──
      const updatedMeta = {
        ...meta,
        status: 'ready',
        completed_at: new Date().toISOString(),
        training_job: { status: 'succeeded' },
        metrics,
        data_profile: dataProfile,
        automl_leaderboard: automlResult.leaderboard.map(t => ({
          algorithm: t.algorithmLabel,
          hyperparams: t.hyperparams,
          score: t.cvScoreMean,
          scoreStd: t.cvScoreStd,
          timeMs: t.fitTimeMs,
        })),
        model_artifact: serialized,
        explainability: {
          correlation_matrix: correlationMatrix,
          class_balance: classBalance,
        },
      };

      await supabaseRLS.from('project_files')
        .update({ metadata: updatedMeta })
        .eq('id', trainingRunId);

      return NextResponse.json({
        success: true,
        metrics,
        leaderboard: updatedMeta.automl_leaderboard,
        rowsProcessed: rows.length,
        totalTrials: automlResult.totalTrials,
        bestAlgorithm: automlResult.bestTrial.algorithmLabel,
      });
    } catch (trainErr: any) {
      console.error('[train-classical] Error:', trainErr.message);
      await markFailed(trainingRunId, meta, trainErr.message);
      return NextResponse.json({ error: `Training failed: ${trainErr.message}` }, { status: 500 });
    }
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 });
  }
}

async function markFailed(runId: string, meta: any, error: string) {
  await supabaseRLS.from('project_files').update({
    metadata: { ...meta, status: 'failed', training_job: { status: 'failed', error } },
  }).eq('id', runId);
}
