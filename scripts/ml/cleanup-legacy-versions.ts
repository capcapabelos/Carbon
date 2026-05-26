#!/usr/bin/env tsx
// scripts/ml/cleanup-legacy-versions.ts
//
// One-shot DB cleanup for residue rows left over from the retired
// artifact-from-training-run paradigm. The new flow (notebook publish
// via the SDK multipart endpoint) ONLY writes rows with both
// `adapter_source_path` and `adapter_class_name` populated. Anything in
// `ml_model_versions` with `adapter_class_name IS NULL` is legacy and
// can't be executed by the current serving stack anyway.
//
// The API endpoint at /api/ml/models/:id/versions already filters those
// out at read time (requireAdapterClass=true). This script is for users
// who want to delete the underlying rows so the DB matches the UI.
//
// What it deletes:
//   1. aliases pointing at any legacy row (RESTRICT FK blocks the next
//      step otherwise)
//   2. legacy version rows (transitions / lineage / evaluations / tags
//      cascade via their ON DELETE constraints)
//
// What it does NOT delete:
//   • The model row itself — many users want to keep the model and
//     republish via the notebook flow. Use --drop-model to opt in.
//   • Any version row with adapter_class_name IS NOT NULL — those are
//     the real new-flow versions.
//
// Usage:
//   # Dry run — show what would be deleted, change nothing.
//   npx tsx scripts/ml/cleanup-legacy-versions.ts --model-name node-dev-scratch
//
//   # Apply.
//   npx tsx scripts/ml/cleanup-legacy-versions.ts --model-name node-dev-scratch --apply
//
//   # Apply and also drop the model row.
//   npx tsx scripts/ml/cleanup-legacy-versions.ts --model-name node-dev-scratch --apply --drop-model
//
// Required env:
//   NEXT_PUBLIC_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY  (service role bypasses RLS)
//
// Exit codes:
//   0  ok
//   1  setup / validation error
//   2  DB call failure

import { Command } from 'commander';
import supabaseAdmin from '@/lib/db/client';


interface CliOpts {
  modelName: string;
  apply: boolean;
  dropModel: boolean;
}


async function main(): Promise<void> {
  const opts = parseArgs();
  const log = (msg: string): void => console.log(msg);

  // ── 1. Resolve the model ────────────────────────────────────
  const { data: model, error: modelErr } = await supabaseAdmin
    .from('ml_registered_models')
    .select('id, name, workspace_id, created_at')
    .eq('name', opts.modelName)
    .maybeSingle<{ id: string; name: string; workspace_id: string; created_at: string }>();

  if (modelErr) {
    console.error(`❌ Model lookup failed: ${modelErr.message}`);
    process.exit(2);
  }
  if (!model) {
    console.error(`❌ No model named '${opts.modelName}' found.`);
    process.exit(1);
  }
  log(`📦 model.id=${model.id}  workspace_id=${model.workspace_id}  created=${model.created_at}`);

  // ── 2. Preview legacy versions (adapter_class_name IS NULL) ─
  const { data: legacy, error: legacyErr } = await supabaseAdmin
    .from('ml_model_versions')
    .select('id, version, stage, status, run_id, adapter_class_name, created_at')
    .eq('model_id', model.id)
    .is('adapter_class_name', null)
    .order('version', { ascending: true })
    .returns<Array<{
      id: string; version: number; stage: string; status: string;
      run_id: string | null; adapter_class_name: string | null; created_at: string;
    }>>();

  if (legacyErr) {
    console.error(`❌ Version lookup failed: ${legacyErr.message}`);
    process.exit(2);
  }

  const legacyRows = legacy ?? [];
  log(`\n🔍 Legacy versions (adapter_class_name IS NULL): ${legacyRows.length}`);
  for (const v of legacyRows) {
    log(`   v${v.version}  stage=${v.stage}  status=${v.status}  run_id=${v.run_id ?? '—'}  ${v.created_at}`);
  }

  if (legacyRows.length === 0) {
    log(`\n✅ Nothing to clean up.`);
    process.exit(0);
  }

  const legacyIds = legacyRows.map((r) => r.id);

  // ── 3. Preview aliases pointing at legacy rows ──────────────
  const { data: aliases, error: aliasErr } = await supabaseAdmin
    .from('ml_model_aliases')
    .select('id, alias, version_id')
    .in('version_id', legacyIds)
    .returns<Array<{ id: string; alias: string; version_id: string }>>();

  if (aliasErr) {
    console.error(`❌ Alias lookup failed: ${aliasErr.message}`);
    process.exit(2);
  }
  const aliasRows = aliases ?? [];
  log(`\n🔗 Aliases pointing at legacy versions: ${aliasRows.length}`);
  for (const a of aliasRows) {
    const v = legacyRows.find((r) => r.id === a.version_id);
    log(`   ${a.alias} → v${v?.version}`);
  }

  // ── 4. Dry-run summary or apply ─────────────────────────────
  if (!opts.apply) {
    log(`\n⚠️  Dry run — pass --apply to actually delete.`);
    log(`     Would delete: ${aliasRows.length} aliases + ${legacyRows.length} versions${opts.dropModel ? ' + the model row' : ''}.`);
    process.exit(0);
  }

  log(`\n🗑  Applying...`);

  if (aliasRows.length > 0) {
    const { error: delAliasErr } = await supabaseAdmin
      .from('ml_model_aliases')
      .delete()
      .in('version_id', legacyIds);
    if (delAliasErr) {
      console.error(`❌ Alias delete failed: ${delAliasErr.message}`);
      process.exit(2);
    }
    log(`   ✓ Deleted ${aliasRows.length} aliases`);
  }

  const { error: delVerErr } = await supabaseAdmin
    .from('ml_model_versions')
    .delete()
    .in('id', legacyIds);
  if (delVerErr) {
    console.error(`❌ Version delete failed: ${delVerErr.message}`);
    process.exit(2);
  }
  log(`   ✓ Deleted ${legacyRows.length} versions (cascades took care of transitions / lineage / evaluations / tags)`);

  if (opts.dropModel) {
    const { error: delModelErr } = await supabaseAdmin
      .from('ml_registered_models')
      .delete()
      .eq('id', model.id);
    if (delModelErr) {
      console.error(`❌ Model delete failed: ${delModelErr.message}`);
      process.exit(2);
    }
    log(`   ✓ Deleted model row '${model.name}'`);
  }

  log(`\n✅ Cleanup complete.`);
  process.exit(0);
}


function parseArgs(): CliOpts {
  const program = new Command();
  program
    .name('cleanup-legacy-versions')
    .description('Delete artifact-paradigm residue rows from ml_model_versions.')
    .requiredOption('--model-name <name>', 'name of the registered model to clean')
    .option('--apply', 'actually delete (omit for dry run)', false)
    .option('--drop-model', 'also delete the model row', false);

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


main().catch((err: unknown) => {
  console.error(`❌ Unhandled error: ${err instanceof Error ? err.message : err}`);
  if (err instanceof Error && err.stack) console.error(err.stack);
  process.exit(2);
});
