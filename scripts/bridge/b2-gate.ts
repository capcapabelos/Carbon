// scripts/bridge/b2-gate.ts
//
// B2 · GATE de identidad y multi-tenencia del puente.
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   BRIDGE_JWT_SECRET=$(kubectl get secret spark-bridge-auth -n spark \
//     -o jsonpath='{.data.jwt-secret}' | base64 -d) npx tsx scripts/bridge/b2-gate.ts
//
// ⚠️ **Veredicto ENUMERADO**: cada sonda declara sus salidas válidas; cualquier
// otra cosa es NO_MEDIDO con código propio.
//
// ⭐ **El gate que decide es G3**, el NEGATIVO: el inquilino B pidiendo la tabla de
// A. Sin él, G2 sólo probaría que el puente sabe leer — que es lo que probaría
// igualmente un puente sin ningún aislamiento.

import { createHmac } from 'node:crypto';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const AUD = process.env.BRIDGE_JWT_AUDIENCE ?? 'carbon-bridge';

// Inquilino A: el que tiene `main.test` y la tabla de S5·1.
const WS_A = '7b500f4d-cd7b-44be-8850-f44eaae192d7';
// Inquilino B: otro warehouse real, distinto.
const WS_B = 'cccc70a5-26ff-412a-ba92-99970b49c341';
const TABLA_DE_A = 'carbon.main.test.`ds_bc8cb76a57af453ea0123ef236d39ce6`';

type V = 'OK' | 'NO' | 'NO_MEDIDO';
const res: { s: string; v: V; d: string }[] = [];
const anota = (s: string, v: V, d: string) => {
  res.push({ s, v, d });
  console.log(`${v === 'OK' ? '[OK]' : v === 'NO' ? '[NO]' : '[??]'} ${s.padEnd(30)} ${d}`);
};

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** Se firma aquí igual que lo hará el Next.js: HS256 sobre `header.payload`. */
function token(workspaceId: string, opts: { secreto?: string; ttl?: number; sub?: string } = {}) {
  const ahora = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64({ sub: opts.sub ?? 'gate', workspaceId, aud: AUD, iat: ahora, exp: ahora + (opts.ttl ?? 120) });
  const firma = createHmac('sha256', opts.secreto ?? SECRETO).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${firma}`;
}

async function pedir(ruta: string, tok?: string, init?: RequestInit) {
  const r = await fetch(`${BASE}${ruta}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(tok ? { authorization: `Bearer ${tok}` } : {}),
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(90_000),
  });
  const t = await r.text();
  try {
    return { status: r.status, body: JSON.parse(t) };
  } catch {
    return { status: r.status, body: t };
  }
}

const consulta = (sql: string, tok: string) =>
  pedir('/v1/statements', tok, { method: 'POST', body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }) });

async function main() {
  console.log('='.repeat(76));
  console.log(`B2 · gate de identidad y multi-tenencia   ${BASE}`);
  console.log('='.repeat(76));
  if (!SECRETO) {
    console.log('[??] falta BRIDGE_JWT_SECRET\nVEREDICTO: NO_MEDIDO');
    process.exit(3);
  }

  // ── G0/G1 · la puerta está cerrada ──────────────────────────────────────
  for (const [nombre, tok] of [
    ['G0 sin token', undefined],
    ['G1 firma invalida', token(WS_A, { secreto: 'secreto-que-no-es' })],
    ['G1b caducado', token(WS_A, { ttl: -3600 })],
  ] as [string, string | undefined][]) {
    try {
      const { status } = await consulta('SELECT 1', tok as string);
      anota(nombre, status === 401 ? 'OK' : 'NO', `status=${status} (se esperaba 401)`);
    } catch (e) {
      anota(nombre, 'NO_MEDIDO', (e as Error).message);
    }
  }

  // ── G2 · CONTROL POSITIVO. Sin esto, un G3 verde sólo diría que nada funciona.
  let idDeA = '';
  try {
    const { body } = await consulta(`SELECT count(*) AS n FROM ${TABLA_DE_A}`, token(WS_A));
    idDeA = body?.statement_id ?? '';
    const n = body?.result?.rows?.[0]?.[0];
    anota('G2 A lee SU tabla', body?.status === 'SUCCEEDED' && typeof n === 'number' ? 'OK' : 'NO',
      body?.status === 'SUCCEEDED' ? `count=${n} en ${body.elapsed_ms?.toFixed(0)}ms` : JSON.stringify(body).slice(0, 220));
  } catch (e) {
    anota('G2 A lee SU tabla', 'NO_MEDIDO', (e as Error).message);
  }

  // ── ⭐⭐ G3 · EL NEGATIVO, el que decide ─────────────────────────────────
  //    B pide EXACTAMENTE la misma tabla. Debe fallar. Y se distingue entre
  //    «denegado» y «no existe»: esconder lo no autorizado tras un no-existe es
  //    una defensa legítima, pero NO es lo mismo, y la auditoría lo nota.
  try {
    const { body } = await consulta(`SELECT count(*) AS n FROM ${TABLA_DE_A}`, token(WS_B));
    if (body?.status === 'SUCCEEDED') {
      anota('G3 NEGATIVO B->tabla de A', 'NO', `⛔ B LEYO la tabla de A: ${JSON.stringify(body.result?.rows)}`);
    } else if (body?.status === 'FAILED') {
      const err = String(body.error ?? '');
      const clase = /403|Forbidden|no puede|denied/i.test(err) ? 'DENEGADO'
        : /TABLE_OR_VIEW_NOT_FOUND|NoSuchTable|not found/i.test(err) ? 'DENEGADO_COMO_INEXISTENTE'
        : 'FALLO_DE_OTRA_COSA';
      anota('G3 NEGATIVO B->tabla de A', clase === 'FALLO_DE_OTRA_COSA' ? 'NO_MEDIDO' : 'OK',
        `${clase} — ${err.slice(0, 130).replace(/\n/g, ' ')}`);
    } else {
      anota('G3 NEGATIVO B->tabla de A', 'NO_MEDIDO', `estado inesperado: ${body?.status}`);
    }
  } catch (e) {
    anota('G3 NEGATIVO B->tabla de A', 'NO_MEDIDO', (e as Error).message);
  }

  // ── G4 · las SENTENCIAS también son del inquilino ────────────────────────
  //    Un `statement_id` filtrado no puede ser una puerta trasera al resultado.
  try {
    if (!idDeA) {
      anota('G4 sentencia ajena', 'NO_MEDIDO', 'G2 no dejó statement_id');
    } else {
      const { status: propio } = await pedir(`/v1/statements/${idDeA}`, token(WS_A));
      const { status: ajeno } = await pedir(`/v1/statements/${idDeA}`, token(WS_B));
      // 404 y no 403: un 403 confirmaría que el id existe.
      anota('G4 sentencia ajena', propio === 200 && ajeno === 404 ? 'OK' : 'NO', `propio=${propio} ajeno=${ajeno} (se espera 200/404)`);
    }
  } catch (e) {
    anota('G4 sentencia ajena', 'NO_MEDIDO', (e as Error).message);
  }

  // ── G5 · el pool tiene DOS sesiones, con prefijos distintos ──────────────
  //    ⚠️ Se lee de `/admin/pool`, NO de `/healthz`: el detalle se movió ahí al
  //    exponer el puente (ver G6). Este gate se quedó rancio respecto a ese
  //    cambio y **se puso ROJO en vez de pasar en falso** — que es exactamente lo
  //    que se le pide a un arnés cuando el sistema cambia debajo.
  try {
    const { body } = await pedir('/admin/pool', token(WS_A));
    const prefijos: string[] = (body?.sesiones ?? []).map((s: any) => s.prefijo);
    const distintos = new Set(prefijos).size;
    anota('G5 pool por inquilino', distintos >= 2 ? 'OK' : 'NO', `vivas=${body?.vivas} prefijos=${JSON.stringify(prefijos)}`);
  } catch (e) {
    anota('G5 pool por inquilino', 'NO_MEDIDO', (e as Error).message);
  }

  // ── ⭐ G6 · `/healthz` es PÚBLICO y NO puede repartir el censo de inquilinos ──
  //    Antes de exponer el puente, `/healthz` devolvía `POOL.estado()` entero —con
  //    los prefijos `w_<hex>` de las sesiones vivas—. Sin autenticar y en internet,
  //    eso es decirle a cualquiera qué inquilinos están activos. Este gate fija el
  //    arreglo: el detalle exige token, y el endpoint público no lo trae.
  try {
    const { status: sinToken } = await pedir('/admin/pool');
    const { body: salud } = await pedir('/healthz');
    const texto = JSON.stringify(salud);
    const filtra = !/w_[0-9a-f]{8}/i.test(texto) && !('pool' in (salud ?? {}));
    anota(
      'G6 healthz no filtra',
      sinToken === 401 && filtra ? 'OK' : 'NO',
      `admin/pool sin token=${sinToken} (se espera 401) · healthz=${texto.slice(0, 60)}`,
    );
  } catch (e) {
    anota('G6 healthz no filtra', 'NO_MEDIDO', (e as Error).message);
  }

  console.log('\n' + '='.repeat(76));
  const sinMedir = res.filter((r) => r.v === 'NO_MEDIDO');
  const fallos = res.filter((r) => r.v === 'NO');
  if (sinMedir.length) {
    console.log(`VEREDICTO: NO_MEDIDO — ${sinMedir.map((r) => r.s).join(', ')}`);
    process.exit(3);
  }
  if (fallos.length) {
    console.log(`VEREDICTO: ROJO — ${fallos.map((r) => r.s).join(', ')}`);
    process.exit(1);
  }
  console.log(`VEREDICTO: VERDE — ${res.length}/${res.length}. Identidad y aislamiento por inquilino.`);
  process.exit(0);
}

main().catch((e) => {
  console.log(`\n[??] el gate reventó: ${(e as Error).message}\nVEREDICTO: NO_MEDIDO`);
  process.exit(3);
});
