/**
 * N·2c · barrido manual del reconciliador de `datasets.row_count`.
 *
 * DRY-RUN POR DEFECTO. Pregunta al catálogo de verdad y reporta el veredicto real;
 * lo que no ocurre es la escritura. Para aplicar: `--apply`.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/reconcile-row-counts.ts [--apply] [--limit N]
 */
import { reconcileRowCounts } from '../../lib/compute/reconcile-stats';

const ICON: Record<string, string> = {
  match: '✓', drifted: '⇄', skipped: '·', unknown: '⚠',
};

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const li = process.argv.indexOf('--limit');
  const limit = li >= 0 ? Number(process.argv[li + 1]) : 200;

  console.log(`═══ N·2c · reconciliar row_count ${apply ? '(APLICANDO)' : '(dry-run)'} ═══\n`);
  const sweep = await reconcileRowCounts({ dryRun: !apply, limit });

  for (const r of sweep.results) {
    const detail = r.verdict === 'drifted'
      ? `PG=${r.pgRowCount} → catálogo=${r.catalogRowCount}${r.applied ? ' [ESCRITO]' : ''}`
      : r.reason;
    console.log(`  ${ICON[r.verdict]} ${r.verdict.padEnd(8)} ${r.datasetId.slice(0, 8)} — ${detail}`);
  }

  const by = (v: string) => sweep.results.filter((r) => r.verdict === v).length;
  console.log('\n── veredicto ──');
  console.log(`  escaneados ${sweep.scanned} · match ${by('match')} · drifted ${sweep.drifted}` +
    ` · skipped ${by('skipped')} · unknown ${by('unknown')}`);

  if (sweep.tripped) {
    console.log(
      `\n  🛑 CORTACIRCUITOS: ${sweep.drifted} divergencias superan el tope.` +
        '\n     La sombra midió CERO deriva, así que un pico así es más probable que sea' +
        '\n     un fallo sistémico (catálogo, namespace, credenciales) que N escrituras' +
        '\n     perdidas. NO se escribió nada. Reanudar es decisión humana.\n',
    );
    process.exit(2);
  }
  console.log(`  aplicados: ${sweep.applied}${sweep.dryRun ? ' (dry-run — no se escribió nada)' : ''}\n`);
}

main().catch((e) => {
  console.error('\n✗', e?.message ?? e, '\n');
  process.exit(1);
});
