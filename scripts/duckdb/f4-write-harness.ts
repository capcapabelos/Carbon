/**
 * F4.0 · Harness diferencial de ESCRITURA — el GATE BLOQUEANTE de F4 (DML gobernado).
 *
 * Valida EMPÍRICAMENTE, contra el motor y el catálogo REALES (duck-server 1.5.x +
 * Lakekeeper REST + R2), lo que hoy es HIPÓTESIS (ver
 * docs/architecture/f4-governed-dml-approach.md §6): que la extensión iceberg de
 * DuckDB COMMITEA de verdad CTAS/INSERT/UPDATE/DELETE/MERGE contra NUESTRO
 * Lakekeeper+R2 con ACCESS_DELEGATION_MODE 'none' (llaves estáticas), y que los
 * positional-deletes (MoR) son VISIBLES en la relectura — no solo el SELECT.
 *
 * Es un script controlado (NO la route de prod): pasa allow_writes=true a
 * duck-server por-request. NO cambia el default de prod (allow_writes=false).
 * Escribe una tabla SCRATCH aislada con nombre único y la DROPea al final; ante
 * fallo de DROP imprime el nombre para limpieza manual.
 *
 * Si duck-server/keycloak NO tiene permiso commit/updateTable (OpenFGA) o la
 * llave R2 no tiene PutObject/DeleteObject, ESTE harness FALLA con el error
 * estructurado — y ese fallo ES el hallazgo de F4.0 (prerequisito de infra).
 *
 * Correr:
 *   DUCK_SERVER_URL=https://duck-production-ef4a.up.railway.app \
 *   DUCK_JWT_SECRET=<el de Railway/Vercel> \
 *   tsx scripts/duckdb/f4-write-harness.ts [namespace]
 *   (namespace por defecto = main.test, el namespace scratch/canary)
 */
import { duckQuery, DuckQueryError } from '../../lib/warehouse/query/duck-client';

const NS = process.argv[2] || 'main.test';
const WS = 'f4-write-harness';
// Nombre único (Date.now disponible en un script tsx normal) — evita colisión y
// deja rastro claro de que es un artefacto del harness.
const TBL = `f4h_${Date.now().toString(36)}`;
const FQN = `lake."${NS}"."${TBL}"`;

let failures = 0;
let created = false;

function check(label: string, ok: boolean, detail = ''): void {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

/** Ejecuta una ESCRITURA (allow_writes=true). Devuelve true si commiteó sin error. */
async function write(label: string, sql: string): Promise<boolean> {
  try {
    await duckQuery({ sql, workspaceId: WS, allowWrites: true, maxRows: 1 });
    check(label, true);
    return true;
  } catch (e) {
    const info = (e as DuckQueryError).info;
    check(label, false, `${info?.errorType ?? ''} ${info?.message ?? String(e)}`);
    return false;
  }
}

/** Lectura escalar (un valor). */
async function scalar(sql: string): Promise<unknown> {
  const r = await duckQuery({ sql, workspaceId: WS, maxRows: 5 });
  const row = r.rows[0] || {};
  return (row as Record<string, unknown>)[r.columns[0]?.name ?? 'x'];
}

async function main(): Promise<void> {
  if (!process.env.DUCK_SERVER_URL || !process.env.DUCK_JWT_SECRET) {
    console.error('Falta DUCK_SERVER_URL / DUCK_JWT_SECRET en el entorno.');
    process.exit(1);
  }
  console.log(`· duck-server: ${process.env.DUCK_SERVER_URL}`);
  console.log(`· tabla scratch: ${FQN}\n`);

  // ── Pre-flight: confirmar que el guard read-only BLOQUEA sin allow_writes ──
  try {
    await duckQuery({ sql: `CREATE TABLE ${FQN} (id INT)`, workspaceId: WS /* allowWrites omitido = false */ });
    check('guard read-only bloquea DDL sin allow_writes', false, 'el DDL pasó SIN allow_writes (¡guard abierto!)');
  } catch (e) {
    const info = (e as DuckQueryError).info;
    check('guard read-only bloquea DDL sin allow_writes', /write_blocked/.test(info?.message ?? '') || /write_blocked/.test(info?.errorType ?? ''), info?.message ?? String(e));
  }

  // ── 1 · CTAS (createTable = CAS-desde-null en Lakekeeper) ──
  created = await write('CTAS crea tabla + commitea snapshot',
    `CREATE TABLE ${FQN} AS SELECT * FROM (VALUES (1,'a'),(2,'b'),(3,'c')) AS t(id, val)`);
  if (!created) {
    console.log('\n✗ CTAS falló → el motor NO puede crear tablas contra Lakekeeper+R2. Es EL hallazgo de F4.0 (permisos OpenFGA commit/createTable o R2 PutObject). Abortando el resto.');
    return finish();
  }
  check('CTAS visible: count=3', Number(await scalar(`SELECT count(*) AS n FROM ${FQN}`)) === 3, `count=${await scalar(`SELECT count(*) AS n FROM ${FQN}`)}`);

  // ── 2 · INSERT (append snapshot) ──
  if (await write('INSERT appendea filas', `INSERT INTO ${FQN} VALUES (4,'d'),(5,'e')`)) {
    check('INSERT visible: count=5', Number(await scalar(`SELECT count(*) AS n FROM ${FQN}`)) === 5, `count=${await scalar(`SELECT count(*) AS n FROM ${FQN}`)}`);
  }

  // ── 3 · UPDATE (MoR: positional-delete + re-insert) ──
  if (await write('UPDATE (merge-on-read)', `UPDATE ${FQN} SET val='B' WHERE id=2`)) {
    check("UPDATE visible: id=2 → 'B'", String(await scalar(`SELECT val FROM ${FQN} WHERE id=2`)) === 'B', `val=${await scalar(`SELECT val FROM ${FQN} WHERE id=2`)}`);
    check('UPDATE no duplicó: count=5', Number(await scalar(`SELECT count(*) AS n FROM ${FQN}`)) === 5, `count=${await scalar(`SELECT count(*) AS n FROM ${FQN}`)}`);
  }

  // ── 4 · DELETE (positional-delete VISIBILITY — el punto crítico) ──
  if (await write('DELETE (positional-delete)', `DELETE FROM ${FQN} WHERE id=4`)) {
    check('DELETE visible: count=4', Number(await scalar(`SELECT count(*) AS n FROM ${FQN}`)) === 4, `count=${await scalar(`SELECT count(*) AS n FROM ${FQN}`)}`);
    check('DELETE efectivo: id=4 ausente', Number(await scalar(`SELECT count(*) AS n FROM ${FQN} WHERE id=4`)) === 0, `count(id=4)=${await scalar(`SELECT count(*) AS n FROM ${FQN} WHERE id=4`)}`);
  }

  // ── 5 · MERGE INTO (upsert sin PK — DuckDB ≥1.5.0) ──
  if (await write('MERGE INTO (upsert)',
    `MERGE INTO ${FQN} AS t USING (VALUES (5,'E'),(6,'f')) AS s(id,val) ON t.id=s.id ` +
    `WHEN MATCHED THEN UPDATE SET val=s.val WHEN NOT MATCHED THEN INSERT (id,val) VALUES (s.id,s.val)`)) {
    check("MERGE matched: id=5 → 'E'", String(await scalar(`SELECT val FROM ${FQN} WHERE id=5`)) === 'E', `val=${await scalar(`SELECT val FROM ${FQN} WHERE id=5`)}`);
    check('MERGE not-matched: id=6 insertado', Number(await scalar(`SELECT count(*) AS n FROM ${FQN} WHERE id=6`)) === 1, `count(id=6)=${await scalar(`SELECT count(*) AS n FROM ${FQN} WHERE id=6`)}`);
    check('MERGE count final=5', Number(await scalar(`SELECT count(*) AS n FROM ${FQN}`)) === 5, `count=${await scalar(`SELECT count(*) AS n FROM ${FQN}`)}`);
  }

  // ── 6 · Estado final acumulado (todos los snapshots aplicados en orden) ──
  try {
    const r = await duckQuery({ sql: `SELECT id, val FROM ${FQN} ORDER BY id`, workspaceId: WS, maxRows: 50 });
    console.log(`  · estado final: ${JSON.stringify(r.rows)}`);
    // Esperado: 1='a',2='B',3='c',5='E',6='f'  (4 borrado)
    const got = Object.fromEntries(r.rows.map(x => [x.id, x.val]));
    const expected = { 1: 'a', 2: 'B', 3: 'c', 5: 'E', 6: 'f' };
    check('estado final = todos los DML aplicados en orden', JSON.stringify(got) === JSON.stringify(expected), JSON.stringify(got));
  } catch (e) {
    check('estado final legible', false, String(e));
  }

  await finish();
}

async function finish(): Promise<void> {
  // Cleanup best-effort.
  if (created) {
    if (await write('DROP TABLE (cleanup)', `DROP TABLE ${FQN}`)) {
      check('tabla scratch borrada', true);
    } else {
      console.log(`\n  ⚠ DROP falló — limpiar manualmente: ${FQN}`);
    }
  }
  console.log(`\n${failures === 0 ? '✓ F4.0 VERDE — el motor escribe el catálogo. Gate de escritura desbloqueado (falta gobernanza F4.1+).' : `✗ ${failures} FALLO(S) — ver arriba. El motor NO escribe (o no del todo) contra Lakekeeper+R2; resolver antes de F4.1.`}`);
  process.exit(failures === 0 ? 0 : 2);
}

main().catch((err) => { console.error('\n✗ abortó:', err); process.exit(1); });
