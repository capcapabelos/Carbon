/**
 * F1.1 · Harness E2E tipado — el SQL Editor sobre duck-server.
 *
 * Ejerce lib/warehouse/query/duck-client.ts contra un duck-server vivo y asserta
 * el contrato que el editor necesita: columnas TIPADAS, precisión (BIGINT/DECIMAL
 * como string), timestamptz, overlay de los 12 JSON_ENCODED, y error ESTRUCTURADO.
 *
 * Correr:
 *   DUCK_SERVER_URL=http://127.0.0.1:PORT DUCK_JWT_SECRET=... \
 *   npx tsx scripts/duckdb/f1-sql-editor-harness.ts
 * (o contra el desplegado: DUCK_SERVER_URL=https://duck-production-ef4a.up.railway.app)
 */
import { duckQuery, DuckQueryError } from '../../lib/warehouse/query/duck-client';

const WS = 'ws_harness';
let pass = 0;
let fail = 0;

function ok(cond: boolean, label: string, extra?: unknown): void {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.error(`  ✗ ${label}${extra !== undefined ? ` — ${JSON.stringify(extra)}` : ''}`);
  }
}

async function main(): Promise<void> {
  console.log(`· duck-server: ${process.env.DUCK_SERVER_URL}`);

  // 1 · SELECT tipado sobre una tabla real (toydemo: row_index/id Long, name String, score Double)
  console.log('\n[1] SELECT tipado (lake.datasets.ds_toydemo001)');
  const r1 = await duckQuery({
    sql: 'SELECT * FROM lake.datasets.ds_toydemo001 ORDER BY id LIMIT 3',
    workspaceId: WS,
    maxRows: 100,
  });
  const typeOf = (n: string) => r1.columns.find((c) => c.name === n)?.type;
  ok(typeOf('name') === 'String', 'name : String', r1.columns);
  ok(typeOf('score') === 'Double', 'score : Double', r1.columns);
  ok(typeOf('id') === 'Long', 'id : Long (BIGINT)', r1.columns);
  ok(r1.rows[0]?.name === 'alice' && r1.rows[0]?.score === 9.5, 'valores: alice / 9.5', r1.rows[0]);
  ok(typeof r1.rows[0]?.id === 'string' && r1.rows[0]?.id === '1', 'id serializado como string "1" (precisión)', r1.rows[0]?.id);

  // 2 · Precisión BIGINT > 2^53 (Number.MAX_SAFE_INTEGER = 9007199254740991)
  console.log('\n[2] Precisión BIGINT > 2^53');
  const r2 = await duckQuery({ sql: 'SELECT 9007199254740993::BIGINT AS big', workspaceId: WS });
  ok(r2.columns[0]?.type === 'Long', 'big : Long', r2.columns);
  ok(r2.rows[0]?.big === '9007199254740993', 'valor exacto como string (sin pérdida)', r2.rows[0]?.big);

  // 3 · Overlay semántico: string JSON + schema Object → objeto parseado
  console.log('\n[3] Overlay de los 12 JSON_ENCODED');
  const r3 = await duckQuery({
    sql: `SELECT '{"a":1,"b":[2,3]}' AS payload, 'plain' AS note`,
    workspaceId: WS,
    overlaySchema: [{ name: 'payload', type: 'Object' }, { name: 'note', type: 'String' }],
  });
  const payload = r3.rows[0]?.payload as any;
  ok(payload && payload.a === 1 && Array.isArray(payload.b) && payload.b[1] === 3, 'payload (Object) → JSON.parse', r3.rows[0]?.payload);
  ok(r3.rows[0]?.note === 'plain', 'note (String) → identidad', r3.rows[0]?.note);

  // 4 · Timestamp con tz (bench.__created_at)
  console.log('\n[4] TIMESTAMPTZ');
  const r4 = await duckQuery({
    sql: 'SELECT __created_at FROM lake.bench.ds_1d38ce766cc9451ebdec51f56fdfdef9 LIMIT 1',
    workspaceId: WS,
  });
  ok(r4.columns[0]?.type === 'Timestamp', '__created_at : Timestamp', r4.columns);
  ok(typeof r4.rows[0]?.__created_at === 'string' && /\d{4}-\d{2}-\d{2}/.test(String(r4.rows[0]?.__created_at)), 'valor ISO string', r4.rows[0]?.__created_at);

  // 5 · Error ESTRUCTURADO (tabla inexistente → CatalogException)
  console.log('\n[5] Error estructurado');
  try {
    await duckQuery({ sql: 'SELECT foo FROM lake.datasets.does_not_exist', workspaceId: WS });
    ok(false, 'debió lanzar DuckQueryError');
  } catch (err) {
    const de = err as DuckQueryError;
    ok(de instanceof DuckQueryError, 'lanza DuckQueryError', String(err));
    ok(de.info?.status === 400, 'status 400', de.info?.status);
    ok(!!de.info?.errorType, `errorType presente (${de.info?.errorType})`, de.info);
  }

  // 6 · write-guard (DML bloqueado sin allow_writes)
  console.log('\n[6] write-guard');
  try {
    await duckQuery({ sql: 'CREATE TABLE lake.datasets.x(i int)', workspaceId: WS });
    ok(false, 'debió bloquear el CREATE');
  } catch (err) {
    ok(err instanceof DuckQueryError && (err as DuckQueryError).info.status === 400, 'CREATE bloqueado (400)', (err as any)?.info);
  }

  console.log(`\n${fail === 0 ? '✓ HARNESS VERDE' : '✗ HARNESS ROJO'} — ${pass} pass / ${fail} fail`);
  if (fail > 0) process.exit(2);
}

main().catch((err) => {
  console.error('\n✗ harness abortó:', err);
  process.exit(1);
});
