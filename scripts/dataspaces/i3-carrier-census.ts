/**
 * I·3 · EL CENSO DEL CARRIER DE PROCEDENCIA — la cola pendiente de I·1.
 *
 * I·1 arregló el LECTOR (`hydrateGovernance` acepta las dos formas del carrier y
 * traduce snake→camel). Lo que nadie había medido es **sobre cuántas filas reales
 * eso recupera algo**, y —más importante— **cuántos datasets no tienen carrier en
 * absoluto**.
 *
 * La pregunta que decide I·3, y está en `warehouse-index.md` §7:
 *
 *   `junction.ts` sólo lee el carrier `if (ds.file_id)`, y el carrier es
 *   `project_files.metadata`. `datasets.metadata` existe desde `20261239`, está
 *   declarado CANÓNICO en el contrato D1, y NO se selecciona siquiera. Un dataset
 *   con `file_id` NULL —permitido desde `20260631`— **pierde toda su gobernanza en
 *   silencio**: ni procedencia, ni tags, ni clasificación, ni `kind`.
 *
 * Esto NO corrige nada. Sólo cuenta. SÓLO LECTURA.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/i3-carrier-census.ts [--verbose]
 */
import supabaseAdmin from '../../lib/db/client';
import { hydrateGovernance } from '../../lib/compute/junction';

/** Las claves que llevan procedencia REAL, en las dos formas vivas en producción.
 *  Plana = el aterrizaje EDC; anidada bajo `provenance` = los 3 chokepoints de
 *  derivación. Se cuentan por separado para saber a cuál apunta el arreglo de I·1. */
const FLAT_KEYS = ['source', 'edc_transfer_id', 'edcTransferId', 'counterparty', 'agreement_id', 'agreementId'];
const PROV_KEYS = ['origin', 'sourceDatasetIds', 'source_dataset_ids', 'counterparty', 'edcTransferId',
  'edc_transfer_id', 'agreementId', 'agreement_id'];

const has = (o: Record<string, unknown> | null | undefined, keys: string[]): boolean =>
  !!o && keys.some((k) => o[k] != null);

interface DatasetRow {
  id: string;
  name: string | null;
  service: string | null;
  file_id: string | null;
  metadata: Record<string, unknown> | null;
  workspace_id: string | null;
}

async function main(): Promise<void> {
  const verbose = process.argv.includes('--verbose');
  console.log('═══ I·3 · censo del carrier de procedencia (sólo lectura) ═══\n');

  // Paginado: `datasets` supera el tope por defecto de PostgREST.
  const datasets: DatasetRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin
      .from('datasets')
      .select('id, name, service, file_id, metadata, workspace_id')
      .range(from, from + 999);
    if (error) throw new Error(`datasets: ${error.message}`);
    datasets.push(...((data ?? []) as DatasetRow[]));
    if (!data || data.length < 1000) break;
  }
  console.log(`datasets totales: ${datasets.length}\n`);

  const withFile = datasets.filter((d) => d.file_id);
  const noFile = datasets.filter((d) => !d.file_id);

  // El carrier de hoy.
  const fileIds = Array.from(new Set(withFile.map((d) => d.file_id as string)));
  const files = new Map<string, { metadata: Record<string, unknown> | null; type: string | null }>();
  for (let i = 0; i < fileIds.length; i += 500) {
    const { data, error } = await supabaseAdmin
      .from('project_files')
      .select('id, metadata, type')
      .in('id', fileIds.slice(i, i + 500));
    if (error) throw new Error(`project_files: ${error.message}`);
    for (const f of (data ?? []) as any[]) files.set(f.id, { metadata: f.metadata ?? null, type: f.type ?? null });
  }

  /** Por `service`: cuántos hay y cuántos llevan procedencia. Es lo que distingue
   *  «el productor escribe mal» de «el productor no ha corrido nunca». */
  const porServicio = new Map<string, { total: number; conProcedencia: number }>();
  for (const d of datasets) {
    const k = d.service ?? '(null)';
    const e = porServicio.get(k) ?? { total: 0, conProcedencia: 0 };
    e.total++;
    porServicio.set(k, e);
  }

  const tally = {
    sinCarrier: noFile.length,
    fileIdColgando: 0,
    carrierVacio: 0,
    procedenciaPlana: 0,
    procedenciaAnidada: 0,
    ambas: 0,
    datasetsMetadataPoblado: datasets.filter((d) => d.metadata && Object.keys(d.metadata).length > 0).length,
    derivados: 0,
    fronteraEdc: 0,
  };
  const huerfanosConDerivacion: string[] = [];

  for (const d of withFile) {
    const f = files.get(d.file_id as string);
    if (!f) { tally.fileIdColgando++; continue; }
    const md = (f.metadata ?? {}) as Record<string, unknown>;
    if (Object.keys(md).length === 0) { tally.carrierVacio++; continue; }

    const nested = md.provenance as Record<string, unknown> | undefined;
    const plana = has(md, FLAT_KEYS);
    const anidada = nested != null && typeof nested === 'object' && !Array.isArray(nested) && has(nested, PROV_KEYS);
    if (plana) tally.procedenciaPlana++;
    if (anidada) tally.procedenciaAnidada++;
    if (plana && anidada) tally.ambas++;
    if (plana || anidada) {
      const e = porServicio.get(d.service ?? '(null)');
      if (e) e.conProcedencia++;
    }

    // Lo que el LECTOR arreglado por I·1 entrega de verdad.
    const gov = hydrateGovernance(d.service, md);
    const p = gov.provenance ?? {};
    if (Array.isArray((p as any).sourceDatasetIds) && (p as any).sourceDatasetIds.length) tally.derivados++;
    if ((p as any).counterparty || (p as any).edcTransferId || (p as any).agreementId) tally.fronteraEdc++;
    if (verbose && (plana || anidada)) {
      console.log(`  · ${String(d.name).slice(0, 28).padEnd(28)} ${d.id.slice(0, 8)} ` +
        `plana=${plana} anidada=${anidada} origin=${(p as any).origin ?? '—'} ` +
        `src=${((p as any).sourceDatasetIds ?? []).length} cp=${(p as any).counterparty ?? '—'}`);
    }
  }

  // ¿Alguno de los huérfanos (file_id NULL) es un dataset DERIVADO? Ésos son los
  // que pierden linaje real, no sólo un slot vacío.
  for (const d of noFile) {
    if (d.metadata && Object.keys(d.metadata).length > 0) huerfanosConDerivacion.push(d.id);
  }

  console.log('── el carrier de HOY (project_files.metadata) ──');
  console.log(`  datasets CON file_id ................. ${withFile.length}`);
  console.log(`    · file_id colgando (sin fila) ...... ${tally.fileIdColgando}`);
  console.log(`    · carrier vacío .................... ${tally.carrierVacio}`);
  console.log(`    · procedencia PLANA (aterrizaje EDC) ${tally.procedenciaPlana}`);
  console.log(`    · procedencia ANIDADA (derivación) . ${tally.procedenciaAnidada}   ← lo que I·1 desbloqueó`);
  console.log(`    · las dos formas a la vez .......... ${tally.ambas}`);
  console.log('\n── lo que el lector ENTREGA hoy (post-I·1) ──');
  console.log(`    · con sourceDatasetIds (linaje) .... ${tally.derivados}`);
  console.log(`    · con frontera EDC (cp/transfer/ag.) ${tally.fronteraEdc}`);
  console.log('\n── por productor (service) ──');
  for (const [svc, e] of [...porServicio.entries()].sort((a, b) => b[1].total - a[1].total)) {
    console.log(`    ${svc.padEnd(24)} ${String(e.total).padStart(4)}  con procedencia: ${e.conProcedencia}`);
  }

  console.log('\n── el agujero de I·3 ──');
  console.log(`  datasets SIN file_id ................. ${tally.sinCarrier}   ← gobernanza INALCANZABLE por construcción`);
  console.log(`  datasets.metadata poblado ............ ${tally.datasetsMetadataPoblado}   ← el carrier canónico que NADIE lee`);
  if (huerfanosConDerivacion.length) {
    console.log(`  huérfanos CON datasets.metadata ...... ${huerfanosConDerivacion.length}` +
      `  (${huerfanosConDerivacion.slice(0, 5).map((i) => i.slice(0, 8)).join(', ')}…)`);
  }

  console.log('\n── veredicto ──');
  if (tally.sinCarrier === 0) {
    console.log('  Ningún dataset queda hoy sin carrier: I·3 es higiene, no incidente.');
  } else {
    const pct = ((tally.sinCarrier / datasets.length) * 100).toFixed(1);
    console.log(`  ${tally.sinCarrier} datasets (${pct} %) no pueden tener gobernanza HOY, hagan lo que hagan`);
    console.log('  sus productores: el lector ni siquiera mira. I·3 no es una migración de');
    console.log('  columna — es la diferencia entre que Index registre o no registre.');
  }
  console.log();
}

main().catch((e) => { console.error('\n✗', e?.message ?? e, '\n'); process.exit(1); });
