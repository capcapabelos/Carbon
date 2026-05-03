#!/usr/bin/env tsx
// scripts/ml/smoke-predict.ts
//
// End-to-end smoke for the serving layer (PR6):
//
//   getModelByName  →  resolveAlias  →  getVersionById  →  getAlgorithmForVersion
//        │
//        ▼
//   predictViaPython  →  POST /predict (real Python service)
//        │                   ↓
//        │              ModelCache: download model.joblib (cold) → joblib.load → predict
//        │                   ↓
//        │              JSON response
//        ▼
//   Verify response shape per task + check 2nd call hits cache.
//
// The smoke uses the Node bridge directly (predictViaPython) — same
// path the /api/ml/predict route takes minus the HTTP framing. This
// keeps the script lean and exercises the whole Python serving stack
// (router → cache → adapter → model) end-to-end.
//
// Pre-requisites:
//   - A registered model + alias in the workspace (typically @production).
//     Easiest way to get there: smoke-bridge → smoke-registry.
//   - ml-runner up (docker-compose up ml-runner, or Railway URL set).
//   - Migration 20260615 applied (ml-models bucket).
//
// Usage:
//   npx tsx scripts/ml/smoke-predict.ts --workspace-id <uuid> --model <name> [--alias @production]
//   npm run ml:smoke-predict -- --workspace-id <uuid> --model churn
//
// The script auto-generates one row of zeros per signature input as a
// trivial smoke payload. For task-specific test data, pipe a JSON
// array on stdin: `--instances-stdin`.
//
// Required env:
//   ML_RUNNER_URL
//   ML_RUNNER_TOKEN
//   NEXT_PUBLIC_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//
// Exit codes:
//   0  ok
//   1  setup / validation error
//   2  service-call failure
//   3  post-call verification mismatch

import { Command } from 'commander';
import supabaseAdmin from '@/lib/db/client';
import {
  deriveTaskFromAlgorithm,
  getAlgorithmForVersion,
  getModelByName,
  getVersionById,
  resolveAlias,
} from '@/lib/ml/registry';
import { predictViaPython } from '@/lib/ml/runner/python/predict';
import type {
  PredictResponse,
  PredictResponseAnomaly,
  PredictResponseClassification,
  PredictResponseClustering,
  PredictResponseRegression,
} from '@/lib/ml/runner/python/types';
import type { ModelSignatureField } from '@/lib/ml/registry';


interface CliOpts {
  workspaceId: string;
  model: string;
  alias: string;
  instancesStdin: boolean;
  runnerUrl: string;
  token: string;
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

  // ── 1. Resolve registry chain (uses service-role; bypasses RLS) ──
  log(`📦 getModelByName workspace=${opts.workspaceId} name='${opts.model}'`);
  const model = await getModelByName(supabaseAdmin, opts.workspaceId, opts.model);
  log(`   model.id=${model.id}`);

  log(`🔗 resolveAlias '${opts.alias}'`);
  const aliasRow = await resolveAlias(supabaseAdmin, {
    modelId: model.id,
    alias: opts.alias,
  });

  log(`🧾 getVersionById ${aliasRow.versionId}`);
  const version = await getVersionById(supabaseAdmin, aliasRow.versionId);
  log(
    `   v${version.version} stage=${version.stage} ` +
    `inputs=${version.signature.inputs.length} hash=${version.artifactHash?.slice(0, 12) ?? 'none'}`,
  );

  log(`🧮 getAlgorithmForVersion`);
  const algorithm = await getAlgorithmForVersion(supabaseAdmin, version.runId);
  const task = deriveTaskFromAlgorithm(algorithm);
  log(`   algorithm=${algorithm} task=${task}`);

  // ── 2. Build instances payload ───────────────────────────
  const instances = opts.instancesStdin
    ? await readInstancesFromStdin()
    : [defaultInstanceFromSignature(version.signature.inputs)];
  log(`📨 Sending ${instances.length} instance(s) to /predict`);

  // ── 3. First call — should be a cache miss on the runner ──
  const first = await predictViaPython(
    {
      workspaceId: opts.workspaceId,
      modelId: model.id,
      version: version.version,
      algorithm,
      task,
      artifactHash: version.artifactHash,
      signatureInputs: version.signature.inputs,
      instances,
    },
    { runnerUrl: opts.runnerUrl, token: opts.token },
  );
  log(`✅ first call: task=${first.task} cache_hit=${first.cache.hit}`);

  if (first.cache.hit) {
    console.error('⚠️  First call reported cache.hit=true — was the model already in the runner cache?');
    // Not fatal; just note it.
  }

  verifyResponseShape(first, instances.length);

  // ── 4. Second call — same key should land in the cache ──
  const second = await predictViaPython(
    {
      workspaceId: opts.workspaceId,
      modelId: model.id,
      version: version.version,
      algorithm,
      task,
      artifactHash: version.artifactHash,
      signatureInputs: version.signature.inputs,
      instances,
    },
    { runnerUrl: opts.runnerUrl, token: opts.token },
  );
  log(`✅ second call: task=${second.task} cache_hit=${second.cache.hit}`);

  if (!second.cache.hit) {
    console.error('❌ Second call did not hit the cache. Either eviction happened, max_entries=1, or there is a bug.');
    process.exit(3);
  }

  verifyResponseShape(second, instances.length);

  log(`🎉 Smoke predict passed — ${first.task} on ${opts.model}@${opts.alias}`);
  printResultSummary(first);
  process.exit(0);
}


// ──────────────────────────────────────────────────────────────────
// Verification
// ──────────────────────────────────────────────────────────────────


function verifyResponseShape(resp: PredictResponse, n: number): void {
  if (resp.n_instances !== n) {
    fail(`n_instances mismatch: got ${resp.n_instances}, sent ${n}`);
  }
  switch (resp.task) {
    case 'binary_classification':
    case 'multiclass_classification': {
      const r = resp as PredictResponseClassification;
      if (r.predictions.length !== n) fail('classification.predictions length mismatch');
      if (r.probabilities.length !== n) fail('classification.probabilities length mismatch');
      if (r.classes.length < 2) fail(`classification.classes has ${r.classes.length} entries, expected ≥ 2`);
      for (const row of r.probabilities) {
        if (row.length !== r.classes.length) {
          fail(`probability row length ${row.length} != classes ${r.classes.length}`);
        }
      }
      break;
    }
    case 'regression': {
      const r = resp as PredictResponseRegression;
      if (r.predictions.length !== n) fail('regression.predictions length mismatch');
      if (!r.predictions.every((p) => Number.isFinite(p))) fail('non-finite regression prediction');
      break;
    }
    case 'clustering': {
      const r = resp as PredictResponseClustering;
      if (r.clusters.length !== n) fail('clustering.clusters length mismatch');
      if (!r.clusters.every((c) => Number.isInteger(c) && c >= 0)) fail('non-int cluster id');
      break;
    }
    case 'anomaly_detection': {
      const r = resp as PredictResponseAnomaly;
      if (r.anomaly_scores.length !== n) fail('anomaly.anomaly_scores length mismatch');
      if (r.is_anomaly.length !== n) fail('anomaly.is_anomaly length mismatch');
      break;
    }
    default:
      fail(`unrecognised task in response: ${(resp as { task: string }).task}`);
  }
}


function fail(msg: string): never {
  console.error(`❌ Verification failed: ${msg}`);
  process.exit(3);
}


function printResultSummary(resp: PredictResponse): void {
  console.log('   ── Result preview ──');
  console.log(`   model:    id=${resp.model.id} v${resp.model.version}`);
  console.log(`   sha256:   ${resp.model.sha256.slice(0, 16)}…`);
  switch (resp.task) {
    case 'binary_classification':
    case 'multiclass_classification': {
      const r = resp as PredictResponseClassification;
      console.log(`   classes:  ${JSON.stringify(r.classes)}`);
      console.log(`   pred[0]:  ${JSON.stringify(r.predictions[0])} ` +
                  `proba=${JSON.stringify(r.probabilities[0]?.map((p) => p.toFixed(3)))}`);
      break;
    }
    case 'regression': {
      const r = resp as PredictResponseRegression;
      console.log(`   pred[0]:  ${r.predictions[0]?.toFixed(4)}`);
      break;
    }
    case 'clustering': {
      const r = resp as PredictResponseClustering;
      console.log(`   clusters: ${JSON.stringify(r.clusters.slice(0, 5))}…`);
      break;
    }
    case 'anomaly_detection': {
      const r = resp as PredictResponseAnomaly;
      console.log(`   score[0]: ${r.anomaly_scores[0]?.toFixed(4)}  is_anomaly=${r.is_anomaly[0]}`);
      break;
    }
  }
}


// ──────────────────────────────────────────────────────────────────
// Instances synthesis / stdin
// ──────────────────────────────────────────────────────────────────


function defaultInstanceFromSignature(
  inputs: ModelSignatureField[],
): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const field of inputs) {
    const t = (field.type ?? 'unknown').toLowerCase();
    if (t.includes('int') || t.includes('number') || t.includes('float') ||
        t.includes('double') || t.includes('numeric') || t.includes('decimal')) {
      row[field.name] = 0;
    } else if (t.includes('bool')) {
      row[field.name] = false;
    } else if (t.includes('time') || t.includes('date')) {
      row[field.name] = '2026-01-01T00:00:00Z';
    } else {
      row[field.name] = '';
    }
  }
  return row;
}


async function readInstancesFromStdin(): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on('data', (c) => chunks.push(c));
    process.stdin.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      try {
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed)) {
          reject(new Error('--instances-stdin: expected a JSON array on stdin'));
          return;
        }
        resolve(parsed);
      } catch (err) {
        reject(err);
      }
    });
    process.stdin.on('error', reject);
  });
}


// ──────────────────────────────────────────────────────────────────
// CLI
// ──────────────────────────────────────────────────────────────────


function parseArgs(): CliOpts {
  const program = new Command();
  program
    .name('smoke-predict')
    .description('End-to-end smoke for the ML serving stack (PR6).')
    .requiredOption('--workspace-id <id>', 'workspace UUID')
    .requiredOption('--model <name>', 'registered model name (must already exist)')
    .option('--alias <alias>', "registered alias (with leading @)", '@production')
    .option(
      '--instances-stdin',
      'read instances JSON array from stdin instead of synthesising',
      false,
    )
    .option(
      '--runner-url <url>',
      'ml-runner base URL',
      process.env.ML_RUNNER_URL ?? 'http://localhost:8000',
    )
    .option('--token <token>', 'bearer token (defaults to $ML_RUNNER_TOKEN)');

  program.parse(process.argv);
  const opts = program.opts<CliOpts & { token?: string }>();

  const token = opts.token ?? process.env.ML_RUNNER_TOKEN;
  if (!token) {
    console.error('❌ --token or $ML_RUNNER_TOKEN required');
    process.exit(1);
  }
  for (const required of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
    if (!process.env[required]) {
      console.error(`❌ env var $${required} is required`);
      process.exit(1);
    }
  }
  if (!opts.alias.startsWith('@')) {
    console.error(`❌ --alias must start with '@', got '${opts.alias}'`);
    process.exit(1);
  }
  return { ...opts, token };
}


main().catch((err: any) => {
  console.error(`❌ Unhandled error: ${err?.message ?? err}`);
  if (err?.stack) console.error(err.stack);
  process.exit(2);
});
