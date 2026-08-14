// scripts/warehouse/t10-resolucion-coordenada.ts
//
// ⭐⭐⭐ T·1·0 · ¿RESUELVE LA CARA EL NOMBRE DE UNA TABLA QUE ELLA MISMA CREÓ?
//
// La pregunta sale del canary T·1 (ingesta-como-query-approach.md §4·ter), que murió
// con un 404 `unknown-table` sobre el nombre LÓGICO —`main.default.t1_canary_ctas`—
// mientras la tabla se había materializado en `prod.w_7b50….ds_f9d32d1c…`. El
// diagnóstico de entonces fue «la cara no sirve el CTAS atómico». Esta sonda pregunta
// si la causa es más simple y más grave:
//
//   materializeTable   estampa  iceberg_namespace = el namespace FÍSICO (opaco)
//   physicalFromLogical busca   .eq('iceberg_namespace', el que pide el MOTOR)
//
// Si son distintos, la tabla es INVISIBLE para la resolución desde el instante en que
// nace — y no sólo para el CTAS atómico: para cualquier loadTable/updateTable/INSERT
// posterior sobre su nombre lógico.
//
// ⚠️ Lo que mide es la ASIMETRÍA, no un fallo HTTP: compara, dataset a dataset, la
// coordenada LÓGICA (catalogs.name + schemas.name, que es por donde el motor pregunta)
// contra el `iceberg_namespace` pineado (donde viven los bytes). Sólo lectura.
//
// Correr:  npx dotenv -e .env.local -- npx tsx scripts/warehouse/t10-resolucion-coordenada.ts

import supabaseAdmin from '@/lib/db/client';
import { physicalFromLogical } from '@/lib/governance/catalog-names';

interface Fila {
  id: string;
  name: string;
  workspace_id: string;
  schema_id: string | null;
  iceberg_namespace: string | null;
  service: string | null;
}

async function main(): Promise<void> {
  const { data: ds, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, workspace_id, schema_id, iceberg_namespace, service');
  if (error) throw new Error(`datasets: ${error.message}`);
  const filas = (ds ?? []) as Fila[];

  // La coordenada lógica: catalogs.name + schemas.name — por donde pregunta el motor.
  const { data: schs } = await supabaseAdmin.from('schemas').select('id, name, catalog_id');
  const { data: cats } = await supabaseAdmin.from('catalogs').select('id, name');
  const catName = new Map((cats ?? []).map((c: any) => [c.id as string, c.name as string]));
  const logicaDe = new Map(
    (schs ?? []).map((s: any) => [s.id as string, `${catName.get(s.catalog_id) ?? '?'}.${s.name}`]),
  );

  let sinSchema = 0;
  let sinNs = 0;
  const alineados: Fila[] = [];
  const divergentes: { f: Fila; logica: string }[] = [];

  for (const f of filas) {
    if (!f.schema_id) { sinSchema++; continue; }
    if (!f.iceberg_namespace) { sinNs++; continue; }
    const logica = logicaDe.get(f.schema_id);
    if (!logica) { sinSchema++; continue; }
    if (logica === f.iceberg_namespace) alineados.push(f);
    else divergentes.push({ f, logica });
  }

  console.log('══ CENSO ═══════════════════════════════════════════════════');
  console.log(`datasets ................................ ${filas.length}`);
  console.log(`  coordenada lógica == iceberg_namespace  ${alineados.length}   ← el ESPEJO`);
  console.log(`  ⛔ DIVERGEN (nombre ≠ ubicación) ....... ${divergentes.length}`);
  console.log(`  sin schema_id / sin coordenada ......... ${sinSchema}`);
  console.log(`  sin iceberg_namespace estampado ........ ${sinNs}`);

  if (!divergentes.length) {
    console.log('\n✅ Ninguno diverge todavía: el régimen opaco no ha acuñado nada en esta BD.');
    console.log('   ⚠️ Eso NO absuelve al resolutor — significa que hoy funciona PORQUE');
    console.log('   el espejo sigue en pie. Ver el control negativo de abajo.');
  }

  // ── ① Los divergentes: ¿los encuentra el resolutor por su nombre lógico? ──
  if (divergentes.length) {
    console.log('\n══ ① ¿RESUELVE POR LA COORDENADA QUE PREGUNTA EL MOTOR? ═══');
    let perdidos = 0;
    for (const { f, logica } of divergentes.slice(0, 20)) {
      const r = await physicalFromLogical(f.workspace_id, logica, f.name);
      if (!r) perdidos++;
      console.log(
        `  ${r ? '✅' : '⛔'} ${logica}.${f.name}  ` +
          `[fisico=${f.iceberg_namespace}] ${r ? `→ ${r}` : '→ NO RESUELVE'}` +
          (f.service ? `  (${f.service})` : ''),
      );
    }
    console.log(`\n  ⇒ ${perdidos}/${Math.min(divergentes.length, 20)} INVISIBLES para el motor que los pide por su nombre.`);
  }

  // ── ② Control negativo: el resolutor SÍ encuentra los alineados ──
  console.log('\n══ ② CONTROL NEGATIVO (los alineados deben resolver) ═══════');
  let ok = 0;
  const muestra = alineados.slice(0, 5);
  for (const f of muestra) {
    const r = await physicalFromLogical(f.workspace_id, f.iceberg_namespace!, f.name);
    if (r) ok++;
    console.log(`  ${r ? '✅' : '⛔'} ${f.iceberg_namespace}.${f.name} → ${r ?? 'NO RESUELVE'}`);
  }
  console.log(`  ⇒ ${ok}/${muestra.length} — si esto no da pleno, el instrumento está roto, no el sistema.`);

  // ── ③ La pregunta que decide: ¿la clave de nacimiento y la de resolución son la misma? ──
  console.log('\n══ ③ EL VEREDICTO ══════════════════════════════════════════');
  console.log('  materializeTable   comprueba colisión por  (workspace, schema_id, name)  ← LÓGICA');
  console.log('  physicalFromLogical resuelve por           (workspace, schema_id, name)  ← LÓGICA');
  console.log('  …y cae a (workspace, iceberg_namespace, name) sólo si el namespace pedido');
  console.log('    NO es una coordenada de Index (el motor pidió la ubicación física).');
  console.log('');
  console.log('  🏁 T·1·0 (2026-08-13): el que CREA y el que RESUELVE usan la MISMA clave.');
  console.log('     Antes eran distintas y coincidían sólo mientras el espejo lógica==física');
  console.log('     siguiera en pie — que es justo lo que el paradigma de nombres retiró.');
  console.log('');
  console.log('  ⇒ Re-ejecutable como control: mientras ① dé 0 invisibles y ② dé pleno,');
  console.log('    nacimiento y resolución no se han vuelto a separar. ⚠️ NO es un');
  console.log('    `check:` de CI —necesita credenciales de la BD—, así que hay que');
  console.log('    correrla a mano; llamarla trinquete sería prometer una guardia que');
  console.log('    nadie monta.');
}

main().then(
  () => process.exit(0),
  (e) => { console.error(e); process.exit(1); },
);
