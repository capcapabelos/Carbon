/**
 * F4.0b · Validación CROSS-ENGINE de visibilidad de positional-deletes.
 *
 * El Warehouse es multi-motor (pyiceberg/ml-runner ESCRIBE hoy; DuckDB escribirá
 * en F4). DuckDB escribe SOLO merge-on-read (positional-deletes; v3 = deletion
 * vectors Puffin). PREGUNTA CRÍTICA: cuando DuckDB borra filas de una tabla
 * Iceberg, ¿el OTRO motor (pyiceberg 0.11.x en ml-runner) resuelve esos deletes
 * al leer, o sirve filas BORRADAS? Si las sirve, es un landmine de correctitud:
 * cualquier consumidor que lea por el read-path de prod (Node→ml-runner→pyiceberg)
 * vería datos borrados.
 *
 * Método: DuckDB CREA `ds_<hex>` en `main.test`, borra filas (positional-delete),
 * y ml-runner LEE la MISMA tabla por su `dataset_id`:
 *   · /lakehouse/bench  → num_rows del SCAN real (debe DESCONTAR los deletes)
 *   · /lakehouse/read   → filas reales (los ids borrados deben estar AUSENTES)
 *   · /lakehouse/verify → total-records de METADATA (NO descuenta → el "otro lado")
 * ml-runner deriva el nombre físico como `{namespace}.ds_{hex(dataset_id)}`
 * (read_service._table_identifier ≡ writer.native_table_identifier), así que la
 * tabla DEBE llamarse `ds_<hex>` para ser legible por dataset_id.
 *
 * Correr:
 *   DUCK_SERVER_URL=... DUCK_JWT_SECRET=... \
 *   dotenv -e .env.local -- tsx scripts/duckdb/f4-cross-engine-delete-harness.ts
 *   (ML_RUNNER_URL + ML_RUNNER_TOKEN vienen de .env.local)
 */
import { randomUUID } from 'node:crypto';
import { duckQuery, DuckQueryError } from '../../lib/warehouse/query/duck-client';

const NS = process.argv[2] || 'main.test';
const WS = 'f4-xengine-harness';
const DATASET_ID = randomUUID();
const HEX = DATASET_ID.replace(/-/g, '');
const TBL = `ds_${HEX}`;
const FQN = `lake."${NS}"."${TBL}"`;

const RUNNER = (process.env.ML_RUNNER_URL || '').replace(/\/$/, '');
const RUNNER_TOKEN = process.env.ML_RUNNER_TOKEN || '';

let failures = 0;
let created = false;
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

async function duckWrite(sql: string): Promise<void> {
  await duckQuery({ sql, workspaceId: WS, allowWrites: true, maxRows: 1 });
}
async function duckScalar(sql: string): Promise<unknown> {
  const r = await duckQuery({ sql, workspaceId: WS, maxRows: 5 });
  return (r.rows[0] as Record<string, unknown>)?.[r.columns[0]?.name ?? 'x'];
}

async function runner(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${RUNNER}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${RUNNER_TOKEN}`, ...(init?.headers || {}) },
  });
}

async function main(): Promise<void> {
  for (const [k, v] of Object.entries({ DUCK_SERVER_URL: process.env.DUCK_SERVER_URL, DUCK_JWT_SECRET: process.env.DUCK_JWT_SECRET, ML_RUNNER_URL: RUNNER, ML_RUNNER_TOKEN: RUNNER_TOKEN })) {
    if (!v) { console.error(`Falta ${k} en el entorno.`); process.exit(1); }
  }
  console.log(`· duck-server: ${process.env.DUCK_SERVER_URL}`);
  console.log(`· ml-runner:  ${RUNNER}`);
  console.log(`· tabla:      ${FQN}`);
  console.log(`· dataset_id: ${DATASET_ID} (namespace=${NS})\n`);

  // ── 1 · DuckDB crea la tabla con 6 filas y borra 2 (positional-delete) ──
  try {
    await duckWrite(`CREATE TABLE ${FQN} AS SELECT * FROM (VALUES (1,'a'),(2,'b'),(3,'c'),(4,'d'),(5,'e'),(6,'f')) AS t(id, val)`);
    created = true;
    check('DuckDB CTAS (6 filas)', Number(await duckScalar(`SELECT count(*) AS n FROM ${FQN}`)) === 6);
    await duckWrite(`DELETE FROM ${FQN} WHERE id IN (2,4)`);
    check('DuckDB DELETE id∈{2,4} → self-count=4 (positional-delete escrito)', Number(await duckScalar(`SELECT count(*) AS n FROM ${FQN}`)) === 4, `count=${await duckScalar(`SELECT count(*) AS n FROM ${FQN}`)}`);
  } catch (e) {
    check('setup DuckDB', false, (e as DuckQueryError).info?.message ?? String(e));
    return finish();
  }

  // ── 2 · ml-runner /bench → num_rows del SCAN real (pyiceberg debe resolver deletes) ──
  try {
    const res = await runner(`/lakehouse/bench?dataset_id=${DATASET_ID}&namespace=${encodeURIComponent(NS)}&mode=warm`);
    if (!res.ok) {
      check('ml-runner /bench (scan pyiceberg)', false, `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    } else {
      const body = await res.json() as { num_rows?: number; files_in_snapshot?: number };
      const n = body.num_rows;
      check('CROSS-ENGINE: pyiceberg scan DESCUENTA los deletes (num_rows=4)', n === 4, `num_rows=${n} files=${body.files_in_snapshot}`);
      if (n === 6) console.log('    ⚠⚠ LANDMINE: pyiceberg NO resolvió los positional-deletes de DuckDB → sirve filas borradas.');
    }
  } catch (e) { check('ml-runner /bench', false, String(e)); }

  // ── 3 · ml-runner /read → los ids borrados deben estar AUSENTES ──
  try {
    const res = await runner(`/lakehouse/read`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dataset_id: DATASET_ID, namespace: NS, limit: 100, format: 'ndjson' }),
    });
    if (!res.ok) {
      check('ml-runner /read (filas post-delete)', false, `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    } else {
      const text = await res.text();
      const rows = text.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) as Record<string, unknown>[];
      const ids = rows.map(r => r.id).sort((a: any, b: any) => a - b);
      check('CROSS-ENGINE: pyiceberg /read NO devuelve ids borrados {2,4}', !ids.includes(2) && !ids.includes(4), `ids=${JSON.stringify(ids)}`);
      check('CROSS-ENGINE: /read devuelve 4 filas', rows.length === 4, `n=${rows.length}`);
    }
  } catch (e) { check('ml-runner /read', false, String(e)); }

  // ── 4 · ml-runner /verify → total-records de METADATA (el "otro lado": NO descuenta) ──
  //    Informativo: confirma que los deletes son MoR (metadata sigue en 6 mientras
  //    el scan da 4). Si verify también diera 4, serían copy-on-write (no es el caso
  //    en DuckDB). No es un fallo — es la evidencia del contraste.
  try {
    const res = await runner(`/lakehouse/verify?dataset_id=${DATASET_ID}&namespace=${encodeURIComponent(NS)}`);
    if (res.ok) {
      const body = await res.json() as any;
      const meta = body?.results?.[0]?.iceberg_rows ?? body?.iceberg_rows ?? body?.results?.[0]?.total_records;
      console.log(`  · /verify total-records (metadata, pre-delete): ${JSON.stringify(meta)} (scan real=4 → deletes son MoR/positional)`);
    } else {
      console.log(`  · /verify no disponible (HTTP ${res.status}) — omitido (informativo)`);
    }
  } catch { /* informativo, no falla */ }

  await finish();
}

async function finish(): Promise<void> {
  if (created) {
    try { await duckWrite(`DROP TABLE ${FQN}`); check('cleanup DROP', true); }
    catch (e) { console.log(`\n  ⚠ DROP falló — limpiar manual: ${FQN} — ${(e as DuckQueryError).info?.message ?? String(e)}`); }
  }
  console.log(`\n${failures === 0 ? '✓ CROSS-ENGINE VERDE — pyiceberg (ml-runner) resuelve los positional-deletes de DuckDB. Sin landmine de filas-fantasma.' : `✗ ${failures} FALLO(S) — ver arriba. Riesgo de visibilidad cross-engine de deletes; investigar format-version (v2 posicional vs v3 Puffin) y versión de pyiceberg.`}`);
  process.exit(failures === 0 ? 0 : 2);
}

main().catch((err) => { console.error('\n✗ abortó:', err); process.exit(1); });
