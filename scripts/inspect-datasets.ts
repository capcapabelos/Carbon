/**
 * Read-only introspection of the `datasets` table for Phase 5 planning.
 * Computes coordinate collisions (workspace_id, schema_id, name) that must be
 * resolved before a UNIQUE index can be added, plus null-schema / leftover
 * orphaned counts. Touches NOTHING — pure SELECTs.
 *
 * Run:
 *   npm run inspect:datasets
 *   # or directly:
 *   dotenv -e .env.local -- tsx scripts/inspect-datasets.ts
 */
import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (source .env.local)');
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

async function main() {
  // Pull the minimal columns needed to compute collisions in JS. Paginate to
  // beat the 1000-row PostgREST cap.
  const rows: Array<{ workspace_id: string | null; schema_id: string | null; name: string; status: string | null; credential_id: string | null }> = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from('datasets')
      .select('workspace_id, schema_id, name, status, credential_id')
      .range(from, from + pageSize - 1);
    if (error) { console.error('query error:', error.message); process.exit(1); }
    if (!data || data.length === 0) break;
    rows.push(...(data as any[]));
    if (data.length < pageSize) break;
  }

  const total = rows.length;
  const nullSchema = rows.filter(r => !r.schema_id).length;
  const nullWorkspace = rows.filter(r => !r.workspace_id).length;
  const orphanedRemaining = rows.filter(r => r.status === 'orphaned').length;

  // Coordinate collisions: (workspace_id, schema_id, name) with >1 row.
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    if (!r.schema_id || !r.workspace_id) continue; // coordinate only applies where both are set
    const k = `${r.workspace_id}|${r.schema_id}|${r.name}`;
    let arr = groups.get(k);
    if (!arr) { arr = []; groups.set(k, arr); }
    arr.push(r);
  }
  const dupeGroups = [...groups.values()].filter(g => g.length > 1);
  const dupeRows = dupeGroups.reduce((s, g) => s + (g.length - 1), 0);

  // Source-fed collisions ONLY (rows with credential_id) — the EXACT set a
  // partial `UNIQUE ... WHERE credential_id IS NOT NULL` would constrain.
  // If this is 0, that partial index builds clean with NO dedup migration.
  const srcGroups = new Map<string, typeof rows>();
  for (const r of rows) {
    if (!r.schema_id || !r.workspace_id || !r.credential_id) continue;
    const k = `${r.workspace_id}|${r.schema_id}|${r.name}`;
    let arr = srcGroups.get(k);
    if (!arr) { arr = []; srcGroups.set(k, arr); }
    arr.push(r);
  }
  const srcDupeGroups = [...srcGroups.values()].filter(g => g.length > 1);
  const srcDupeRows = srcDupeGroups.reduce((s, g) => s + (g.length - 1), 0);
  const rowsWithCredential = rows.filter(r => r.credential_id).length;

  console.log('\n── datasets introspection ──────────────────────────────');
  console.log('total_datasets            :', total);
  console.log('rows with credential_id   :', rowsWithCredential, '  (source-fed tables)');
  console.log('schema_id NULL            :', nullSchema);
  console.log('workspace_id NULL         :', nullWorkspace);
  console.log('status=orphaned remaining :', orphanedRemaining, '  (expect 0 after 20261236 migration)');
  console.log('coordinate dupe GROUPS    :', dupeGroups.length, '(all datasets)');
  console.log('coordinate dupe ROWS      :', dupeRows);
  console.log('  └─ SOURCE-FED dupe GROUPS:', srcDupeGroups.length, '  ← the partial-index-blocking set');
  console.log('  └─ SOURCE-FED dupe ROWS  :', srcDupeRows, '  (0 = partial UNIQUE builds clean, no dedup needed)');
  if (dupeGroups.length) {
    console.log('\nsample collisions (up to 15):');
    for (const g of dupeGroups.slice(0, 15)) {
      const f = g[0];
      const srcTag = g.some(r => r.credential_id) ? '  [SOURCE-FED]' : '';
      console.log(`  ws=${String(f.workspace_id).slice(0, 8)}  schema=${String(f.schema_id).slice(0, 8)}  name="${f.name}"  ×${g.length}${srcTag}`);
    }
  }
  console.log('────────────────────────────────────────────────────────\n');
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
