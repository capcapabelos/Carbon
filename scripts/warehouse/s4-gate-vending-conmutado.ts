#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ S·4 · GATE — ¿se cierra la puerta de atrás sin romper la lectura?
//
//   CARA_CREDENTIAL="$(kubectl get secret carbon-catalog-oauth-editor -n spark \
//     -o jsonpath='{.data.credential}' | base64 -d)" \
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/s4-gate-vending-conmutado.ts
//
// S·4 conmuta el vending: con política de celda, **sólo se entrega credencial a quien pasa
// por el plan**. Tiene dos mitades y las dos importan igual:
//
//   ⭐ que se CIERRE  — un cliente que leería los Parquet crudos no recibe llave;
//   ⭐ que NO se rompa — el motor de la puerta sigue recibiéndola, o no se lee nada.
//
// La segunda es la que suele olvidarse, y es la que rompe producción.
//
// ── ⚠️ LO QUE ESTE GATE **NO** PUEDE MEDIR HOY, Y SE DICE ────────────────────
// El caso «cliente externo con su propio Spark» necesita un principal que NO sea de
// servicio hablando con el catálogo, y hoy no existe ninguno: el único que se conecta es
// `lakekeeper-spark-editor`. Esa mitad está cubierta por los **16 tests de
// `scan-policy.test.ts`**, no por una medición en vivo. Cuando haya un motor de cliente,
// este gate tiene que crecer — y hasta entonces **no se puede afirmar que la puerta esté
// cerrada contra un tercero**, sólo que la lógica lo dice.
//
// ⚠️ ESCRIBE en Index: crea y borra una política `s4_gate_*`.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';

const CARA = (process.env.CARA_URI ?? 'https://app.paladio.io/api/iceberg').replace(/\/$/, '');
const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const TABLA = process.env.E3_TABLA ?? 'bronze_clientes';
const NIVEL = '\x1F';
const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

let fallos = 0;
function check(que: string, ok: boolean, detalle = ''): void {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
}

async function tokenDeMotor(): Promise<string> {
  const cred = (process.env.CARA_CREDENTIAL ?? '').trim();
  const i = cred.indexOf(':');
  if (i < 1) throw new Error('falta CARA_CREDENTIAL (ver la cabecera)');
  const r = await fetch(process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI!, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: cred.slice(0, i), client_secret: cred.slice(i + 1),
      scope: process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid',
    }),
  });
  if (!r.ok) throw new Error(`token: ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

/** `loadTable` PIDIENDO la llave — es la petición que S·4 gobierna. */
async function pideCredencial(tok: string, ns: string): Promise<{ status: number; trae: boolean; cuerpo: string }> {
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());
  const url = `${CARA}/v1/${cat}/namespaces/${encodeURIComponent(ns.split('.').join(NIVEL))}/tables/${encodeURIComponent(TABLA)}`;
  const r = await fetch(url, {
    headers: { authorization: `Bearer ${tok}`, 'x-iceberg-access-delegation': 'vended-credentials' },
  });
  const cuerpo = await r.text();
  // La llave viaja en la config de la respuesta; basta con ver si hay algo de sesión.
  const trae = /s3\.session-token|storage-credentials|s3\.access-key-id/.test(cuerpo);
  return { status: r.status, trae, cuerpo };
}

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const tok = await tokenDeMotor();
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const { rows } = await c.query(
    'select id, iceberg_namespace from datasets where workspace_id = $1 and name = $2 limit 1', [WS, TABLA]);
  const datasetId = rows[0]?.id as string | undefined;
  const ns = String(rows[0]?.iceberg_namespace ?? 'main.default');
  if (!datasetId) { console.log(`\n⛔ ${TABLA} no está en Index\n`); process.exit(1); }

  console.log(`\n⭐⭐⭐ S·4 · ¿se cierra la puerta de atrás sin romper la lectura?\n   ${TABLA} en ${ns}\n`);

  let polId: string | null = null;
  try {
    // ── ① sin política: el vending funciona como siempre ─────────────────────
    console.log('── ① sin política de celda (el 95 % del catálogo)');
    const sin = await pideCredencial(tok, ns);
    check('`loadTable` con delegación responde', sin.status === 200, `HTTP ${sin.status}`);
    check('⭐ y ENTREGA la credencial', sin.trae, sin.trae ? 'trae llave de sesión' : '⛔ sin llave: se rompió el camino normal');

    // ── ② con política: el motor de la puerta SIGUE pudiendo leer ────────────
    //
    // Es la mitad que suele olvidarse. Si esto se rompe, las tablas con política dejan de
    // leerse **por cualquiera**, y eso no es gobernar: es apagar.
    const ins = await c.query(
      `insert into policies (workspace_id, name, description, type, content, enabled)
       values ($1, $2, 'gate S·4', 'row_filter', $3, true) returning id`,
      [WS, `s4_gate_${Date.now().toString(36)}`,
       JSON.stringify({ predicate: 'cliente_id > 1000', expression: { type: 'gt', term: 'cliente_id', value: 1000 } })]);
    polId = ins.rows[0].id as string;
    await c.query(
      `insert into policy_attachments (policy_id, securable_kind, securable_id, policy_type, workspace_id)
       values ($1, 'dataset', $2, 'row_filter', $3)`, [polId, datasetId, WS]);

    console.log('\n── ② ⭐⭐ con `row_filter`, al MOTOR DE LA PUERTA se le sigue vendiendo');
    const con = await pideCredencial(tok, ns);
    check('no se le cierra la puerta al motor', con.status === 200,
      con.status === 403 ? '⛔ 403: las tablas con política dejarían de leerse por completo' : `HTTP ${con.status}`);
    check('⭐ y sigue recibiendo la llave', con.trae, con.trae ? 'trae llave' : '⛔ sin llave');

    console.log('\n── ③ ⚠️ el caso «cliente externo» NO se mide aquí');
    console.log('      no hay ningún principal que NO sea de servicio hablando con el catálogo.');
    console.log('      Esa mitad la cubren los 16 tests de `scan-policy.test.ts`, no una medición.');
  } finally {
    if (polId) {
      await c.query('delete from policy_attachments where policy_id = $1', [polId]);
      await c.query('delete from policies where id = $1', [polId]);
    }
    await c.end();
  }

  console.log('\n── VEREDICTO');
  console.log(fallos === 0
    ? '\n⭐ S·4: el vending se conmuta sin romper al motor gobernado.\n' +
      '   ⚠️ La mitad «se cierra contra un tercero» está probada en frío, no en vivo.\n'
    : `\n⛔ S·4: ${fallos} comprobación(es).\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
