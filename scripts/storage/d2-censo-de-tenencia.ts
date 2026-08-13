#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ D·2 · EL CENSO DE TENENCIA — generado por el derivador, no escrito a mano.
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/d2-censo-de-tenencia.ts
//
// Approach: docs/architecture/tenencia-derivada-approach.md
//
// ── QUÉ ES, Y POR QUÉ IMPORTA QUE LO EMITA EL DERIVADOR ──────────────────────
// El inventario de la limpieza **no se escribe: se deriva**. Si lo redactara una
// persona, sería una sexta copia del mismo hecho — exactamente el problema que este
// trabajo cierra. Aquí el oráculo es `coordenadasDeInquilino`, y lo que sale es la
// diferencia entre lo que Index GUARDA y lo que de esas dos entradas SE DEDUCE.
//
// ── QUÉ CUBRE, Y QUÉ NO — dicho, no omitido (regla 54) ───────────────────────
//   ① warehouse_name    ✅ hay copia almacenada en Index
//   ② key_prefix        ✅ idem
//   ④ iceberg_namespace ✅ una copia POR DATASET
//   ⑤ el warehouse en Lakekeeper  ✅ se le pregunta al sustrato
//   ③ el prefijo de la cara  ⛔ **NO tiene copia almacenada: se computa**. Su
//      superficie de divergencia es CÓDIGO, no dato ⇒ lo cubre el trinquete de D·6,
//      no este censo. Omitirlo sin decirlo dejaría un verde que no cubre lo que
//      parece cubrir.
//
// ⚠️ Sólo lee. No crea, no borra, no repara.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { upstreamToken } from '@/lib/governance/catalog-upstream';
import {
  coordenadasDeInquilino,
  divergencias,
  leerCodificacion,
  type Divergencia,
} from '@/lib/storage/tenant-coordinates';

/** Los entornos que se prueban cuando la fila no dice cuál es el suyo. Es una
 *  HIPÓTESIS, no una suposición: se dice cuál explica la fila, o que ninguna. */
const HIPOTESIS = (process.env.D2_ENVS ?? 'prod,test,dev').split(',').map((s) => s.trim()).filter(Boolean);

const ok = (b: boolean) => (b ? '✅' : '⛔');

interface FilaTenant {
  workspace_id: string;
  warehouse_name: string | null;
  key_prefix: string | null;
  dedicated_storage: boolean | null;
  state: string | null;
}

async function warehousesDelSustrato(): Promise<Set<string> | null> {
  const base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/catalog$/, '').replace(/\/$/, '');
  if (!base) return null;
  try {
    const r = await fetch(`${base}/management/v1/warehouse`, {
      headers: { authorization: `Bearer ${await upstreamToken()}` },
    });
    if (!r.ok) return null;
    const { warehouses } = (await r.json()) as { warehouses: { id: string; name: string }[] };
    return new Set(warehouses.map((w) => w.name));
  } catch {
    // Ver el veredicto: no poder preguntarle al sustrato NO es «coincide».
    return null;
  }
}

async function main(): Promise<void> {
  console.log('\n⭐⭐ D·2 · censo de tenencia — emitido por el derivador\n');

  const { data: tw, error } = await supabaseAdmin
    .from('tenant_warehouses')
    .select('workspace_id, warehouse_name, key_prefix, dedicated_storage, state');
  if (error) throw new Error(`tenant_warehouses: ${error.message}`);
  const filas = (tw ?? []) as FilaTenant[];

  const { data: ds, error: e2 } = await supabaseAdmin
    .from('datasets').select('workspace_id, iceberg_namespace').not('workspace_id', 'is', null);
  if (e2) throw new Error(`datasets: ${e2.message}`);

  const datasetsPorWs = new Map<string, string[]>();
  for (const d of ds ?? []) {
    const w = d.workspace_id as string;
    if (!datasetsPorWs.has(w)) datasetsPorWs.set(w, []);
    datasetsPorWs.get(w)!.push((d.iceberg_namespace as string) ?? '');
  }

  const sustrato = await warehousesDelSustrato();
  console.log(`  insumo: ${filas.length} filas de tenencia · ${(ds ?? []).length} datasets`);
  console.log(`  hipótesis de entorno probadas: ${HIPOTESIS.join(' · ')}`);
  console.log(`  sustrato (Lakekeeper): ${sustrato ? `${sustrato.size} warehouses` : '⚠️ NO SE PUDO CONSULTAR'}\n`);

  // ── ①②⑤ · la fila de tenencia contra su derivación ───────────────────────
  console.log('─'.repeat(78));
  console.log('  ①② la fila de Index · ⑤ el sustrato\n');

  let libres = 0;   // divergencias reparables sin tocar bytes
  let mudanzas = 0; // las que exigen mover datos
  let sinExplicar = 0;

  for (const f of filas) {
    const ws = f.workspace_id;
    const nDatasets = (datasetsPorWs.get(ws) ?? []).length;
    const almacenado = { warehouseName: f.warehouse_name, keyPrefix: f.key_prefix };

    // ⭐ No se supone el entorno: se prueba cada hipótesis y se dice cuál lo explica.
    let ganadora: { env: string; div: Divergencia[] } | null = null;
    const todas: { env: string; div: Divergencia[] }[] = [];
    for (const env of HIPOTESIS) {
      const div = divergencias(coordenadasDeInquilino(ws, env), almacenado);
      todas.push({ env, div });
      if (div.length === 0 && !ganadora) ganadora = { env, div };
    }

    const etiqueta = `${ws.slice(0, 8)}  ${String(nDatasets).padStart(4)} ds  ` +
      `${f.dedicated_storage ? 'dedicado' : 'COMPARTIDO'}`;

    if (ganadora) {
      console.log(`  ${ok(true)} ${etiqueta}  → coherente en '${ganadora.env}'`);
      continue;
    }

    // Ninguna hipótesis la explica: la fila se contradice a sí misma.
    sinExplicar++;
    const mejor = todas.reduce((a, b) => (a.div.length <= b.div.length ? a : b));
    console.log(`  ${ok(false)} ${etiqueta}  → NINGUNA hipótesis la explica`);
    for (const d of mejor.div) {
      // ⚠️ La clasificación que hace seguro el plan: reparar el prefijo de una fila
      // CON bytes detrás no es una corrección, es una mudanza (approach §4).
      const esMudanza = d.codificacion === 'keyPrefix' && nDatasets > 0;
      if (esMudanza) mudanzas++; else libres++;
      console.log(
        `        ${d.codificacion}: esperado '${d.esperado}' · encontrado '${d.encontrado}' ` +
          `[${d.motivo}] ${esMudanza ? '⛔ MUDANZA (hay bytes debajo)' : '· reparable'}`,
      );
    }

    // ⑤ ¿existe de verdad en el sustrato lo que la fila afirma?
    if (sustrato && f.warehouse_name) {
      const existe = sustrato.has(f.warehouse_name);
      console.log(`        ⑤ Lakekeeper conoce '${f.warehouse_name}': ${existe ? '✅ sí' : '⛔ NO'}`);
    }
  }

  // ── ⑤·bis · Y AL REVÉS: ¿qué hay en el sustrato que Index no reclama? ────
  //
  // Un censo que sólo mira de Index hacia fuera cuenta lo que sobra en Index y no
  // ve lo que sobra debajo. Es la misma mitad que se olvida en toda proyección
  // (regla 56): mirar sólo las altas y no las bajas.
  let huerfanosDelSustrato: string[] = [];
  if (sustrato) {
    console.log('\n' + '─'.repeat(78));
    console.log('  ⑤·bis warehouses del sustrato que NINGUNA fila de Index reclama\n');
    const reclamados = new Set(filas.map((f) => f.warehouse_name).filter(Boolean) as string[]);
    const compartido = process.env.LAKEHOUSE_REST_WAREHOUSE ?? 'lakehouse';
    huerfanosDelSustrato = [...sustrato].filter((n) => n !== compartido && !reclamados.has(n));
    if (!huerfanosDelSustrato.length) {
      console.log('     ✅ ninguno — el sustrato y Index cuentan lo mismo');
    } else {
      for (const n of huerfanosDelSustrato) {
        // Si tiene FORMA de coordenada, se puede decir de quién SERÍA; si no, es
        // un warehouse ajeno a este paradigma y hay que mirarlo a mano.
        const leido = leerCodificacion('warehouseName', n);
        console.log(
          `     ⛔ ${n.padEnd(50)} ${leido ? `(sería de ${leido.workspaceId.slice(0, 8)}, env '${leido.env}')` : '(no tiene forma de coordenada)'}`,
        );
      }
      console.log(`\n     ⚠️ ${huerfanosDelSustrato.length} warehouses sin dueño en Index. NO se tocan desde aquí:`);
      console.log('        pueden tener bytes, y este censo no los mira.');
    }
  }

  // ── ④ · el namespace, una copia por dataset ──────────────────────────────
  console.log('\n' + '─'.repeat(78));
  console.log('  ④ el namespace opaco — una copia POR DATASET\n');

  let nsCoinciden = 0;
  const formas = new Map<string, number>();
  for (const [ws, lista] of datasetsPorWs) {
    for (const ns of lista) {
      formas.set(ns || '(sin estampar)', (formas.get(ns || '(sin estampar)') ?? 0) + 1);
      const leido = ns ? leerCodificacion('opaqueNamespace', ns) : null;
      if (leido && leido.workspaceId === ws) nsCoinciden++;
    }
  }
  const nsTotal = (ds ?? []).length;
  for (const [forma, n] of [...formas].sort((a, b) => b[1] - a[1])) {
    const leido = leerCodificacion('opaqueNamespace', forma);
    console.log(`     ${leido ? '✅' : '⛔'} ${forma.padEnd(46)} ${String(n).padStart(4)}`);
  }
  console.log(`\n     ${ok(nsCoinciden === nsTotal)} ${nsCoinciden}/${nsTotal} datasets llevan el namespace de su inquilino`);
  console.log(
    `     ⚠️ Los ${nsTotal - nsCoinciden} restantes son TODOS mudanza: el namespace está pineado\n` +
      `        por dataset porque forma parte de la ubicación física — cambiarlo mueve datos.`,
  );

  // ── VEREDICTO ────────────────────────────────────────────────────────────
  console.log('\n' + '═'.repeat(78));
  console.log('  VEREDICTO\n');
  console.log(`   ①② filas que ninguna hipótesis explica ... ${sinExplicar} de ${filas.length}`);
  console.log(`      · reparables sin tocar bytes .......... ${libres}`);
  console.log(`      · ⛔ MUDANZAS (hay datos debajo) ....... ${mudanzas}`);
  console.log(`   ④  datasets con el namespace de otro ..... ${nsTotal - nsCoinciden} de ${nsTotal}  (todos mudanza)`);
  console.log(`   ⑤  sustrato consultado .................. ${sustrato ? 'sí' : '⚠️ NO — el veredicto NO lo cubre'}`);
  console.log(`   ⑤b warehouses sin dueño en Index ........ ${sustrato ? huerfanosDelSustrato.length : '?'}`);
  console.log(`   ③  el prefijo de la cara ................ no tiene copia almacenada ⇒ es D·6, no este censo`);
  console.log('\n' + '═'.repeat(78) + '\n');

  // Rojo si hay algo que reparar. Un censo que sale verde con divergencias sería
  // el mismo silencio que este trabajo existe para quitar.
  process.exit(sinExplicar === 0 && nsCoinciden === nsTotal ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
