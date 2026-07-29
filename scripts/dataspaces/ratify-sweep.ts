/**
 * JOP · una pasada de `ratify` a mano — la misma que corre el scheduler.
 *
 * La cola son las transacciones `open` que llevan más de RATIFY_MIN_AGE_MS
 * abiertas: tras B1/B2 eso significa literalmente "operaciones cuyo desenlace no
 * se sabe". Cada una se resuelve preguntándole al CATÁLOGO, no adivinando.
 *
 * Por defecto DRY-RUN: pregunta de verdad y da el veredicto real, pero no escribe.
 * `ratify` es el único punto del sistema autorizado a escribir `aborted`, así que
 * aplicar hay que pedirlo.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/ratify-sweep.ts \
 *     [--apply] [--dataset <id>] [--min-age-ms N] [--limit N]
 */
import { ratifyOpenTransactions, RATIFY_MIN_AGE_MS } from '../../lib/compute/ratify';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const minAgeRaw = arg('min-age-ms');
  const minAgeMs = minAgeRaw ? Number(minAgeRaw) : RATIFY_MIN_AGE_MS;

  console.log('═══ JOP · pasada de ratify ═══');
  console.log(`modo: ${apply ? '⚠️  APLICANDO (escribe el estado terminal)' : 'dry-run (no escribe)'}`);
  console.log(`margen: solo txns abiertas hace más de ${(minAgeMs / 60000).toFixed(1)} min`);

  const sweep = await ratifyOpenTransactions({
    dryRun: !apply,
    minAgeMs,
    datasetId: arg('dataset'),
    limit: arg('limit') ? Number(arg('limit')) : undefined,
  });

  console.log(`\nen cola: ${sweep.queued} · procesadas: ${sweep.scanned}`);

  if (sweep.queued === 0) {
    console.log('\n✓ Nada que reconciliar: ninguna operación con desenlace desconocido.');
    return;
  }

  for (const r of sweep.results) {
    const icono =
      r.verdict === 'committed' ? '✓' : r.verdict === 'aborted' ? '✗' : r.verdict === 'unknown' ? '?' : '–';
    console.log(`  ${icono} ${r.txnId.slice(0, 8)} ds=${r.datasetId.slice(0, 8)} → ${r.verdict}`);
    console.log(`      ${r.reason}`);
  }

  console.log('\nveredictos:', JSON.stringify(sweep.byVerdict));

  if (sweep.breakerTripped) {
    console.log(
      '\n🛑 CORTACIRCUITOS: demasiados abortos en una pasada, se dejó de procesar.\n' +
        '   Con la cola normalmente a cero, esto apunta a un fallo SISTÉMICO (catálogo\n' +
        '   caído, namespace mal resuelto, credenciales) antes que a escrituras\n' +
        '   perdidas. Lo no procesado sigue `open`, que es el estado seguro.',
    );
  }
  if (!apply) console.log('\n(dry-run: no se ha escrito nada. Añade --apply para aplicarlo.)');
}

main().catch((err) => {
  console.error('\n✗ pasada abortada:', err);
  process.exit(1);
});
