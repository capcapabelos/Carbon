#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/c5-face-gate.ts
//
// C5 · EL GATE DE LA CARA ENTERA, extremo a extremo y con un token REAL.
// Runbook: docs/runbooks/index-catalog-rest-face.md §2 (paso ④, el canario)
//
// El gate de `c5-catalog-gate.ts` prueba la DECISIÓN llamando al autorizador.
// Éste prueba **el camino**: HTTP → token de Keycloak → traducción → decisión →
// reenvío a Lakekeeper → respuesta. Es la diferencia entre saber que la puerta
// decide bien y saber que la puerta ABRE — y es exactamente la lección del
// borrado del plano PG: *un health-check dice que el proceso vive; sólo un e2e
// que atraviese el camino dice que el camino existe.*
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/c5-face-gate.ts
//   … --base https://<carbon>            ← contra el despliegue (paso ③/④)
//
// ⭐ **Con qué credencial se corre importa.** El gate usa
// `LAKEHOUSE_CATALOG_CREDENTIAL`:
//   · con la de `lakekeeper-operator` (la de `.env.local`) se prueba el camino
//     feliz completo;
//   · con la de `lakekeeper-trino` se prueba ADEMÁS el control negativo del
//     canario — leer en el schema `test`, que no tiene grant, debe dar 403.
// El gate detecta con cuál corre y ajusta lo que espera.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { NextRequest } from 'next/server';
import { tenantPrefix } from '../../lib/governance/catalog-tenant';

// La cara vive tras un interruptor; en proceso lo encendemos nosotros. Tiene que
// pasar ANTES de importar la ruta, que lo lee al despachar. Y el registro de C2
// también: sin él, el gate probaría el camino y no la constancia — que es la
// mitad que convierte la puerta en auditoría.
process.env.ENABLE_INDEX_REST_CATALOG = 'true';
process.env.ENABLE_ACCESS_EVENTS = 'true';

const BASE = (() => {
  const i = process.argv.indexOf('--base');
  return i >= 0 ? process.argv[i + 1]!.replace(/\/$/, '') : null;
})();
const REQ = `c5-face-gate-${process.pid}`;

let pass = 0, fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

const NS_SEP = '';
const nsPath = (ns: string) => encodeURIComponent(ns.split('.').join(NS_SEP));
const tabla = (id: string) => `ds_${String(id).replace(/-/g, '')}`;

async function token(): Promise<{ jwt: string; azp: string }> {
  const uri = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI;
  const cred = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
  const sep = cred.indexOf(':');
  if (!uri || sep < 1) throw new Error('faltan LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI / _CREDENTIAL');
  const r = await fetch(uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: cred.slice(0, sep),
      client_secret: cred.slice(sep + 1),
      scope: process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid',
    }),
  });
  if (!r.ok) throw new Error(`OIDC ${r.status}: ${(await r.text()).slice(0, 160)}`);
  const { access_token } = (await r.json()) as { access_token: string };
  const payload = JSON.parse(Buffer.from(access_token.split('.')[1]!, 'base64url').toString());
  return { jwt: access_token, azp: payload.azp ?? payload.client_id ?? payload.sub };
}

async function main() {
  const { jwt, azp } = await token();
  console.log('═══ C5 · GATE DE LA CARA ICEBERG REST ═══\n');
  console.log(`   modo      : ${BASE ? `HTTP contra ${BASE}` : 'en proceso'}`);
  console.log(`   identidad : ${azp}`);
  console.log(`   request-id: ${REQ}\n`);

  // ── El terreno: qué inquilino y qué tablas ───────────────────────
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const uno = async (schema: string) => (await c.query(
    `select d.id, d.workspace_id ws, d.iceberg_namespace ns from datasets d
       join schemas s on s.id = d.schema_id
      where s.name = $1 and d.iceberg_namespace is not null limit 1`, [schema])).rows[0];
  const enDefault = await uno('default');
  const enTest = await uno('test');
  const otroWs = (await c.query(
    `select id from workspaces where id <> $1 limit 1`, [enDefault.ws])).rows[0];

  const prefix = tenantPrefix(enDefault.ws)!;
  console.log(`   inquilino : ${enDefault.ws}  →  ${prefix}\n`);

  // ── El transporte: en proceso o por HTTP ─────────────────────────
  type Respuesta = { status: number; body: string };
  let pedir: (metodo: string, segs: string[], query?: string, extra?: Record<string, string>) => Promise<Respuesta>;

  if (BASE) {
    pedir = async (metodo, segs, query = '', extra = {}) => {
      const r = await fetch(`${BASE}/api/iceberg/v1/${segs.join('/')}${query}`, {
        method: metodo,
        headers: { authorization: `Bearer ${jwt}`, 'x-request-id': REQ, ...extra },
      });
      return { status: r.status, body: await r.text() };
    };
  } else {
    const ruta = await import('../../app/api/iceberg/v1/[...path]/route');
    pedir = async (metodo, segs, query = '', extra = {}) => {
      const req = new NextRequest(`http://localhost/api/iceberg/v1/${segs.join('/')}${query}`, {
        method: metodo,
        headers: { authorization: `Bearer ${jwt}`, 'x-request-id': REQ, ...extra },
      });
      const handler = metodo === 'POST' ? ruta.POST : metodo === 'DELETE' ? ruta.DELETE : ruta.GET;
      const res = await handler(req, { params: Promise.resolve({ path: segs }) } as never);
      return { status: res.status, body: await res.text() };
    };
  }

  const json = (r: Respuesta) => { try { return JSON.parse(r.body); } catch { return null; } };

  try {
    // ── ① El saludo, y el prefijo que hace gobernable lo demás ─────
    console.log('① /v1/config declara el inquilino');
    const cfg = await pedir('GET', ['config'], `?warehouse=${prefix}`);
    const cfgJson = json(cfg);
    cfg.status === 200 && cfgJson?.overrides?.prefix === prefix
      ? ok('devuelve el prefijo que se le pidió', prefix)
      : ko('config no devolvió el prefijo', `${cfg.status} ${cfg.body.slice(0, 120)}`);
    const sinWh = await pedir('GET', ['config']);
    json(sinWh)?.overrides?.prefix === undefined
      ? ok('sin `warehouse` no inventa inquilino')
      : ko('config devolvió un prefijo que nadie pidió');

    // ── ② SHOW SCHEMAS ────────────────────────────────────────────
    console.log('\n② listNamespaces (el `SHOW SCHEMAS` del motor)');
    const ns = await pedir('GET', [prefix, 'namespaces']);
    const nsJson = json(ns);
    if (ns.status === 200 && Array.isArray(nsJson?.namespaces)) {
      const nombres = nsJson.namespaces.map((n: string[]) => n.join('.'));
      ok(`lista ${nombres.length} namespaces`, nombres.join(' · '));
      // ⭐ El catálogo destino tiene namespaces que no son de este inquilino.
      nombres.some((n: string) => n === 'bench' || n === 'datasets')
        ? ko('⭐ enseñó namespaces de fuera del inquilino')
        : ok('⭐ y NO enseña los que no son del inquilino');
    } else {
      ko('listNamespaces no pasó', `${ns.status} ${ns.body.slice(0, 160)}`);
    }

    // Trino corre con `nested-namespace-enabled`: baja por `?parent=`, y ese
    // segundo nivel es donde viven de verdad nuestras tablas (`main.default`).
    const raiz = enDefault.ns.split('.')[0]!;
    const hijos = await pedir('GET', [prefix, 'namespaces'], `?parent=${encodeURIComponent(raiz)}`);
    const hijosJson = json(hijos);
    hijos.status === 200 && (hijosJson?.namespaces ?? []).length > 0
      ? ok(`y baja al segundo nivel`, hijosJson.namespaces.map((n: string[]) => n.join('.')).join(' · '))
      : ko('el listado anidado no pasó', `${hijos.status} ${hijos.body.slice(0, 160)}`);

    // ── ③ Sin declarar inquilino ──────────────────────────────────
    console.log('\n③ La misma petición SIN prefijo');
    const sinPrefijo = await pedir('GET', ['namespaces']);
    sinPrefijo.status === 403
      ? ok('403 — sin inquilino no se sirve', json(sinPrefijo)?.error?.message?.slice(0, 70))
      : ko('debería negar sin inquilino', String(sinPrefijo.status));

    // ── ④ Listar y abrir una tabla ────────────────────────────────
    console.log('\n④ listTables y loadTable en `default`');
    const tablas = await pedir('GET', [prefix, 'namespaces', nsPath(enDefault.ns), 'tables']);
    tablas.status === 200
      ? ok('listTables pasa', `${(json(tablas)?.identifiers ?? []).length} tablas`)
      : ko('listTables no pasó', `${tablas.status} ${tablas.body.slice(0, 160)}`);

    const carga = await pedir('GET', [prefix, 'namespaces', nsPath(enDefault.ns), 'tables', tabla(enDefault.id)]);
    carga.status === 200 && typeof json(carga)?.['metadata-location'] === 'string'
      ? ok('loadTable devuelve metadata REAL de Iceberg', String(json(carga)['metadata-location']).slice(0, 60) + '…')
      : ko('loadTable no pasó', `${carga.status} ${carga.body.slice(0, 160)}`);

    // ── ⑤ El control negativo del canario ─────────────────────────
    console.log('\n⑤ La misma operación sobre el schema `test`');
    const enTestRes = await pedir('GET', [prefix, 'namespaces', nsPath(enTest.ns), 'tables', tabla(enTest.id)]);
    if (azp === 'lakekeeper-trino') {
      // ⭐ Sin esto, encender la cara sólo ha cambiado una URL.
      enTestRes.status === 403
        ? ok('⭐ 403 — `test` no tiene grant para trino', json(enTestRes)?.error?.message?.slice(0, 80))
        : ko('⭐ trino leyó un schema sin grant', String(enTestRes.status));
    } else {
      enTestRes.status === 200
        ? ok(`200 — ${azp} sí tiene grant sobre \`test\``, 'el control negativo es de trino: corre el gate con su credencial')
        : ko('el camino feliz falló en `test`', `${enTestRes.status} ${enTestRes.body.slice(0, 120)}`);
    }

    // ── ⑥ Lo que la puerta tiene que negar SIEMPRE ────────────────
    console.log('\n⑥ Las negativas que no dependen de la identidad');

    const sinToken = BASE
      ? await (async () => {
          const r = await fetch(`${BASE}/api/iceberg/v1/${prefix}/namespaces`);
          return { status: r.status, body: await r.text() };
        })()
      : await (async () => {
          const ruta = await import('../../app/api/iceberg/v1/[...path]/route');
          const req = new NextRequest(`http://localhost/api/iceberg/v1/${prefix}/namespaces`);
          const res = await ruta.GET(req, { params: Promise.resolve({ path: [prefix, 'namespaces'] }) } as never);
          return { status: res.status, body: await res.text() };
        })();
    sinToken.status === 401 ? ok('sin token: 401') : ko('sin token no dio 401', String(sinToken.status));

    const desconocida = await pedir('GET', [prefix, 'namespaces', nsPath(enDefault.ns), 'tables', 'clientes']);
    desconocida.status === 403
      ? ok('una tabla que no sabemos traducir: 403')
      : ko('no negó una tabla desconocida', String(desconocida.status));

    const noGobernada = await pedir('GET', [prefix, 'namespaces', nsPath(enDefault.ns), 'tables', tabla(enDefault.id), 'metrics']);
    noGobernada.status === 404
      ? ok('una operación que no gobernamos: 404, no un túnel')
      : ko('reenvió una operación no gobernada', String(noGobernada.status));

    if (otroWs) {
      const ajeno = tenantPrefix(otroWs.id)!;
      const cruzado = await pedir('GET', [ajeno, 'namespaces', nsPath(enDefault.ns), 'tables', tabla(enDefault.id)]);
      cruzado.status === 403
        ? ok('⭐ la tabla de un inquilino bajo el prefijo de otro: 403')
        : ko('coló una tabla cruzando inquilinos', String(cruzado.status));
      const anotado = await c.query(
        `select 1 from access_events where request_id = $1 and denied_reason like 'cross-tenant:%'`, [REQ]);
      anotado.rowCount
        ? ok('   …y queda anotado como `cross-tenant`')
        : ko('   el intento cruzado no dejó rastro');
    }

    // ── ⑦ Y que quede constancia ──────────────────────────────────
    console.log('\n⑦ El registro de C2');
    const ev = await c.query(
      `select outcome, count(*)::int n from access_events
        where request_id = $1 and surface = 'iceberg-rest' group by 1`, [REQ]);
    if (ev.rowCount === 0) {
      console.log('   ℹ️  sin eventos: `ENABLE_ACCESS_EVENTS` está apagado en el entorno que sirvió.');
      console.log(`      (la auditoría de la decisión se prueba en c5-catalog-gate; aquí el request-id es ${REQ})`);
    } else {
      ok(`quedan ${ev.rows.map((r: any) => `${r.n} ${r.outcome}`).join(' · ')}`);
      ev.rows.some((r: any) => r.outcome === 'denied')
        ? ok('⭐ incluidos los intentos DENEGADOS, con su razón')
        : ko('los denegados no se registraron');
    }
  } finally {
    await c.query(`delete from access_events where request_id = $1`, [REQ]).catch(() => {});
    await c.end();
  }

  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
