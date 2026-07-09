// scripts/lakehouse-write-flags.ts
// ═══════════════════════════════════════════════════════════════════
// Stage 0c · P1/P3 — manage lakehouse_write_flags (the per-writer SINK mode the
// write-router resolves). Mirror of lakehouse-flags.ts for the write side. Safer
// than hand SQL: validates writerId against the registry, mode against the enum,
// and REFUSES a mode above the writer's capability ceiling (maxMode) — which the
// router would clamp anyway, so setting it would only mislead.
//
// USAGE:
//   dotenv -e .env.local -- tsx scripts/lakehouse-write-flags.ts list
//   dotenv -e .env.local -- tsx scripts/lakehouse-write-flags.ts set <writerId> <mode> [--workspace <id>] [--dataset <id>] [--note "..."]
//   dotenv -e .env.local -- tsx scripts/lakehouse-write-flags.ts clear <writerId> [--workspace <id>] [--dataset <id>]
//
//   modes: pg | dual | iceberg_native
//   scope: none = global · --workspace = per-workspace · --dataset = per-dataset
// ═══════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/db/client';
import { WRITER_REGISTRY, rankSinkMode, type SinkMode } from '@/lib/lakehouse/port-registry';

const MODES: SinkMode[] = ['pg', 'dual', 'iceberg_native'];

function opt(argv: string[], name: string): string | null {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
}

function scopeLabel(ws: string | null, ds: string | null): string {
  return ds ? `dataset=${ds}` : ws ? `workspace=${ws}` : 'global';
}

async function clearOne(writerId: string, ws: string | null, ds: string | null): Promise<void> {
  let q = supabaseAdmin.from('lakehouse_write_flags').delete().eq('writer_id', writerId);
  if (ds) q = q.eq('scope_dataset_id', ds);
  else if (ws) q = q.is('scope_dataset_id', null).eq('scope_workspace_id', ws);
  else q = q.is('scope_dataset_id', null).is('scope_workspace_id', null);
  const { error } = await q;
  if (error) throw new Error(error.message);
}

async function list(): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from('lakehouse_write_flags')
    .select('writer_id, mode, scope_workspace_id, scope_dataset_id, note')
    .order('writer_id');
  if (error) throw new Error(error.message);

  console.log('Registry (compile-time default → ceiling):');
  for (const [id, spec] of Object.entries(WRITER_REGISTRY)) {
    console.log(
      `  ${id.padEnd(20)} default=${spec.defaultMode.padEnd(14)} max=${spec.maxMode.padEnd(14)} wave=${spec.wave}`,
    );
  }
  console.log(`\nRuntime overrides (lakehouse_write_flags): ${data?.length ?? 0}`);
  for (const f of data ?? []) {
    console.log(
      `  ${f.writer_id.padEnd(20)} ${f.mode.padEnd(14)} ${scopeLabel(f.scope_workspace_id, f.scope_dataset_id)}${f.note ? '  // ' + f.note : ''}`,
    );
  }
}

async function set(writerId: string, mode: string, argv: string[]): Promise<void> {
  const spec = WRITER_REGISTRY[writerId];
  if (!spec) {
    throw new Error(
      `unknown writerId "${writerId}". Registered: ${Object.keys(WRITER_REGISTRY).join(', ')}`,
    );
  }
  if (!MODES.includes(mode as SinkMode)) {
    throw new Error(`invalid mode "${mode}" (one of: ${MODES.join(', ')})`);
  }
  if (rankSinkMode(mode as SinkMode) > rankSinkMode(spec.maxMode)) {
    throw new Error(
      `writer "${writerId}" has ceiling maxMode=${spec.maxMode}; "${mode}" would be clamped by the router. ` +
        `Refused — it would only mislead. (This writer is oleada ${spec.wave}.)`,
    );
  }
  const ws = opt(argv, '--workspace');
  const ds = opt(argv, '--dataset');
  const note = opt(argv, '--note');

  // Replace any existing override at the same scope (partial unique indexes).
  await clearOne(writerId, ws, ds);
  const { error } = await supabaseAdmin.from('lakehouse_write_flags').insert({
    writer_id: writerId,
    mode,
    scope_workspace_id: ws,
    scope_dataset_id: ds,
    note,
    updated_at: new Date().toISOString(),
    updated_by: 'lakehouse-write-flags-cli',
  });
  if (error) throw new Error(error.message);
  console.log(`✅ set ${writerId} → ${mode} (${scopeLabel(ws, ds)})`);
}

async function clear(writerId: string, argv: string[]): Promise<void> {
  const ws = opt(argv, '--workspace');
  const ds = opt(argv, '--dataset');
  await clearOne(writerId, ws, ds);
  console.log(
    `✅ cleared override for ${writerId} (${scopeLabel(ws, ds)}) → falls back to registry default`,
  );
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  if (cmd === 'list') {
    await list();
  } else if (cmd === 'set') {
    if (!argv[1] || !argv[2]) {
      throw new Error('usage: set <writerId> <mode> [--workspace id] [--dataset id] [--note "..."]');
    }
    await set(argv[1], argv[2], argv);
  } else if (cmd === 'clear') {
    if (!argv[1]) throw new Error('usage: clear <writerId> [--workspace id] [--dataset id]');
    await clear(argv[1], argv);
  } else {
    console.log('commands: list | set <writerId> <mode> [scope] | clear <writerId> [scope]');
    console.log(`modes: ${MODES.join(' | ')}`);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('[lakehouse-write-flags] FAILED:', err.message ?? err);
  process.exit(1);
});
