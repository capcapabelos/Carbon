#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ C·6·0 · ¿CUÁNTO TUBO QUEDA DE VERDAD?
//
//   npx dotenv -e .env.local -- npx tsx scripts/ingesta/c6-0-medir-el-tubo.ts
//
// ── POR QUÉ ESTE CENSO Y NO EL DE C·0 ───────────────────────────────────────
//
// C·0 censó **capacidades** —qué sabe hacer el tubo— y repartió cada una entre CUBRE,
// POSPONE y ABANDONA. Era lo correcto entonces: se estaba diseñando el reemplazo.
//
// ⚠️ Pero un censo de capacidades **no dice cuánto código hay que borrar ni si alguien
// lo está usando**. Y ya se pagó una vez: C·0 dio por CUBIERTAS en C·5 la idempotencia
// y los lotes, y **ninguna de las dos estaba** cuando C·5 se cerró. Aparecieron al
// releer el censo contra lo entregado, no al escribirlo.
//
// ⇒ Este mide tres cosas que el otro no podía:
//
//   ① la SUPERFICIE — cuántos ficheros y líneas, y de qué subsistema;
//   ② el USO REAL — cuántos syncs hay configurados, cuándo corrió el último con éxito,
//      y si el camino sigue en pie o lleva meses roto;
//   ③ la COBERTURA HOY — cada capacidad de C·0 contra lo que C·5 entrega **de verdad**,
//      no contra lo que se planeó que entregara.
//
// ⛔ NO borra nada. Suprimir es C·6·1, y sin este censo sería a ciegas.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const linea = (s = '') => console.log(s);
const titulo = (s: string) => { linea(); linea('═'.repeat(78)); linea(s); linea('═'.repeat(78)); };

/** Los subsistemas del tubo, por lo que HACEN — no por dónde viven. */
const SUBSISTEMAS: Array<{ nombre: string; patron: string; que: string }> = [
  { nombre: 'CDC (log de replicación)', patron: 'lib/workers/cdc',
    que: 'Oracle LogMiner + redo parser, snapshots MySQL/Oracle, pollers' },
  { nombre: 'Polling workers (por origen)', patron: 'lib/workers/polling',
    que: 'un worker por tipo de origen: postgres, mysql, oracle, sqlserver, s3, azure, dynamo, hubspot, excel' },
  // ⚠️ `lib/triggers/polling-*` estaba aquí y NO es el tubo: es la cola
  // `trigger-polling` de los workflows del canvas, sin una sola referencia a
  // `datasets` ni al writer. Lo cazó el trinquete al dar un falso positivo, y
  // había inflado este censo en 27 ficheros y 2.348 líneas de otra cosa.
  { nombre: 'Colas de ingesta', patron: 'lib/queues/polling-definitions',
    que: 'las colas por origen que el scheduler llenaba' },
  { nombre: 'Sync workers (otros planos)', patron: 'lib/workers/(iceberg|edc)|lib/workers/cdc-sync-worker',
    que: 'sincronización a Iceberg y al conector EDC' },
  { nombre: 'Cara HTTP del CDC', patron: 'app/api/cdc-syncs',
    que: 'las rutas que la UI llama para configurar y disparar' },
  { nombre: 'Perfiles y disparadores', patron: 'lib/cdc/',
    que: 'perfiles por origen y el trigger' },
];

/**
 * Los ficheros que git conoce. ⚠️ **Por git, no por `find`**: así no entran los
 * worktrees de `.claude/` ni nada ignorado. Medido la primera vez sin esto — los
 * worktrees triplicaban la cuenta y el tubo parecía tres veces más grande.
 */
const RASTREADOS: string[] = execSync('git ls-files', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split(/\r?\n/)
  .map((f) => f.trim())
  .filter((f) => f && /\.(ts|tsx|py)$/.test(f) && !/\.test\.|__tests__/.test(f));

/** ⚠️ El filtrado y el conteo se hacen EN NODE, no con un pipe a `grep`/`wc`: en
 *  Windows el `shell` de `execSync` no es bash y el pipe devolvía **0 ficheros** sin
 *  un solo error — que es exactamente cómo un censo miente. */
function medir(patron: string): { ficheros: number; lineas: number; lista: string[] } {
  const re = new RegExp(patron);
  const lista = RASTREADOS.filter((f) => re.test(f));
  let lineas = 0;
  for (const f of lista) {
    try { lineas += readFileSync(f, 'utf8').split(/\r?\n/).length; } catch { /* borrado entre medias */ }
  }
  return { ficheros: lista.length, lineas, lista };
}

async function main(): Promise<void> {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  // ── ① LA SUPERFICIE ────────────────────────────────────────────────────────
  titulo('① LA SUPERFICIE — cuánto código es el tubo');
  linea('subsistema'.padEnd(34) + 'fich.'.padEnd(7) + 'líneas');
  let totF = 0, totL = 0;
  for (const s of SUBSISTEMAS) {
    const m = medir(s.patron);
    totF += m.ficheros; totL += m.lineas;
    linea(`${s.nombre.padEnd(34)}${String(m.ficheros).padEnd(7)}${m.lineas}`);
    linea(`   ${s.que}`);
  }
  linea();
  linea(`   TOTAL: ${totF} ficheros · ${totL} líneas`);

  // ── ② EL USO REAL ──────────────────────────────────────────────────────────
  titulo('② EL USO REAL — ¿lo usa alguien, y funciona?');

  const existe = async (t: string): Promise<boolean> => {
    const { rows } = await c.query('select to_regclass($1) as r', [t]);
    return rows[0]?.r !== null;
  };

  for (const tabla of ['cdc_syncs', 'cdc_sync_runs', 'schedules', 'schedule_runs']) {
    if (!(await existe(tabla))) { linea(`   ⚠️ ${tabla}: no existe`); continue; }
    const { rows } = await c.query(`select count(*)::int n from ${tabla}`);
    linea(`   ${tabla.padEnd(18)} ${rows[0]!.n} fila(s)`);
  }

  // ⭐ La pregunta que decide: ¿cuándo corrió por última vez, y con qué resultado?
  // «Hay 7 syncs configurados» no dice nada; «el último éxito fue hace 3 meses» sí.
  if (await existe('cdc_sync_runs')) {
    const { rows } = await c.query(`
      select status, count(*)::int n, max(created_at) ultimo
        from cdc_sync_runs group by status order by n desc`);
    linea();
    linea('   corridas por estado:');
    for (const r of rows) {
      linea(`     ${String(r.status).padEnd(14)} ${String(r.n).padEnd(6)} última: ${r.ultimo ?? '—'}`);
    }
    const { rows: dias } = await c.query(`
      select extract(day from now() - max(created_at))::int d from cdc_sync_runs`);
    const d = dias[0]?.d;
    linea();
    linea(d === null || d === undefined
      ? '   ⚠️ NUNCA ha corrido: no hay una sola corrida registrada.'
      : `   ⭐ Última corrida —de cualquier signo— hace ${d} día(s).`);
  }

  // ⭐⭐ Y lo que de verdad importa: ¿escribió ALGO alguna vez por este camino?
  // Un sync `active` sin filas escritas es un tubo declarado, no un tubo vivo — es la
  // misma clase de estado que decía «✅ 100 filas» con cero escritas.
  if (await existe('datasets')) {
    const { rows } = await c.query(`
      select service, count(*)::int n, sum(coalesce(row_count,0))::bigint filas
        from datasets where service is not null
        group by service order by n desc limit 12`);
    linea();
    linea('   datasets por SERVICIO que los creó (quién escribe de verdad):');
    for (const r of rows) {
      linea(`     ${String(r.service).padEnd(30)} ${String(r.n).padEnd(5)} datasets · ${r.filas} filas`);
    }
  }

  // ⭐⭐⭐ EL NÚMERO QUE DECIDE: ¿CUÁNDO escribió por última vez?
  //
  // «127.678 filas» suena a tubo vivo. Si la última es de hace meses, es un tubo
  // MUERTO con un histórico grande — y son cosas opuestas para decidir si se suprime.
  // Un total acumulado no distingue las dos, y por eso no basta.
  if (await existe('datasets')) {
    const { rows } = await c.query(`
      select service,
             max(created_at) ultima_alta,
             extract(day from now() - max(created_at))::int dias
        from datasets
       where service in ('postgresql','postgres','mysql','oracle','sqlserver',
                         's3','azure','dynamodb','hubspot','excel')
       group by service order by max(created_at) desc nulls last`);
    linea();
    linea('   ⭐ LO QUE ESCRIBIÓ EL TUBO, y CUÁNDO:');
    if (!rows.length) linea('     (ninguno de los orígenes del tubo ha creado datasets)');
    for (const r of rows) {
      linea(`     ${String(r.service).padEnd(14)} última alta: ${String(r.ultima_alta).slice(0, 10)}  ` +
            `(hace ${r.dias} días)`);
    }
  }

  // ⭐⭐⭐ ¿ESTÁ DORMIDO O ESTÁ FALLANDO? — no es lo mismo, y la fecha sola no lo dice.
  //
  // Un tubo dormido no molesta. Uno que **se sigue invocando y falla en silencio** deja
  // rastro: filas de `datasets` con 0 filas y SIN namespace, es decir registradas y
  // nunca materializadas. Son fantasmas, y cada una ocupa un nombre.
  if (await existe('datasets')) {
    const { rows } = await c.query(`
      select count(*) filter (where coalesce(row_count,0) = 0
                                and iceberg_namespace is null)::int fantasmas,
             count(*) filter (where coalesce(row_count,0) > 0)::int conDatos,
             max(created_at) filter (where coalesce(row_count,0) > 0) ultimaConDatos,
             max(created_at) filter (where coalesce(row_count,0) = 0
                                       and iceberg_namespace is null) ultimoFantasma
        from datasets
       where service in ('postgresql','postgres','mysql','oracle','sqlserver',
                         's3','azure','dynamodb','hubspot','excel')`);
    const r = rows[0]!;
    linea();
    linea('   ⭐⭐⭐ ¿DORMIDO O FALLANDO?');
    linea(`     con datos de verdad : ${r.condatos}  · la última: ${String(r.ultimaconDatos ?? r.ultimacondatos ?? '—').slice(0, 16)}`);
    linea(`     FANTASMAS (0 filas, sin namespace): ${r.fantasmas}  · el último: ${String(r.ultimofantasma ?? '—').slice(0, 16)}`);
    linea();
    linea('     ⚠️ Si el último fantasma es MÁS RECIENTE que la última escritura real, el');
    linea('        tubo no está dormido: **se sigue llamando y falla sin decirlo**. Cada');
    linea('        intento ocupa un nombre y deja una fila que nadie va a reconciliar.');
  }

  // ── ③ LO QUE EL TUBO NECESITA Y YA NO EXISTE ───────────────────────────────
  titulo('③ ¿SIGUE EN PIE EL CAMINO QUE EL TUBO USA?');
  const writer = process.env.WAREHOUSE_WRITER_URL ?? '';
  linea(`   WAREHOUSE_WRITER_URL: ${writer || '(sin configurar)'}`);
  if (writer) {
    try {
      const r = await fetch(`${writer.replace(/\/$/, '')}/health`, { signal: AbortSignal.timeout(15_000) });
      linea(`   → /health responde ${r.status}`);
      linea('   ⚠️ Que el proceso VIVA no significa que el camino de escritura funcione:');
      linea('      pide a Lakekeeper un warehouse por inquilino que dejó de existir.');
      linea('      Sólo un e2e que ESCRIBA prueba el camino de escritura.');
    } catch (e) {
      linea(`   → no responde: ${(e as Error).message.slice(0, 80)}`);
    }
  }

  await c.end();

  // ── ④ LA COBERTURA, RELEÍDA CONTRA LO ENTREGADO ───────────────────────────
  //
  // ⚠️ Esta tabla es a mano **a propósito**, y es la única parte de este censo que lo
  // es: no se puede derivar del código si una capacidad «está cubierta» — eso es un
  // juicio. Lo que sí se puede, y es lo que hace que valga, es OBLIGAR a que cada fila
  // diga contra qué gate se comprobó. Una fila sin gate es una promesa.
  titulo('④ LAS 14 CAPACIDADES DE C·0, CONTRA LO QUE C·5 ENTREGA DE VERDAD');
  const COBERTURA: Array<[string, string, string]> = [
    ['Lectura completa (full_scan)', '🏁 CUBIERTA', 'c5-gate-copia · 250 filas + suma en el destino'],
    ['Streaming por lotes (techo RAM)', '🏁 CUBIERTA', 'c5-gate-copia · `fetchsize` — pgjdbc si no, materializa TODO'],
    ['Idempotencia / modo REPLACE', '🏁 CUBIERTA', 'c5-gate-copia · dos pasadas, sigue en 250'],
    ['Esquema y tipos del origen', '🏁 CUBIERTA', 'c5-gate-copia · `DESCRIBE` sobre la vista JDBC'],
    ['Fan-out por rangos', '🏁 CUBIERTA', 'c5-gate-copia · 4 lectores (era POSPONE en C·0)'],
    ['Estrategia automática (ts›seq›full)', '⏭️ POSPONE', 'incremental — sin CDC no decide nada'],
    ['Cursor `timestamp` / `sequence`', '⏭️ POSPONE', 'incremental — §7 deja el `WHERE` puesto'],
    ['Modo UPSERT', '⏭️ POSPONE', 'incremental — la carga YA es `MERGE`, sólo cambia el `ON`'],
    ['Checkpoint / reanudación', '⏭️ POSPONE', 'incremental — hoy es todo-o-nada con compensación'],
    ['Programación (planificador)', '⏭️ POSPONE', 'el disparador, no el motor: ejecuta la misma sentencia'],
    ['Descubrimiento de FKs', '⏭️ POSPONE', 'alimenta UI y grafo; no participa en copiar filas'],
    ['Estrategia `hash`', '⛔ ABANDONA', 'vocabulario muerto: en el tipo, sin implementación'],
    ['Estrategia `cdc` (log)', '⛔ ABANDONA', 'idem — el CDC se diseña desde cero'],
    ['Escritura por `warehouse-writer`', '⛔ ABANDONA', 'ES la causa de que la ingesta esté rota'],
  ];
  linea('capacidad'.padEnd(36) + 'estado'.padEnd(14) + 'contra qué se comprobó');
  for (const [cap, est, ev] of COBERTURA) linea(`${cap.padEnd(36)}${est.padEnd(14)}${ev}`);
  const cub = COBERTURA.filter((x) => x[1].includes('CUBIERTA')).length;
  const pos = COBERTURA.filter((x) => x[1].includes('POSPONE')).length;
  const aba = COBERTURA.filter((x) => x[1].includes('ABANDONA')).length;
  linea();
  linea(`   ${cub} cubiertas · ${pos} pospuestas · ${aba} abandonadas`);
  linea();
  linea('   ⭐⭐ De las 6 pospuestas, CINCO son la misma cosa: cursor, estrategia, upsert,');
  linea('     checkpoint y programación son las piezas de UN incremental, no cinco huecos');
  linea('     sueltos. La sexta (descubrimiento de FKs) alimenta la UI y el grafo, y no');
  linea('     participa en copiar filas.');
  linea('     ⇒ suprimir el tubo deja UN agujero con nombre, no seis sin nombre.');

  titulo('⏭️ LO QUE ESTE CENSO NO CONTESTA');
  linea('   · Si una capacidad sigue haciendo falta. Eso lo dice C·0, y hay que RELEERLO');
  linea('     contra lo entregado — no contra lo planeado. Ya falló una vez.');
  linea('   · Qué se rompe al borrar. Eso lo dice el trinquete de C·6·1, que debe fallar');
  linea('     si alguien vuelve a llamar al writer desde el camino de ingesta.');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
