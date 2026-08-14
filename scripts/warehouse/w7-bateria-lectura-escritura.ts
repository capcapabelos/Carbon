#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ W·7 · BATERÍA sobre tres tablas reales — lectura y escritura
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/w7-bateria-lectura-escritura.ts
//
// Corre por `runQuery` —el camino del SQL Editor— una tanda de consultas sobre
// `fighter_jets` (main.default), `animals` (main.default) y `order_items` (karma.test).
//
// ── LO QUE INTERESA MEDIR ───────────────────────────────────────────────────
//   ①  la LECTURA con nombre pelado (resuelve contra el namespace de sesión)
//   ②  la LECTURA con namespace CUALIFICADO (`karma.test.x`) — la cara traduce la
//      coordenada contra Index (`physicalFromLogical`), así que el namespace es parte
//      de la CLAVE, no un adorno
//   ③  ⭐ una consulta que mezcla DOS namespaces en la misma sentencia
//   ④  el DML sobre tabla EXISTENTE (`UPDATE`/`DELETE`) — que **no pasa por
//      `createTable`** y por tanto NO toca el hook `importTable` que rompe el CTAS.
//      Es lo que decide si la escritura está rota entera o sólo en la CREACIÓN.
//
// ⚠️ El DML va sobre una fila que **no existe** (`nickname='canario_w6'`): mide el
// CAMINO sin cambiar un solo dato. Si el camino funciona, `rows_affected` será 0 y eso
// es un éxito, no un fallo.
// ⚠️ Un DML por la puerta **exige declarar `writeTarget`** (junction.ts:1664): el destino
// se DECLARA, no se parsea del SQL.
// ═══════════════════════════════════════════════════════════════════

import { runQuery, QueryRejectedError } from '../../lib/compute/junction';

const WORKSPACE = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const USER = process.env.E3_USER ?? '00000000-0000-0000-0000-000000000000';

interface Caso { titulo: string; sql: string; writeTarget?: string }

const CASOS: Caso[] = [
  // ── ① lectura, nombre pelado ────────────────────────────────────────────────
  { titulo: '① jets · pelado', sql: 'SELECT * FROM fighter_jets LIMIT 10' },
  { titulo: '① jets · GROUP BY', sql:
    'SELECT role, manufacturer, COUNT(*) AS n FROM fighter_jets GROUP BY role, manufacturer ORDER BY n DESC' },
  { titulo: '① animals · pelado', sql: 'SELECT * FROM animals LIMIT 10' },
  { titulo: '① animals · GROUP BY', sql:
    'SELECT species_id, COUNT(*) AS n, ROUND(AVG(weight_kg), 2) AS peso FROM animals GROUP BY species_id ORDER BY n DESC' },

  // ── ② lectura, namespace cualificado ────────────────────────────────────────
  { titulo: '② order_items · karma.test', sql: 'SELECT * FROM karma.test.order_items LIMIT 10' },
  { titulo: '② order_items · GROUP BY', sql:
    'SELECT product_id, COUNT(*) AS lineas, ROUND(SUM(price), 2) AS total ' +
    'FROM karma.test.order_items GROUP BY product_id ORDER BY total DESC LIMIT 10' },

  // ── ③ dos namespaces en la misma sentencia ──────────────────────────────────
  { titulo: '③ CRUZADA · dos namespaces', sql:
    'SELECT (SELECT COUNT(*) FROM fighter_jets) AS jets, ' +
    '(SELECT COUNT(*) FROM animals) AS bichos, ' +
    '(SELECT COUNT(*) FROM karma.test.order_items) AS lineas_pedido' },

  // ── el esquema ──────────────────────────────────────────────────────────────
  { titulo: '· DESCRIBE animals', sql: 'DESCRIBE TABLE animals' },

  // ── ④ DML sobre tabla existente (0 filas afectadas a propósito) ─────────────
  { titulo: '④ UPDATE (0 filas)', sql:
    "UPDATE animals SET weight_kg = 0.06 WHERE nickname = 'canario_w6'", writeTarget: 'animals' },
  { titulo: '④ DELETE (0 filas)', sql:
    "DELETE FROM animals WHERE nickname = 'canario_w6'", writeTarget: 'animals' },
];

async function main(): Promise<void> {
  console.log('\n⭐⭐ W·7 · batería de lectura y escritura por `runQuery`\n');
  let ok = 0;
  let ko = 0;

  for (const c of CASOS) {
    const t0 = Date.now();
    try {
      const r = await runQuery(
        c.sql,
        { userId: USER, workspaceId: WORKSPACE },
        { maxRows: 20, ...(c.writeTarget ? { writeTarget: c.writeTarget } : {}) },
      );
      const filas = Array.isArray((r as { rows?: unknown[] })?.rows) ? (r as { rows: unknown[] }).rows.length : 0;
      const total = (r as { totalRows?: number })?.totalRows;
      const commit = (r as { commit?: { rows?: number } })?.commit;
      console.log(`   ✅ ${c.titulo.padEnd(28)} ${String(Date.now() - t0).padStart(6)} ms · ` +
        `${filas} filas${total !== undefined ? ` (total ${total})` : ''}` +
        `${commit ? ` · commit rows=${commit.rows ?? '?'}` : ''}`);
      // La primera fila, para ver que trae DATO y no una forma vacía.
      const primera = (r as { rows?: unknown[] })?.rows?.[0];
      if (primera) console.log(`        ${JSON.stringify(primera).slice(0, 150)}`);
      ok++;
    } catch (e) {
      const msg = e instanceof QueryRejectedError ? `[${e.code ?? 'rechazo'}] ${e.message}` : (e as Error)?.message ?? String(e);
      console.log(`   ⛔ ${c.titulo.padEnd(28)} ${String(Date.now() - t0).padStart(6)} ms`);
      console.log(`        ${msg.replace(/\s+/g, ' ').slice(0, 300)}`);
      ko++;
    }
  }

  console.log(`\n── ${ok} pasaron · ${ko} fallaron\n`);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
