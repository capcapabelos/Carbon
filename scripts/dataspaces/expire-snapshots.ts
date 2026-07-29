/**
 * R·3 · aplicar (o planificar) la retención de snapshots del lakehouse.
 *
 * Conservar el linaje tiene una factura MEDIDA: +2 snapshots por operación. Esto
 * es lo que le pone techo. La política NO está aquí: está DECLARADA en las
 * propiedades estándar de cada tabla Iceberg (`history.expire.*`), y esto solo la
 * ejecuta.
 *
 * ⚠️ Expirar NO recupera almacenamiento. En pyiceberg 0.11.1 es metadata-only:
 * acota la ventana recuperable y el tamaño de `metadata.json`, pero los ficheros
 * que ya no referencia nadie siguen en R2 hasta que algo los recoja. Lo que este
 * script imprime es historia retirada, no espacio liberado — no confundir.
 *
 * Por defecto DRY-RUN. Para aplicar de verdad hay que pedirlo con `--apply`.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/expire-snapshots.ts \
 *     [--apply] [--dataset <id>] [--limit N] [--max-age-ms N] [--min-keep N]
 *
 * `--max-age-ms` / `--min-keep` hacen un barrido PUNTUAL con la política que pide
 * el operador en vez de la que declara la tabla (el reporte lo marca como
 * `override`). Es para una limpieza dirigida tras un incidente, no para el día a
 * día: la política vigente es la de la tabla.
 */
import { expireSnapshots } from '../../lib/lakehouse/retention-client';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const dias = (ms: number) => `${(ms / 86_400_000).toFixed(1)}d`;

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const datasetId = arg('dataset');
  const limitRaw = arg('limit');

  console.log('═══ R·3 · retención de snapshots ═══');
  console.log(`modo: ${apply ? '⚠️  APLICANDO (expira de verdad)' : 'dry-run (no toca nada)'}`);
  if (datasetId) console.log(`dataset: ${datasetId}`);

  const maxAgeRaw = arg('max-age-ms');
  const minKeepRaw = arg('min-keep');
  if (maxAgeRaw || minKeepRaw) {
    console.log(
      `⚠️  override del operador: ${maxAgeRaw ? `edad ≤ ${maxAgeRaw}ms` : 'edad de la tabla'}` +
        `, ${minKeepRaw ? `mínimo ${minKeepRaw}` : 'mínimo de la tabla'}`,
    );
  }

  const sweep = await expireSnapshots({
    datasetId,
    dryRun: !apply,
    limit: limitRaw ? Number(limitRaw) : undefined,
    maxAgeMs: maxAgeRaw ? Number(maxAgeRaw) : undefined,
    minToKeep: minKeepRaw ? Number(minKeepRaw) : undefined,
  });

  console.log(`namespace: ${sweep.namespace}`);
  console.log(`tablas barridas: ${sweep.tablesScanned}`);

  if (sweep.errors.length > 0) {
    console.log(`\n✗ ${sweep.errors.length} tabla(s) no se pudieron barrer:`);
    for (const e of sweep.errors.slice(0, 10)) console.log(`   ${e.identifier}: ${e.error}`);
  }

  if (sweep.tables.length === 0) {
    console.log('\nNinguna tabla tenía snapshots que expirar bajo su política.');
  } else {
    console.log(`\nTablas con historia ${apply ? 'retirada' : 'a retirar'}:`);
    for (const t of sweep.tables) {
      // En dry-run `snapshotsAfter` es el real (no se tocó nada), así que se
      // muestra la PROYECCIÓN — si no, un "6 → 6" se lee como que no haría nada.
      const despues = apply ? t.snapshotsAfter : t.snapshotsBefore - t.expiredCount;
      console.log(
        `  ${t.identifier}\n` +
          `     ${t.snapshotsBefore} → ${despues}${apply ? '' : ' (proyectado)'} snapshots  (${t.expiredCount} ${apply ? 'expirados' : 'expirables'})\n` +
          `     política: edad ≤ ${dias(t.policy.maxSnapshotAgeMs)}, mínimo ${t.policy.minSnapshotsToKeep}` +
          `  [${
            t.policy.source === 'table'
              ? 'declarada en la tabla'
              : t.policy.source === 'override'
                ? '⚠️ override del operador'
                : '⚠️ default del entorno'
          }]\n` +
          `     conservados: ${t.keptRecent} por el mínimo · ${t.keptPinnedByRef} fijados por tag/rama`,
      );
    }
  }

  const sinDeclarar = sweep.tables.filter((t) => t.policy.source === 'default').length;
  if (sinDeclarar > 0) {
    console.log(
      `\n⚠️ ${sinDeclarar} tabla(s) no declaran la política (nacieron antes): se les aplicó` +
        ' el default del entorno. Las tablas nuevas la llevan desde su creación.',
    );
  }

  console.log(`\ntotal ${apply ? 'expirado' : 'expirable'}: ${sweep.expiredTotal} snapshots`);
  console.log(
    '\n📌 Esto retira HISTORIA, no libera ESPACIO: expirar es metadata-only en' +
      ' pyiceberg 0.11.1. Los ficheros huérfanos siguen en R2.',
  );
  if (!apply) console.log('   (dry-run: no se ha tocado nada. Añade --apply para ejecutarlo.)');
}

main().catch((err) => {
  console.error('\n✗ barrido abortado:', err);
  process.exit(1);
});
