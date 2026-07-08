/**
 * D3.1 driver — re-catalog native Iceberg tables to their canonical Warehouse
 * namespace `{catalog.slug}.{schema.slug}` (docs/architecture/warehouse-object-model.md,
 * delta D3). Canary + idempotent + zero-downtime (paired with the resilient resolution
 * D3.0 in the ml-runner).
 *
 * For each dataset it: computes the target namespace from the PG slugs, skips the ones
 * already there, calls the ml-runner rename endpoint (`POST /lakehouse/migrate-namespace`),
 * and — only on a successful rename — stamps `datasets.iceberg_namespace`.
 *
 * SAFETY: **dry-run by default.** Pass `--apply` to mutate. Use `--limit N` and/or
 * `--dataset <id>` to canary. The rename is a catalog-pointer op (data stays in R2) and
 * is reversible (rename back), but it touches the PRODUCTION catalog — run it against a
 * few datasets first, off an active-ingest window.
 *
 * PRECONDITION: do NOT migrate a dataset with an in-flight CHUNKED ingest — the chunked
 * path (init/stage/commit) is intentionally not resilient (D3.0 note). Use `--dataset`
 * to pick idle datasets, or run during a low-write window.
 *
 * Usage:
 *   tsx scripts/migrate-warehouse-namespace.ts                 # dry-run, all pending
 *   tsx scripts/migrate-warehouse-namespace.ts --limit 3       # dry-run, first 3
 *   tsx scripts/migrate-warehouse-namespace.ts --dataset <id> --apply
 *   tsx scripts/migrate-warehouse-namespace.ts --limit 3 --apply
 *
 * Env: ML_RUNNER_URL, ML_RUNNER_TOKEN (+ the DB env supabaseAdmin reads).
 */
import supabaseAdmin from '@/lib/db/client';

interface Row {
  id: string;
  name: string | null;
  iceberg_namespace: string | null;
  schemas: { slug: string; catalogs: { slug: string } | { slug: string }[] | null } | null;
}

function firstOf<T>(rel: T | T[] | null | undefined): T | undefined {
  return Array.isArray(rel) ? rel[0] : rel ?? undefined;
}

/** `{catalog.slug}.{schema.slug}` for a dataset row, or null if unplaced. */
function targetNamespace(row: Row): string | null {
  const sch = row.schemas;
  const cat = firstOf(sch?.catalogs);
  if (!sch?.slug || !cat?.slug) return null;
  return `${cat.slug}.${sch.slug}`;
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const hasFlag = (name: string) => process.argv.includes(`--${name}`);

async function callRename(
  base: string, token: string, datasetId: string, target: string, dryRun: boolean,
): Promise<{ status: string; from: string | null; to: string; renamed: boolean }> {
  const resp = await fetch(`${base.replace(/\/+$/, '')}/lakehouse/migrate-namespace`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ dataset_id: datasetId, target_namespace: target, dry_run: dryRun }),
  });
  if (!resp.ok) {
    throw new Error(`migrate-namespace ${resp.status}: ${(await resp.text()).slice(0, 300)}`);
  }
  return resp.json();
}

async function main() {
  const apply = hasFlag('apply');
  const limit = arg('limit') ? parseInt(arg('limit')!, 10) : undefined;
  const onlyDataset = arg('dataset');
  const base = process.env.ML_RUNNER_URL;
  const token = process.env.ML_RUNNER_TOKEN;
  if (!base || !token) throw new Error('ML_RUNNER_URL and ML_RUNNER_TOKEN are required');

  let q = supabaseAdmin
    .from('datasets')
    .select('id, name, iceberg_namespace, schemas(slug, catalogs(slug))')
    .not('schema_id', 'is', null);
  if (onlyDataset) q = q.eq('id', onlyDataset);
  const { data, error } = await q;
  if (error) throw new Error(`query datasets: ${error.message}`);

  const rows = (data ?? []) as unknown as Row[];
  const pending: Array<{ row: Row; target: string }> = [];
  let skippedUnplaced = 0;
  let skippedDone = 0;
  for (const row of rows) {
    const target = targetNamespace(row);
    if (!target) { skippedUnplaced++; continue; }
    if (row.iceberg_namespace === target) { skippedDone++; continue; }
    pending.push({ row, target });
  }
  const batch = limit ? pending.slice(0, limit) : pending;

  console.log(
    `[D3.1] ${rows.length} datasets · ${skippedDone} already migrated · ${skippedUnplaced} unplaced · ` +
    `${pending.length} pending · processing ${batch.length}${apply ? ' (APPLY)' : ' (dry-run)'}`,
  );

  let renamed = 0, already = 0, notFound = 0, failed = 0;
  for (const { row, target } of batch) {
    const from = row.iceberg_namespace ?? 'datasets';
    try {
      const res = await callRename(base, token, row.id, target, !apply);
      if (!apply) {
        console.log(`  plan   ${row.id}  ${res.from ?? from} → ${target}  [${res.status}]`);
        continue;
      }
      if (res.status === 'renamed' || res.status === 'already_at_target') {
        const { error: upErr } = await supabaseAdmin
          .from('datasets').update({ iceberg_namespace: target }).eq('id', row.id);
        if (upErr) throw new Error(`stamp iceberg_namespace: ${upErr.message}`);
        if (res.status === 'renamed') { renamed++; console.log(`  ✓ rename ${row.id}  ${res.from} → ${target}`); }
        else { already++; console.log(`  = already ${row.id}  ${target}`); }
      } else if (res.status === 'not_found') {
        notFound++; console.log(`  ? not-found ${row.id}  (no table at ${from} nor ${target})`);
      }
    } catch (e) {
      failed++; console.error(`  ✗ FAIL ${row.id}  ${from} → ${target}: ${(e as Error).message}`);
    }
  }

  if (apply) {
    console.log(`[D3.1] done · renamed ${renamed} · already ${already} · not-found ${notFound} · failed ${failed}`);
  } else {
    console.log(`[D3.1] dry-run complete. Re-run with --apply to execute (canary with --limit / --dataset first).`);
  }
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
