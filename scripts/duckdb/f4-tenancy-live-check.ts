/**
 * F4.2 · Validación EN VIVO del fix de tenencia/clasificador, tras redeploy.
 *
 * Prueba contra el catálogo REAL que:
 *   (1) el bypass write-as-read está CERRADO: `EXPLAIN (ANALYZE) DELETE …` SIN
 *       allow_writes NO borra (queda write_blocked) — en el server viejo borraba;
 *   (2) el write_target rechaza escribir OTRA tabla (deny-by-default de tenencia);
 *   (3) el camino positivo (target correcto) sigue funcionando.
 *
 * Detecta el redeploy con un discriminador inofensivo: `WITH x AS (SELECT 1)
 * INSERT INTO <inexistente> SELECT 1` sin allow_writes → server viejo lo manda al
 * read-path (error 'table does not exist'); server nuevo lo clasifica write →
 * detail 'write_blocked'.
 */
import { randomUUID } from 'node:crypto';
import { duckQuery, signWorkspaceToken, DuckQueryError } from '../../lib/warehouse/query/duck-client';

const NS = 'main.test';
const WS = 'f4-tenancy-live';
const URL = (process.env.DUCK_SERVER_URL || '').replace(/\/$/, '');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function raw(sql: string, opts: Record<string, unknown> = {}): Promise<{ status: number; body: any }> {
  const token = signWorkspaceToken(WS);
  const res = await fetch(`${URL}/query`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ sql, format: 'json', ...opts }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

function detailStr(body: any): string {
  const d = body?.detail;
  return typeof d === 'string' ? d : JSON.stringify(d ?? body);
}

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`  ${ok ? 'OK' : 'XX'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

async function newDeployLive(): Promise<boolean> {
  // Sin allow_writes. Server nuevo → write_blocked; viejo → error de tabla inexistente.
  const r = await raw('WITH x AS (SELECT 1) INSERT INTO "__probe_nonexistent_zzz__" SELECT 1');
  return /write_blocked/.test(detailStr(r.body));
}

async function validate(): Promise<void> {
  const id = randomUUID();
  const fqn = `lake."${NS}"."ds_${id.replace(/-/g, '')}"`;
  const other = `lake."${NS}"."ds_${randomUUID().replace(/-/g, '')}"`;
  let created = false;
  try {
    await duckQuery({ sql: `CREATE TABLE ${fqn} AS SELECT * FROM (VALUES (1,'a'),(2,'b'),(3,'c')) t(id,val)`, workspaceId: WS, allowWrites: true, writeTarget: fqn });
    created = true;
    check('CTAS con write_target correcto → OK', true);

    // (1) write-as-read CERRADO: EXPLAIN (ANALYZE) DELETE sin allow_writes.
    const war = await raw(`EXPLAIN (ANALYZE) DELETE FROM ${fqn}`);
    check('EXPLAIN (ANALYZE) DELETE sin allow_writes → BLOQUEADO', /write_blocked/.test(detailStr(war.body)), `status=${war.status} detail=${detailStr(war.body).slice(0, 60)}`);
    const n1 = Number((await duckQuery({ sql: `SELECT count(*) n FROM ${fqn}`, workspaceId: WS })).rows[0]?.n);
    check('la tabla NO fue borrada por el bypass', n1 === 3, `count=${n1}`);

    // (2) write_target rechaza otra tabla.
    const mism = await raw(`DELETE FROM ${other}`, { allow_writes: true, write_target: fqn });
    check('DELETE a OTRA tabla con write_target=scratch → 403 mismatch', mism.status === 403 && /write_target_mismatch/.test(detailStr(mism.body)), `status=${mism.status} detail=${detailStr(mism.body).slice(0, 60)}`);

    // (2b) WITH…INSERT hacia otra tabla con allow_writes + write_target=scratch → rechazado (target None→mismatch).
    const withIns = await raw(`WITH x AS (SELECT 1) INSERT INTO ${other} SELECT 1,'z'`, { allow_writes: true, write_target: fqn });
    check('WITH…INSERT a otra tabla → rechazado', withIns.status === 403, `status=${withIns.status} detail=${detailStr(withIns.body).slice(0, 60)}`);

    // (3) camino positivo: INSERT con target correcto.
    const ins = await duckQuery({ sql: `INSERT INTO ${fqn} VALUES (4,'d')`, workspaceId: WS, allowWrites: true, writeTarget: fqn });
    check('INSERT con write_target correcto → OK', ins.rowsAffected === 1, `rows_affected=${ins.rowsAffected}`);
  } catch (e) {
    check('validación F4.2', false, (e as DuckQueryError).info?.message ?? String(e));
  } finally {
    if (created) {
      try { await duckQuery({ sql: `DROP TABLE ${fqn}`, workspaceId: WS, allowWrites: true, writeTarget: fqn }); check('cleanup DROP', true); }
      catch (e) { console.log(`  ⚠ DROP falló, limpiar: ${fqn} — ${(e as DuckQueryError).info?.message ?? String(e)}`); }
    }
  }
}

async function main(): Promise<void> {
  console.log(`· duck-server: ${URL}`);
  let live = false;
  for (let i = 1; i <= 28; i++) {
    try { if (await newDeployLive()) { console.log(`· deploy F4.2 detectado (intento ${i})`); live = true; break; } } catch { /* reiniciando */ }
    console.log(`· esperando redeploy… (${i}/28)`);
    await sleep(15_000);
  }
  if (!live) { console.log('\n✗ timeout: el deploy F4.2 no apareció en ~7 min.'); process.exit(3); }
  console.log('\n— Validando el fix de tenencia/clasificador contra el catálogo real —');
  await validate();
  console.log(`\n${failures === 0 ? '✓ F4.2 EN VIVO VERDE — bypass write-as-read cerrado + write_target enforced contra Lakekeeper+R2.' : `✗ ${failures} FALLO(S) — ver arriba.`}`);
  process.exit(failures === 0 ? 0 : 2);
}

main().catch((err) => { console.error('\n✗ abortó:', err); process.exit(1); });
