#!/usr/bin/env tsx
// scripts/ml/backfill-external-secrets.ts
//
// One-shot DB backfill that encrypts any plaintext `authToken` lingering
// in `ml_model_versions.external_config`. Pre-EH-1.1 rows persisted the
// token as a raw string; the new write path encrypts it into a v=1
// envelope (see lib/ml/registry/external-secrets.ts).
//
// Until this script runs to completion in prod, the decrypt path
// (`decryptAuthToken`) passes raw strings through unchanged so serving
// keeps working. Once this script reports zero plaintext rows, that
// passthrough can be flipped to a hard error in a follow-up.
//
// What it does:
//   1. SELECT every `source_type='external'` row.
//   2. For each row, inspect external_config.authToken:
//        • absent / null / empty → "no-token"   (skip)
//        • already a v=1 envelope → "encrypted" (skip)
//        • plain string         → "plaintext"   (re-encrypt + UPDATE)
//   3. Report counters; exit non-zero if any row failed to migrate.
//
// Safety:
//   • --dry-run by default; --apply must be set to write.
//   • Idempotent: re-running after success classifies every row as
//     "encrypted" and updates nothing.
//   • Per-row UPDATE so a single failure doesn't block the rest.
//   • Uses the service role (RLS bypassed). The master key for the
//     encryption MUST be set: ML_EXTERNAL_CONFIG_KEY or
//     CREDENTIALS_ENCRYPTION_KEY (≥ 32 chars).
//
// Usage:
//   # Dry-run (default).
//   npx tsx scripts/ml/backfill-external-secrets.ts
//
//   # Apply.
//   npx tsx scripts/ml/backfill-external-secrets.ts --apply
//
//   # Limit scope to a single workspace (useful when staging migrations).
//   npx tsx scripts/ml/backfill-external-secrets.ts --workspace-id <uuid> --apply
//
// Required env:
//   NEXT_PUBLIC_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//   ML_EXTERNAL_CONFIG_KEY  (or CREDENTIALS_ENCRYPTION_KEY)
//
// Exit codes:
//   0  ok — all plaintext rows migrated (or none found)
//   1  setup / validation error
//   2  one or more rows failed to migrate

import { Command } from 'commander';
import supabaseAdmin from '@/lib/db/client';
import {
  encryptAuthToken,
  isEncryptedAuthToken,
} from '@/lib/ml/registry/external-secrets';


interface CliOpts {
  apply: boolean;
  workspaceId: string | null;
}


interface ExternalVersionRow {
  id: string;
  model_id: string;
  version: number;
  external_config: Record<string, unknown> | null;
}


interface Counters {
  scanned: number;
  noToken: number;
  alreadyEncrypted: number;
  migrated: number;
  failed: number;
}


async function main(): Promise<void> {
  const opts = parseArgs();
  const log = (msg: string): void => console.log(msg);

  // ── 1. Resolve which rows are in scope ──────────────────────
  // We deliberately read modelId / workspaceId via a join so the
  // log is useful for forensics, but we can also filter by
  // workspace_id when --workspace-id is given.
  let query = supabaseAdmin
    .from('ml_model_versions')
    .select(
      'id, model_id, version, external_config, ml_registered_models!inner(workspace_id)',
    )
    .eq('source_type', 'external');

  if (opts.workspaceId) {
    query = query.eq('ml_registered_models.workspace_id', opts.workspaceId);
  }

  const { data, error } = await query.returns<
    Array<ExternalVersionRow & { ml_registered_models: { workspace_id: string } }>
  >();

  if (error) {
    console.error(`❌ Version scan failed: ${error.message}`);
    process.exit(2);
  }

  const rows = data ?? [];
  log(`🔍 Scanned ${rows.length} external version row(s)` +
      (opts.workspaceId ? ` (workspace_id=${opts.workspaceId})` : ''));

  // ── 2. Classify ─────────────────────────────────────────────
  interface PlaintextRow {
    row: ExternalVersionRow;
    workspaceId: string;
    plaintextToken: string;
  }

  const counters: Counters = {
    scanned: rows.length,
    noToken: 0,
    alreadyEncrypted: 0,
    migrated: 0,
    failed: 0,
  };
  const toMigrate: PlaintextRow[] = [];

  for (const row of rows) {
    const cfg = row.external_config;
    const workspaceId = row.ml_registered_models.workspace_id;
    if (!cfg || typeof cfg !== 'object') {
      counters.noToken += 1;
      continue;
    }
    const token = (cfg as { authToken?: unknown }).authToken;
    if (token === undefined || token === null || token === '') {
      counters.noToken += 1;
      continue;
    }
    if (isEncryptedAuthToken(token)) {
      counters.alreadyEncrypted += 1;
      continue;
    }
    if (typeof token === 'string') {
      toMigrate.push({ row, workspaceId, plaintextToken: token });
      continue;
    }
    // Unknown shape — log + count as failed so it's visible.
    console.error(
      `⚠️  version_id=${row.id} model_id=${row.model_id} version=${row.version} ` +
      `has an unexpected authToken shape: ${typeof token}`,
    );
    counters.failed += 1;
  }

  log(`   noToken=${counters.noToken}  alreadyEncrypted=${counters.alreadyEncrypted}  ` +
      `plaintextFound=${toMigrate.length}  unknownShape=${counters.failed}`);

  // ── 3. Dry-run or apply ─────────────────────────────────────
  if (toMigrate.length === 0) {
    log(`\n✅ Nothing to migrate (zero plaintext tokens found).`);
    process.exit(counters.failed > 0 ? 2 : 0);
  }

  if (!opts.apply) {
    log(`\n⚠️  Dry run — pass --apply to actually encrypt.`);
    for (const m of toMigrate) {
      log(`     would migrate: version_id=${m.row.id} model_id=${m.row.model_id} ` +
          `version=${m.row.version} workspace=${m.workspaceId}`);
    }
    process.exit(counters.failed > 0 ? 2 : 0);
  }

  log(`\n🔐 Encrypting ${toMigrate.length} row(s)...`);

  for (const m of toMigrate) {
    try {
      const envelope = encryptAuthToken(m.plaintextToken);
      const newCfg = { ...(m.row.external_config as object), authToken: envelope };
      const { error: updErr } = await supabaseAdmin
        .from('ml_model_versions')
        .update({ external_config: newCfg })
        .eq('id', m.row.id);
      if (updErr) {
        console.error(`   ✗ version_id=${m.row.id}: ${updErr.message}`);
        counters.failed += 1;
        continue;
      }
      counters.migrated += 1;
      log(`   ✓ version_id=${m.row.id} model_id=${m.row.model_id} version=${m.row.version}`);
    } catch (err) {
      console.error(`   ✗ version_id=${m.row.id}: ${err instanceof Error ? err.message : err}`);
      counters.failed += 1;
    }
  }

  log(`\n📊 Summary:`);
  log(`     scanned=${counters.scanned}  noToken=${counters.noToken}  ` +
      `alreadyEncrypted=${counters.alreadyEncrypted}  ` +
      `migrated=${counters.migrated}  failed=${counters.failed}`);

  if (counters.failed > 0) {
    log(`\n❌ ${counters.failed} row(s) failed — re-run after investigating.`);
    process.exit(2);
  }
  log(`\n✅ Backfill complete.`);
  process.exit(0);
}


function parseArgs(): CliOpts {
  const program = new Command();
  program
    .name('backfill-external-secrets')
    .description('Encrypt any plaintext authToken values lingering in ml_model_versions.external_config.')
    .option('--apply', 'actually write (omit for dry run)', false)
    .option('--workspace-id <uuid>', 'restrict scope to a single workspace');

  program.parse(process.argv);
  const opts = program.opts<{ apply: boolean; workspaceId?: string }>();

  for (const required of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
    if (!process.env[required]) {
      console.error(`❌ env var $${required} is required`);
      process.exit(1);
    }
  }
  if (!process.env.ML_EXTERNAL_CONFIG_KEY && !process.env.CREDENTIALS_ENCRYPTION_KEY) {
    console.error(
      '❌ env var $ML_EXTERNAL_CONFIG_KEY or $CREDENTIALS_ENCRYPTION_KEY is required (≥32 chars)',
    );
    process.exit(1);
  }
  return {
    apply: opts.apply,
    workspaceId: opts.workspaceId ?? null,
  };
}


main().catch((err: unknown) => {
  console.error(`❌ Unhandled error: ${err instanceof Error ? err.message : err}`);
  if (err instanceof Error && err.stack) console.error(err.stack);
  process.exit(2);
});
