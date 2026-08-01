/**
 * M5 · N4 · ¿EL DESPLEGADO RESUELVE UNA CTE ANIDADA? — sonda de verdad conocida.
 *
 * N4 destapó que la ÚNICA vista del sistema **no se puede leer por la puerta**:
 * `SELECT * FROM gold_order_risk_episodes` → 403 `tabla_no_autorizada`. Pero el código
 * del repo, ejecutado EN FRÍO sobre el SQL exacto y la rebanada exacta
 * (`DuckEngine.resolver`), resuelve las 7 tablas y devuelve **cero sin resolver**.
 *
 * Si el código no reproduce el fallo, la pregunta ya no es «¿qué está mal?» sino
 * «¿es este el código que corre?». Esta sonda lo decide con tres formas de verdad
 * conocida, mandadas al duck-server REAL:
 *
 *   ① CTE simple                → debe pasar
 *   ② CTE ANIDADA en otra CTE   → la forma que produce la expansión de una vista
 *   ③ CTE anidada + tabla real  → la forma exacta del caso
 *
 * SÓLO LECTURA (`LIMIT 0` / constantes).
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/duckdb/m5-n4-cte-anidada.ts
 */
import jwt from 'jsonwebtoken';

const URL = (process.env.DUCK_SERVER_URL ?? '').replace(/\/$/, '');
const SECRET = process.env.DUCK_JWT_SECRET ?? '';

function token(workspaceId: string): string {
  return jwt.sign({ workspace_id: workspaceId, sub: 'm5-n4-probe' }, SECRET, { expiresIn: '5m' });
}

async function sonda(etiqueta: string, sql: string, slice: Record<string, string>, ws: string): Promise<void> {
  const res = await fetch(`${URL}/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token(ws)}` },
    body: JSON.stringify({ sql, max_rows: 5, catalog_slice: slice, resolve_mode: 'enforce' }),
  });
  const body: any = await res.json().catch(() => ({}));
  const detalle = body?.detail?.error_type ?? body?.detail?.errorType ?? body?.detail?.message ?? body?.error ?? '';
  console.log(`  ${res.ok ? '✅' : '❌'} ${etiqueta.padEnd(38)} HTTP ${res.status}  ${res.ok ? '' : String(detalle).slice(0, 90)}`);
}

(async () => {
  if (!URL || !SECRET) { console.error('faltan DUCK_SERVER_URL / DUCK_JWT_SECRET'); process.exit(2); }
  const ws = process.argv[2] ?? '7b500f4d-cd7f-4e3a-8f5e-000000000000';

  console.log('═'.repeat(72));
  console.log('M5 · N4 · ¿el duck-server DESPLEGADO resuelve una CTE anidada?');
  console.log('═'.repeat(72), '\n');

  await sonda('① CTE simple, sin tablas', 'WITH a AS (SELECT 1 AS x) SELECT * FROM a', {}, ws);
  await sonda(
    '② CTE ANIDADA dentro de otra CTE',
    'WITH v AS (WITH i AS (SELECT 1 AS x) SELECT * FROM i) SELECT * FROM v',
    {},
    ws,
  );
  await sonda(
    '③ CTE anidada + subconsulta',
    'WITH v AS (WITH i AS (SELECT 1 AS x) SELECT * FROM (SELECT * FROM i) t) SELECT * FROM v',
    {},
    ws,
  );

  // ④ EL CASO EXACTO: el SQL que produjo el plan y la rebanada que manda la puerta.
  const { readFileSync, existsSync } = await import('node:fs');
  const RUTA = 'C:/tmp/m5-n4-plan.sql';
  if (existsSync(RUTA)) {
    const N = 'main.test';
    const f = (id: string) => `lake."${N}"."${id}"`;
    await sonda('④ EL CASO EXACTO (vista expandida)', readFileSync(RUTA, 'utf-8'), {
      bronze_order_items: f('ds_7a873e6ae6b747b3bc4d92eea8d3c30a'),
      bronze_order_payments: f('ds_ed1de710777447cc913041ad2c0efb43'),
      bronze_order_reviews: f('ds_e313ecf7caed46f6b223ba116db38120'),
      bronze_orders: f('ds_4c924bcc187a4015aeb813ad97711d00'),
      bronze_customers: f('ds_98094e4aded144db93da805edb11fed1'),
      bronze_products: f('ds_6ea01f0e97624b2eb5fee0e9c1f9af93'),
      bronze_product_category_name_translation: f('ds_4b8c53322d3147bc81223adbdddd357b'),
    }, ws);
  } else {
    console.log(`\n  ⚠️  falta ${RUTA} — corre antes scripts/dataspaces/m5-n4-diag.ts`);
  }

  console.log('\nSi ② o ③ dan 403 y ① no, el desplegado NO lleva la pila de ámbitos de');
  console.log('las CTE (M2a) — o sea: el servicio no es el código del repo.');
  console.log('═'.repeat(72));
})();
