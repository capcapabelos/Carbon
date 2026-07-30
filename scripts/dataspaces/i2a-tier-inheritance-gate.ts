/**
 * I·2a · GATE — un derivado HEREDA el tier de su padre.
 *
 * Por qué esto y no un test unitario. `inheritedTier` es puro y ya está probado;
 * lo que se rompió no fue el cálculo, sino que **nadie lo llamaba** desde cuatro
 * de los cinco sitios que crean derivados. Un test que llame a la función no habría
 * visto nada — el fallo vivía en la ausencia de la llamada. Y el tipo tampoco
 * ayuda: `tier` es opcional en `DatasetArtifactInput`, así que borrar la línea
 * compila. La única guarda que ve el fallo real es **medirlo sobre los datos**.
 *
 * Cómo se lee el resultado. `BASELINE` es la deuda HISTÓRICA: los derivados que ya
 * nacieron sin tier antes de I·2a. No se corrigen hacia atrás (sembrar estado que
 * no se observó es inventar), así que el gate no exige cero: exige **que no suba**.
 * Si sube, alguien volvió a crear un derivado sin heredar y la regresión está viva.
 *
 * SÓLO LECTURA. Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/i2a-tier-inheritance-gate.ts
 */
import supabaseAdmin from '../../lib/db/client';

/** Los derivados que YA habían perdido el tier cuando I·2a aterrizó (2026-07-30):
 *  dos transform paths de `bronze_clientes`. Medido, no estimado. */
const BASELINE = 2;

/** Los servicios que produce un cuerpo de derivación. Si aparece uno nuevo, se
 *  añade aquí — y que haya que añadirlo es la señal de que nació otro productor. */
const DERIVED_SERVICES = ['transform_path', 'transform', 'pipeline_output'];

interface Row {
  id: string; name: string | null; service: string | null;
  tier: string | null; file_id: string | null;
}

async function main(): Promise<void> {
  console.log('═══ I·2a · gate — ¿hereda el derivado el tier de su padre? ═══\n');

  const { data, error } = await supabaseAdmin
    .from('datasets').select('id, name, service, tier, file_id').limit(5000);
  if (error) throw new Error(`datasets: ${error.message}`);
  const rows = (data ?? []) as Row[];
  const byId = new Map(rows.map((r) => [r.id, r]));

  const derivados = rows.filter((r) => DERIVED_SERVICES.includes(r.service ?? ''));
  const fileIds = derivados.map((r) => r.file_id).filter(Boolean) as string[];

  const metaByFile = new Map<string, any>();
  for (let i = 0; i < fileIds.length; i += 500) {
    const { data: pf } = await supabaseAdmin
      .from('project_files').select('id, metadata').in('id', fileIds.slice(i, i + 500));
    for (const f of (pf ?? []) as any[]) metaByFile.set(f.id, f.metadata ?? {});
  }

  const perdidos: string[] = [];
  let sinSource = 0;

  for (const d of derivados) {
    const md = (d.file_id ? metaByFile.get(d.file_id) : null) ?? {};
    // Las dos formas del carrier, igual que `hydrateGovernance`: la clave suelta
    // que escriben los cuerpos de derivación y el bloque anidado de la Fase D.
    const srcIds: string[] = [
      md.source_dataset_id,
      md.source_dataset_right,
      ...(Array.isArray(md.provenance?.sourceDatasetIds) ? md.provenance.sourceDatasetIds : []),
    ].filter(Boolean);
    if (srcIds.length === 0) { sinSource++; continue; }

    // El tier esperado es el MÁS ALTO de las fuentes (un join con un lado gold no
    // degrada a bronze). Aquí basta con «alguna fuente tenía tier y el hijo no».
    const fuentesConTier = srcIds.map((i) => byId.get(i)?.tier).filter(Boolean);
    if (fuentesConTier.length > 0 && !d.tier) {
      perdidos.push(
        `    🔴 ${String(d.name).slice(0, 30).padEnd(30)} tier=null  ← fuentes con tier: ` +
          srcIds.map((i) => `${byId.get(i)?.name ?? i.slice(0, 8)}=${byId.get(i)?.tier ?? '—'}`).join(', '),
      );
    }
  }

  console.log(`  derivados examinados: ${derivados.length} (${sinSource} sin source resoluble)`);
  if (perdidos.length) {
    console.log('\n  tier PERDIDO:\n');
    console.log(perdidos.join('\n'));
  }

  console.log(`\n── veredicto ──`);
  console.log(`  perdidos: ${perdidos.length} · baseline histórico: ${BASELINE}`);

  if (perdidos.length > BASELINE) {
    console.error(
      `\n  ✗ REGRESIÓN — ${perdidos.length} > ${BASELINE}. Un cuerpo de derivación ha` +
        '\n    vuelto a crear un output sin heredar el tier. Ver' +
        '\n    docs/architecture/index-i2a-approach.md §4.\n',
    );
    process.exit(1);
  }
  if (perdidos.length < BASELINE) {
    console.log(`\n  ⚠ el gate puede apretarse: pon BASELINE = ${perdidos.length}.`);
  }
  console.log('\n  ✓ ningún derivado NUEVO ha perdido el tier de su padre.\n');
}

main().catch((e) => { console.error('\n✗', e?.message ?? e, '\n'); process.exit(1); });
