/**
 * F4.1 · Validación E2E EN VIVO de las primitivas de escritura, tras el redeploy
 * de duck-server. Espera (poll) a que Railway sirva el código nuevo — detectado
 * por la FORMA del envelope de escritura: el server nuevo responde
 * `{write:true, rows_affected}` a un DML con allow_writes; el viejo devuelve
 * columns/rows. Sonda idempotente e inofensiva (`CREATE SCHEMA IF NOT EXISTS`).
 * Al detectarlo, valida rows_affected + el paso ensure_namespace contra el
 * catálogo REAL (tabla scratch en main.test, con DROP).
 *
 * Correr (background):
 *   DUCK_SERVER_URL=... DUCK_JWT_SECRET=... tsx scripts/duckdb/f4-primitives-live-check.ts
 */
import { randomUUID } from 'node:crypto';
import { duckQuery, signWorkspaceToken, DuckQueryError } from '../../lib/warehouse/query/duck-client';

const NS = 'main.test';
const WS = 'f4-primitives-live';
const URL = (process.env.DUCK_SERVER_URL || '').replace(/\/$/, '');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sonda: ¿el server ya devuelve el envelope de escritura nuevo? (idempotente) */
async function newDeployLive(): Promise<boolean> {
  const token = signWorkspaceToken(WS);
  const res = await fetch(`${URL}/query`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ sql: `CREATE SCHEMA IF NOT EXISTS lake."${NS}"`, allow_writes: true, format: 'json' }),
  });
  if (!res.ok) return false;
  const body = await res.json().catch(() => ({}));
  return (body as { write?: boolean }).write === true;
}

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

async function validate(): Promise<void> {
  const id = randomUUID();
  const fqn = `lake."${NS}"."ds_${id.replace(/-/g, '')}"`;
  let created = false;
  try {
    // CTAS con ensure_namespace (main.test existe → idempotente; ejercita el path).
    const ctas = await duckQuery({
      sql: `CREATE TABLE ${fqn} AS SELECT * FROM (VALUES (1,'a'),(2,'b'),(3,'c'),(4,'d'),(5,'e'),(6,'f')) AS t(id,val)`,
      workspaceId: WS, allowWrites: true, ensureNamespace: NS,
    });
    created = true;
    check('CTAS (ensure_namespace honrado, sin error)', true, `rows_affected=${ctas.rowsAffected}`);

    const ins = await duckQuery({ sql: `INSERT INTO ${fqn} VALUES (7,'g'),(8,'h')`, workspaceId: WS, allowWrites: true });
    check('INSERT rows_affected=2', ins.rowsAffected === 2, `rows_affected=${ins.rowsAffected}`);

    const upd = await duckQuery({ sql: `UPDATE ${fqn} SET val='X' WHERE id IN (1,2)`, workspaceId: WS, allowWrites: true });
    check('UPDATE rows_affected=2', upd.rowsAffected === 2, `rows_affected=${upd.rowsAffected}`);

    const del = await duckQuery({ sql: `DELETE FROM ${fqn} WHERE id=8`, workspaceId: WS, allowWrites: true });
    check('DELETE rows_affected=1', del.rowsAffected === 1, `rows_affected=${del.rowsAffected}`);
  } catch (e) {
    check('validación F4.1', false, (e as DuckQueryError).info?.message ?? String(e));
  } finally {
    if (created) {
      try { await duckQuery({ sql: `DROP TABLE ${fqn}`, workspaceId: WS, allowWrites: true }); check('cleanup DROP', true); }
      catch (e) { console.log(`  ⚠ DROP falló, limpiar: ${fqn} — ${(e as DuckQueryError).info?.message ?? String(e)}`); }
    }
  }
}

async function main(): Promise<void> {
  console.log(`· duck-server: ${URL}`);
  const MAX = 28; // ~7 min a 15s
  let live = false;
  for (let i = 1; i <= MAX; i++) {
    try {
      if (await newDeployLive()) { console.log(`· deploy nuevo detectado (intento ${i})`); live = true; break; }
    } catch { /* server reiniciando */ }
    console.log(`· esperando redeploy… (${i}/${MAX})`);
    await sleep(15_000);
  }
  if (!live) {
    console.log('\n✗ timeout: el server nuevo no apareció en ~7 min. Reintentar el check más tarde (el deploy puede tardar).');
    process.exit(3);
  }
  console.log('\n— Validando F4.1 E2E contra el catálogo real —');
  await validate();
  console.log(`\n${failures === 0 ? '✓ F4.1 E2E VERDE — rows_affected + ensure_namespace funcionan contra Lakekeeper+R2 real.' : `✗ ${failures} FALLO(S) — ver arriba.`}`);
  process.exit(failures === 0 ? 0 : 2);
}

main().catch((err) => { console.error('\n✗ abortó:', err); process.exit(1); });
