// scripts/lakehouse-flags.ts
// ═══════════════════════════════════════════════════════════════════
// Stage 0b · P2 — manage lakehouse_read_flags (the per-reader mode overrides
// the read-router resolves). Safer than hand-written SQL: validates readerId
// against the registry and mode against the enum, and shows the effective state.
//
// USAGE:
//   dotenv -e .env.local -- tsx scripts/lakehouse-flags.ts list
//   dotenv -e .env.local -- tsx scripts/lakehouse-flags.ts set <readerId> <mode> [--workspace <id>] [--dataset <id>] [--note "..."]
//   dotenv -e .env.local -- tsx scripts/lakehouse-flags.ts clear <readerId> [--workspace <id>] [--dataset <id>]
//
//   modes: off | shadow | iceberg | iceberg_only
//   scope: none = global · --workspace = per-workspace · --dataset = per-dataset
// ═══════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/db/client';
import { READER_REGISTRY } from '@/lib/lakehouse/port-registry';

const MODES = ['off', 'shadow', 'iceberg', 'iceberg_only'];

function opt(argv: string[], name: string): string | null {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
}

function scopeLabel(ws: string | null, ds: string | null): string {
  return ds ? `dataset=${ds}` : ws ? `workspace=${ws}` : 'global';
}

async function clearOne(readerId: string, ws: string | null, ds: string | null): Promise<void> {
  let q = supabaseAdmin.from('lakehouse_read_flags').delete().eq('reader_id', readerId);
  if (ds) q = q.eq('scope_dataset_id', ds);
  else if (ws) q = q.is('scope_dataset_id', null).eq('scope_workspace_id', ws);
  else q = q.is('scope_dataset_id', null).is('scope_workspace_id', null);
  const { error } = await q;
  if (error) throw new Error(error.message);
}

async function list(): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from('lakehouse_read_flags')
    .select('reader_id, mode, scope_workspace_id, scope_dataset_id, note')
    .order('reader_id');
  if (error) throw new Error(error.message);

  console.log('Registry defaults (compile-time):');
  for (const [id, spec] of Object.entries(READER_REGISTRY)) {
    console.log(`  ${id.padEnd(24)} ${spec.defaultMode.padEnd(12)} ${spec.freshness.padEnd(9)} ${spec.difficulty}`);
  }
  console.log(`\nRuntime overrides (lakehouse_read_flags): ${data?.length ?? 0}`);
  for (const f of data ?? []) {
    console.log(
      `  ${f.reader_id.padEnd(24)} ${f.mode.padEnd(12)} ${scopeLabel(f.scope_workspace_id, f.scope_dataset_id)}${f.note ? '  // ' + f.note : ''}`,
    );
  }
}

async function set(readerId: string, mode: string, argv: string[]): Promise<void> {
  if (!READER_REGISTRY[readerId]) {
    throw new Error(
      `unknown readerId "${readerId}". Registered: ${Object.keys(READER_REGISTRY).join(', ')}`,
    );
  }
  if (!MODES.includes(mode)) throw new Error(`invalid mode "${mode}" (one of: ${MODES.join(', ')})`);
  const ws = opt(argv, '--workspace');
  const ds = opt(argv, '--dataset');
  const note = opt(argv, '--note');

  // Replace any existing override at the same scope (the partial unique indexes
  // allow one per scope level).
  await clearOne(readerId, ws, ds);
  const { error } = await supabaseAdmin.from('lakehouse_read_flags').insert({
    reader_id: readerId,
    mode,
    scope_workspace_id: ws,
    scope_dataset_id: ds,
    note,
    updated_at: new Date().toISOString(),
    updated_by: 'lakehouse-flags-cli',
  });
  if (error) throw new Error(error.message);
  console.log(`✅ set ${readerId} → ${mode} (${scopeLabel(ws, ds)})`);
}

async function clear(readerId: string, argv: string[]): Promise<void> {
  const ws = opt(argv, '--workspace');
  const ds = opt(argv, '--dataset');
  await clearOne(readerId, ws, ds);
  console.log(`✅ cleared override for ${readerId} (${scopeLabel(ws, ds)}) → falls back to registry default`);
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  if (cmd === 'list') {
    await list();
  } else if (cmd === 'set') {
    if (!argv[1] || !argv[2]) throw new Error('usage: set <readerId> <mode> [--workspace id] [--dataset id] [--note "..."]');
    await set(argv[1], argv[2], argv);
  } else if (cmd === 'clear') {
    if (!argv[1]) throw new Error('usage: clear <readerId> [--workspace id] [--dataset id]');
    await clear(argv[1], argv);
  } else {
    console.log('commands: list | set <readerId> <mode> [scope] | clear <readerId> [scope]');
    console.log(`modes: ${MODES.join(' | ')}`);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('[lakehouse-flags] FAILED:', err.message ?? err);
  process.exit(1);
});
