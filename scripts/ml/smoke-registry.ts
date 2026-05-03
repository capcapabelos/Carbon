#!/usr/bin/env tsx
// scripts/ml/smoke-registry.ts
//
// End-to-end smoke for the model registry (PR5):
//
//   createModel
//        │
//        ▼
//   registerVersionFromRun  ← copies model.joblib  ml-artifacts → ml-models
//        │                    + infers signature + inserts version row
//        ▼
//   listVersions / getVersion / listTransitions
//        │
//        ▼
//   transitionStage(none → staging)        as 'editor'  (write tier)
//        │
//        ▼
//   transitionStage(staging → production)  as 'admin'   (admin tier)
//        │
//        ▼
//   setAlias(@staging,    v1)              as 'editor'
//   setAlias(@production, v1)              as 'admin'
//        │
//        ▼
//   resolveAlias(@production) → version row
//        │
//        ▼
//   deleteAlias(@staging)                  as 'editor'
//        │
//        ▼
//   verify object at ml-models/<ws>/<model>/v1/model.joblib
//
// The smoke uses supabaseAdmin (service-role) — RLS is bypassed and the
// service-layer RBAC matrix is exercised by passing different roles to
// each service call. PR5's per-module unit tests (244 of them) cover
// the rejection paths; this smoke is the happy-path E2E.
//
// Pre-requisites:
//   - A successful training run already exists (status='succeeded') with
//     a model.joblib in ml-artifacts. Easiest source: smoke-bridge.ts.
//   - Migrations 20260607 + 20260614 + 20260615 applied.
//   - Bucket bootstrap done (npm run ml:ensure-buckets — the script
//     calls it defensively too).
//
// Usage:
//   npx tsx scripts/ml/smoke-registry.ts --run-id <uuid>
//   npm run ml:smoke-registry -- --run-id <uuid> [--model-name churn]
//
// Required env:
//   NEXT_PUBLIC_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//
// Exit codes:
//   0  ok
//   1  setup / validation error
//   2  service call failure mid-flow
//   3  post-flow verification mismatch

import { Command } from 'commander';
import supabaseAdmin from '@/lib/db/client';
import { ML_BUCKETS, ensureAllMLBuckets, modelArtifactPath } from '@/lib/ml/storage';
import {
  createModel,
  deleteAlias,
  getVersionById,
  getVersionByNumber,
  listAliases,
  listTransitions,
  listVersions,
  registerVersionFromRun,
  resolveAlias,
  setAlias,
  transitionStage,
} from '@/lib/ml/registry';


interface CliOpts {
  runId: string;
  modelName: string;
  description: string;
}


// ──────────────────────────────────────────────────────────────────
// Main
// ──────────────────────────────────────────────────────────────────


async function main(): Promise<void> {
  const opts = parseArgs();
  const startedAt = Date.now();
  const log = (msg: string): void => {
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(3);
    console.log(`[${elapsed.padStart(7)}s] ${msg}`);
  };

  // ── 1. Confirm the source run is registrable ──────────────
  log(`📦 Looking up run ${opts.runId}`);
  const { data: run, error: runErr } = await supabaseAdmin
    .from('ml_training_runs')
    .select('id, workspace_id, status')
    .eq('id', opts.runId)
    .maybeSingle<{ id: string; workspace_id: string; status: string }>();

  if (runErr || !run) {
    console.error(`❌ Run lookup failed: ${runErr?.message ?? 'not found'}`);
    process.exit(1);
  }
  if (run.status !== 'succeeded') {
    console.error(`❌ Run.status='${run.status}' — registry requires 'succeeded'`);
    process.exit(1);
  }
  log(`   workspace_id=${run.workspace_id}  status=${run.status}`);

  // ── 2. Defensive bucket ensure ────────────────────────────
  log(`🪣 ensureAllMLBuckets()`);
  await ensureAllMLBuckets();

  // ── 3. createModel ────────────────────────────────────────
  log(`📝 createModel name='${opts.modelName}'`);
  const model = await createModel(supabaseAdmin, {
    workspaceId: run.workspace_id,
    name: opts.modelName,
    description: opts.description,
    createdBy: 'smoke-registry',
  });
  log(`   model.id=${model.id}`);

  // ── 4. registerVersionFromRun (copy + signature + insert) ─
  log(`⬆️  registerVersionFromRun runId=${opts.runId}`);
  const v1 = await registerVersionFromRun(
    { db: supabaseAdmin },
    {
      modelId: model.id,
      workspaceId: run.workspace_id,
      runId: opts.runId,
      description: 'smoke-registry initial promotion',
      createdBy: 'smoke-registry',
    },
  );
  log(
    `   version.id=${v1.id} version=${v1.version} stage=${v1.stage} ` +
    `inputs=${v1.signature.inputs.length} outputs=${v1.signature.outputs.length}`,
  );

  // ── 5. listVersions / getVersionByNumber sanity ───────────
  log(`🔍 listVersions + getVersionByNumber`);
  const versions = await listVersions(supabaseAdmin, { modelId: model.id });
  if (versions.length !== 1) failVerify(`expected 1 version, got ${versions.length}`);
  const fetched = await getVersionByNumber(supabaseAdmin, model.id, v1.version);
  if (fetched.id !== v1.id) failVerify('getVersionByNumber returned wrong row');

  // ── 6. transitionStage: none → staging (editor) ───────────
  log(`🚦 transitionStage none → staging  (role=editor)`);
  const t1 = await transitionStage(supabaseAdmin, {
    versionId: v1.id,
    toStage: 'staging',
    role: 'editor',
    comment: 'smoke staging promo',
    performedBy: 'smoke-registry',
  });
  if (t1.fromStage !== 'none' || t1.toStage !== 'staging') {
    failVerify(`unexpected transition: ${t1.fromStage} → ${t1.toStage}`);
  }

  // ── 7. transitionStage: staging → production (admin) ──────
  log(`🚦 transitionStage staging → production  (role=admin)`);
  const t2 = await transitionStage(supabaseAdmin, {
    versionId: v1.id,
    toStage: 'production',
    role: 'admin',
    comment: 'smoke production promo',
    performedBy: 'smoke-registry',
  });
  if (t2.toStage !== 'production') failVerify('production transition did not stick');

  const transitions = await listTransitions(supabaseAdmin, { versionId: v1.id });
  if (transitions.length !== 2) {
    failVerify(`expected 2 audit rows, got ${transitions.length}`);
  }
  log(`   ${transitions.length} audit rows present`);

  // ── 8. setAlias: @staging (editor) + @production (admin) ──
  log(`🔗 setAlias @staging → v${v1.version}  (role=editor)`);
  await setAlias(supabaseAdmin, {
    modelId: model.id,
    alias: '@staging',
    versionId: v1.id,
    role: 'editor',
    createdBy: 'smoke-registry',
  });

  log(`🔗 setAlias @production → v${v1.version}  (role=admin)`);
  await setAlias(supabaseAdmin, {
    modelId: model.id,
    alias: '@production',
    versionId: v1.id,
    role: 'admin',
    createdBy: 'smoke-registry',
  });

  const aliases = await listAliases(supabaseAdmin, { modelId: model.id });
  if (aliases.length !== 2) failVerify(`expected 2 aliases, got ${aliases.length}`);
  log(`   ${aliases.length} aliases set: ${aliases.map((a) => a.alias).join(', ')}`);

  // ── 9. resolveAlias(@production) → version round-trip ─────
  log(`🔎 resolveAlias @production`);
  const resolved = await resolveAlias(supabaseAdmin, {
    modelId: model.id,
    alias: '@production',
  });
  if (resolved.versionId !== v1.id) {
    failVerify(`@production resolved to ${resolved.versionId}, expected ${v1.id}`);
  }
  const versionFromAlias = await getVersionById(supabaseAdmin, resolved.versionId);
  if (versionFromAlias.stage !== 'production') {
    failVerify(`alias-target version stage is '${versionFromAlias.stage}', expected 'production'`);
  }

  // ── 10. deleteAlias @staging (editor) ─────────────────────
  log(`🗑  deleteAlias @staging  (role=editor)`);
  await deleteAlias(supabaseAdmin, {
    modelId: model.id,
    alias: '@staging',
    role: 'editor',
  });
  const remaining = await listAliases(supabaseAdmin, { modelId: model.id });
  if (remaining.length !== 1 || remaining[0].alias !== '@production') {
    failVerify(`expected only @production after delete, got [${remaining.map((a) => a.alias).join(',')}]`);
  }

  // ── 11. Verify the artifact landed in ml-models bucket ────
  const expectedPath = modelArtifactPath(
    run.workspace_id, model.id, v1.version, 'model.joblib',
  );
  const dirPath = expectedPath.replace(/\/model\.joblib$/, '');
  log(`🔍 Verifying object at ${ML_BUCKETS.MODELS}/${expectedPath}`);
  const { data: list, error: listErr } = await supabaseAdmin.storage
    .from(ML_BUCKETS.MODELS)
    .list(dirPath);
  if (listErr) {
    console.error(`❌ Storage list failed: ${listErr.message}`);
    process.exit(3);
  }
  const file = list?.find((f) => f.name === 'model.joblib');
  if (!file) {
    console.error(`❌ model.joblib not found in ${ML_BUCKETS.MODELS}/${dirPath}`);
    console.error(`   listing: ${JSON.stringify(list)}`);
    process.exit(3);
  }
  const size = (file.metadata as any)?.size as number | undefined;
  log(`   ✅ model.joblib present (${size ?? '?'} B)  artifact_uri=${v1.artifactUri}`);

  log(`🎉 Smoke registry passed — model='${model.name}' v${v1.version} @production`);
  process.exit(0);
}


function failVerify(msg: string): never {
  console.error(`❌ Verification failed: ${msg}`);
  process.exit(3);
}


// ──────────────────────────────────────────────────────────────────
// CLI
// ──────────────────────────────────────────────────────────────────


function parseArgs(): CliOpts {
  const program = new Command();
  program
    .name('smoke-registry')
    .description('End-to-end smoke for the ML model registry (PR5).')
    .requiredOption('--run-id <id>', 'UUID of an already-succeeded ml_training_runs row')
    .option(
      '--model-name <name>',
      "registered model name (default: 'smoke-<timestamp>')",
      `smoke-${Date.now().toString(36)}`,
    )
    .option('--description <text>', 'model description', 'smoke-registry test model');

  program.parse(process.argv);
  const opts = program.opts<CliOpts>();

  for (const required of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
    if (!process.env[required]) {
      console.error(`❌ env var $${required} is required`);
      process.exit(1);
    }
  }
  return opts;
}


main().catch((err: any) => {
  console.error(`❌ Unhandled error: ${err?.message ?? err}`);
  if (err?.stack) console.error(err.stack);
  process.exit(2);
});
