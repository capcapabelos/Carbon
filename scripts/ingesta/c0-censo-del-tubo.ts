#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ C·0 · EL CENSO DEL TUBO — qué sabe hacer hoy la ingesta, antes de suprimirla.
//
//   npx dotenv -e .env.local -- npx tsx scripts/ingesta/c0-censo-del-tubo.ts
//   npx dotenv -e .env.local -- npx tsx scripts/ingesta/c0-censo-del-tubo.ts --trinquete
//
// ── POR QUÉ ESTO VA PRIMERO ─────────────────────────────────────────
// El worker de polling sabe cosas que no están escritas en ningún otro sitio:
// estrategias por tabla, watermark y reanudación, fan-out por rangos de PK, mapeo de
// tipos, descubrimiento de FKs. **Es su propia documentación**, y está rota desde
// ~2026-08-11 (el writer pide a Lakekeeper un warehouse por inquilino que ya no existe).
//
// Suprimirla sin censar es perder capacidades y enterarse en producción.
//
// ── ⭐ CÓMO SE EVITA QUE ESTO SEA UNA LISTA A MANO ──────────────────
// Dos mitades, y la separación es el punto:
//
//   · el INVENTARIO se declara aquí (`CAPACIDADES`), versionado y revisable — igual que
//     `VERBOS_DENTRO`/`VERBOS_FUERA` en `carbon-sql-contract.ts`. Un veredicto es una
//     DECISIÓN y no se puede medir;
//   · el USO se MIDE contra la base. Una capacidad que nadie ejerce no vale lo mismo que
//     una que sostiene 54 tablas, y esa diferencia decide si se pospone o se abandona.
//
// ⛔ El tipo `Veredicto` **no admite «pendiente de mirar»**. Es el gate de C·0: cada
// capacidad sale con destino, o el censo no compila.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const DESTINO = 'docs/architecture/ingesta-c0-censo-del-tubo.md';
const TRINQUETE = process.argv.includes('--trinquete');

/** ⭐ Tres destinos, y ninguno es «ya veremos». */
type Veredicto = 'CUBRE' | 'POSPONE' | 'ABANDONA';

interface Capacidad {
  que: string;
  donde: string;
  veredicto: Veredicto;
  /** Por qué ESE destino. Un veredicto sin motivo es una lista a mano con formato. */
  motivo: string;
  /** La fase del approach que se hace cargo. `—` sólo si ABANDONA. */
  fase: string;
}

const CAPACIDADES: Capacidad[] = [
  {
    que: 'Lectura completa de una tabla (`full_scan`)',
    donde: 'base-polling-worker.ts:577',
    veredicto: 'CUBRE',
    fase: 'C·5',
    motivo: 'Es exactamente la copia snapshot que C·5 entrega: leer el origen entero y materializar el destino.',
  },
  {
    que: 'Streaming por lotes con techo de RAM',
    donde: 'writeDatasetStreaming · fetchers v7',
    veredicto: 'CUBRE',
    fase: 'C·5',
    motivo: 'El `INSERT` por lotes de C·5 es el mismo patrón: la RAM la acota el lote, no la tabla. Sin esto una tabla grande no cabe.',
  },
  {
    que: 'Modo REPLACE (upsert + limpiar lo que sobra)',
    donde: 'base-polling-worker.ts:1419',
    veredicto: 'CUBRE',
    fase: 'C·5',
    motivo: 'Una copia repetida tiene que ser idempotente. Sin REPLACE, ejecutar dos veces duplica.',
  },
  {
    que: 'Esquema y tipos derivados del origen',
    donde: 'DatasetWriter · `datasets.schema`',
    veredicto: 'CUBRE',
    fase: 'C·5',
    motivo: 'El destino nace con el esquema del origen; sin esto no hay `createTable` posible.',
  },
  {
    que: 'Elección AUTOMÁTICA de estrategia (timestamp › sequence › full_scan)',
    donde: 'base-polling-worker.ts:458-577',
    veredicto: 'POSPONE',
    fase: 'incremental',
    motivo: 'Sólo tiene sentido cuando hay incremental: elegir cursor para una copia completa no decide nada. §7 del approach deja el sitio (la lectura admite condición).',
  },
  {
    que: 'Estrategias incrementales `timestamp` y `sequence` (cursor)',
    donde: 'base-polling-worker.ts:565-574',
    veredicto: 'POSPONE',
    fase: 'incremental',
    motivo: 'Es el corazón del CDC. Ni Snowflake ni Databricks lo modelan como sentencia — va en su propio approach, no colgado de la copia.',
  },
  {
    que: 'Modo UPSERT (añade y actualiza, no borra)',
    donde: 'base-polling-worker.ts:19-20',
    veredicto: 'POSPONE',
    fase: 'incremental',
    motivo: 'Su par natural es `MERGE`. §7 del approach exige que la escritura PUEDA ser MERGE aunque C·5 siempre haga append.',
  },
  {
    que: 'Checkpoint y reanudación a mitad de sync',
    donde: 'base-polling-worker.ts:667-701',
    veredicto: 'POSPONE',
    fase: 'incremental',
    motivo: 'C·5 es todo-o-nada con compensación, que es más simple y más seguro para empezar. §7 pide dejar rastro reanudable aunque nadie lo lea todavía.',
  },
  {
    que: 'Fan-out por rangos de PK (N particiones en paralelo)',
    donde: 'base-polling-worker.ts:1401 · SYNC_FANOUT_MIN_ROWS',
    veredicto: 'POSPONE',
    fase: 'incremental',
    motivo: '⚠️ Es una optimización de VOLUMEN, no una capacidad funcional — pero es la que hace viable una tabla de 500M filas. Posponer no es olvidar: si el volumen aparece antes que el CDC, sube de prioridad.',
  },
  {
    que: 'Programación (un job por sync cuando la credencial toca)',
    donde: 'scheduler · `getSyncFilesByCredential`',
    veredicto: 'POSPONE',
    fase: 'los dos modos',
    motivo: 'Es el segundo disparador del pilar ③. La sentencia va primero; el planificador ejecuta lo mismo y por eso puede esperar.',
  },
  {
    que: 'Descubrimiento de claves ajenas del origen',
    donde: 'ForeignKey · `datasets.foreign_keys`',
    veredicto: 'POSPONE',
    fase: 'incremental',
    motivo: 'No participa en copiar filas: alimenta la UI y el grafo. Se pospone porque su pérdida es visible y reversible, no silenciosa.',
  },
  {
    que: 'Estrategia `hash`',
    donde: 'base-polling-worker.ts:166 (tipo)',
    veredicto: 'ABANDONA',
    fase: '—',
    motivo: '⭐ Declarada en el tipo y **sin implementación que la elija**: `decidirEstrategia` sólo devuelve timestamp/sequence/full_scan. Es vocabulario muerto, y arrastrarlo sería copiar una capacidad que nunca existió.',
  },
  {
    que: 'Estrategia `cdc` (log de replicación)',
    donde: 'base-polling-worker.ts:166 (tipo)',
    veredicto: 'ABANDONA',
    fase: '—',
    motivo: '⚠️ Mismo caso: está en el tipo y nadie la produce. El CDC de verdad se diseñará desde cero contra el estándar (Openflow/Lakeflow hacen snapshot + CDC), no heredando un enum vacío.',
  },
  {
    que: 'Escritura por `warehouse-writer` (Railway) con warehouse por inquilino',
    donde: 'iceberg-native-write.ts · WAREHOUSE_WRITER_URL',
    veredicto: 'ABANDONA',
    fase: '—',
    motivo: '⛔ Es LA CAUSA de que la ingesta esté rota: pide a **Lakekeeper** un warehouse por inquilino que dejó de existir con el modelo *pool* (migración `20261274`). Es justo el tubo que C·6 suprime.',
  },
];

// ── La mitad que se MIDE ─────────────────────────────────────────────

interface Uso {
  syncsActivos: number;
  porWorkspace: Array<{ slug: string; n: number }>;
  datasetsPorServicio: Array<{ service: string; n: number; ultimo: string }>;
  estrategiasDeclaradas: Array<{ estrategia: string; n: number }>;
  datasetsEnError: number;
}

async function medir(c: Client): Promise<Uso> {
  const q = async <T>(sql: string): Promise<T[]> => (await c.query(sql)).rows as T[];

  const syncs = await q<{ n: string }>(
    `select count(*) n from file_items where kind='sync' and trash_status='active'`);
  const porWs = await q<{ slug: string; n: string }>(
    `select coalesce(w.slug,'(sin workspace)') slug, count(*) n
       from file_items fi left join workspaces w on w.id = fi.workspace_id
      where fi.kind='sync' and fi.trash_status='active' group by 1 order by 2 desc`);
  const porServicio = await q<{ service: string; n: string; ultimo: string }>(
    `select service, count(*) n, max(created_at)::date::text ultimo
       from datasets where service is not null group by 1 order by 2 desc limit 12`);
  // La estrategia vive en el metadata del sync; puede no estar declarada (se decide sola).
  const estrategias = await q<{ estrategia: string; n: string }>(
    `select coalesce(fi.metadata->'syncConfig'->>'strategy','(automática)') estrategia, count(*) n
       from file_items fi where fi.kind='sync' and fi.trash_status='active' group by 1 order by 2 desc`);
  const enError = await q<{ n: string }>(
    `select count(*) n from datasets where status='error'`);

  return {
    syncsActivos: Number(syncs[0]!.n),
    porWorkspace: porWs.map((r) => ({ slug: r.slug, n: Number(r.n) })),
    datasetsPorServicio: porServicio.map((r) => ({ service: r.service, n: Number(r.n), ultimo: r.ultimo })),
    estrategiasDeclaradas: estrategias.map((r) => ({ estrategia: r.estrategia, n: Number(r.n) })),
    datasetsEnError: Number(enError[0]!.n),
  };
}

// ── El documento ─────────────────────────────────────────────────────

function generar(u: Uso): string {
  const L: string[] = [];
  const w = (s = '') => L.push(s);
  const cuenta = (v: Veredicto) => CAPACIDADES.filter((c) => c.veredicto === v).length;

  w('# C·0 · EL CENSO DEL TUBO — qué sabe hacer la ingesta antes de suprimirla');
  w();
  w('> ## ⚙️ ESTE DOCUMENTO SE GENERA');
  w('> Salida de `scripts/ingesta/c0-censo-del-tubo.ts`. No lo edites: los cambios se');
  w('> pierden. El **inventario y los veredictos** se declaran en ese script (versionados y');
  w('> revisables); el **uso** se mide contra la base en cada corrida.');
  w('>');
  w('> ⛔ El tipo `Veredicto` no admite «pendiente de mirar»: cada capacidad sale con');
  w('> destino, o el censo no compila. Ése es el gate de C·0.');
  w();
  w(`**${CAPACIDADES.length} capacidades** · ${cuenta('CUBRE')} CUBRE · ${cuenta('POSPONE')} POSPONE · ${cuenta('ABANDONA')} ABANDONA`);
  w();
  w('---');
  w();
  w('## 1 · El inventario, con destino');
  w();
  for (const v of ['CUBRE', 'POSPONE', 'ABANDONA'] as Veredicto[]) {
    const grupo = CAPACIDADES.filter((c) => c.veredicto === v);
    const icono = v === 'CUBRE' ? '✅' : v === 'POSPONE' ? '⏭️' : '⛔';
    w(`### ${icono} ${v} (${grupo.length})`);
    w();
    w('| capacidad | dónde vive | fase | por qué');
    w('|---|---|---|---|');
    for (const c of grupo) w(`| **${c.que}** | \`${c.donde}\` | ${c.fase} | ${c.motivo} |`);
    w();
  }
  w('---');
  w();
  w('## 2 · El uso REAL, medido');
  w();
  w(`**${u.syncsActivos} syncs activos** · **${u.datasetsEnError} datasets en \`error\`**`);
  w();
  w('### Syncs por workspace');
  w();
  w('| workspace | syncs |');
  w('|---|---|');
  for (const r of u.porWorkspace) w(`| ${r.slug} | ${r.n} |`);
  w();
  w('### Estrategia declarada en la configuración');
  w();
  w('| estrategia | syncs |');
  w('|---|---|');
  for (const r of u.estrategiasDeclaradas) w(`| \`${r.estrategia}\` | ${r.n} |`);
  w();
  w('⭐ Una estrategia que nadie declara la decide el worker solo. Eso significa que el');
  w('camino nuevo **no hereda una configuración**: hereda una DECISIÓN, y esa decisión hay');
  w('que volver a tomarla explícitamente cuando llegue el incremental.');
  w();
  w('### De dónde vienen los datasets que existen');
  w();
  w('| servicio | datasets | último |');
  w('|---|---|---|');
  for (const r of u.datasetsPorServicio) w(`| \`${r.service}\` | ${r.n} | ${r.ultimo} |`);
  w();
  w('---');
  w();
  w('## 3 · Lo que este censo obliga');
  w();
  w('1. **Nada de lo marcado `CUBRE` puede quedarse fuera de C·5** — si al cerrarlo alguna');
  w('   no está, C·5 no está listo, por muy verde que salga la copia.');
  w('2. **Lo `POSPONE` no es opcional: es deuda con nombre.** El approach §7 obliga a dejar');
  w('   el sitio (condición en la lectura, `MERGE` posible, rastro reanudable) para que');
  w('   añadirlas no sea reescribir la copia.');
  w('3. **Lo `ABANDONA` se abandona a propósito y por escrito**, que es lo contrario de');
  w('   perderse. Dos de las tres eran vocabulario muerto: estaban en el tipo y nadie las');
  w('   producía.');
  w();
  return L.join('\n') + '\n';
}

async function main(): Promise<void> {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }

  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const uso = await medir(c);
  await c.end();

  const doc = generar(uso);
  mkdirSync(dirname(DESTINO), { recursive: true });

  if (TRINQUETE) {
    const { readFileSync } = await import('node:fs');
    let actual = '';
    try { actual = readFileSync(DESTINO, 'utf8'); } catch { /* no existe */ }
    // ⚠️ Sólo se compara el INVENTARIO, no el uso: el uso cambia con los datos y haría
    // fallar el trinquete por un motivo que no es el suyo.
    const soloInventario = (s: string) => s.split('## 2 · El uso REAL')[0] ?? '';
    if (soloInventario(actual) !== soloInventario(doc)) {
      console.log('⛔ el censo no casa con el generado. Corre el script sin `--trinquete`.');
      process.exit(1);
    }
    console.log('🔒 C·0 · el censo del tubo está al día.');
    return;
  }

  writeFileSync(DESTINO, doc, 'utf8');
  const n = (v: Veredicto) => CAPACIDADES.filter((x) => x.veredicto === v).length;
  console.log(`\n⭐⭐ C·0 · censo del tubo → ${DESTINO}`);
  console.log(`   ${CAPACIDADES.length} capacidades · ✅ ${n('CUBRE')} cubre · ⏭️ ${n('POSPONE')} pospone · ⛔ ${n('ABANDONA')} abandona`);
  console.log(`   ${uso.syncsActivos} syncs activos · ${uso.datasetsEnError} datasets en error\n`);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
