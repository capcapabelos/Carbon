// scripts/bridge/n1-coste-n-catalogos.ts
//
// ⭐⭐ N·1 · ¿CUÁNTO CUESTA REGISTRAR N CATÁLOGOS EN UNA SESIÓN?
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/n1-coste-n-catalogos.ts
//
// ── QUÉ DECIDE ESTA MEDICIÓN ─────────────────────────────────────────────────
//
// Carbon modela `catalog.schema.table` con **`catalog` = primer segmento del
// namespace**. El mapeo canónico de la industria es otro —**`catalog` = warehouse**:
// lo dice la doc de Lakekeeper (*«los motores se conectan especificando un nombre de
// Warehouse»*) y lo confirma Databricks desde el otro lado (su endpoint Iceberg REST
// usa el parámetro `warehouse` como nombre del catálogo de UC).
//
// De las dos razones que sostienen nuestra divergencia, una NO se sostiene (mover entre
// warehouses cuesta bytes… pero a UC le pasa igual) y la otra **nunca se midió**:
//
//   ⇒ una sesión del puente registra UN catálogo (`sesiones.py`: un solo
//     `spark.sql.catalog.<n>.warehouse`). Con `catalog = warehouse`, un inquilino con
//     N catálogos necesita N registros en su sesión. ¿Cuánto cuesta eso?
//
// ── LO QUE SE MIDE, Y POR QUÉ ASÍ ────────────────────────────────────────────
//
// Registrar es poner config: es gratis y medirlo no dice nada. **Lo caro es la primera
// vez que se TOCA** cada catálogo: ahí Iceberg construye el RESTCatalog, pide
// `/v1/config`, negocia OAuth y arranca su agente de refresco. Por eso se mide:
//
//   ① el coste de los `SET`                        (la hipótesis barata)
//   ② el PRIMER toque de cada catálogo nuevo       (la hipótesis cara)  ⭐
//   ③ el toque CALIENTE del mismo catálogo         (¿se amortiza?)
//   ④ ⚠️ el catálogo ORIGINAL después de N         (¿degrada al que ya iba bien?)
//
// ④ es el control: sin él, un «cuesta poco» no distingue «barato» de «he medido otra
// cosa». Y ③ separa un coste de arranque de un impuesto por query, que son decisiones
// distintas.
//
// ⚠️ Se registran N catálogos apuntando al MISMO warehouse a propósito: aísla el coste
// de *tener N catálogos* del de *tener N warehouses distintos*, que es otra pregunta.

import { createHmac } from 'node:crypto';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const AUD = process.env.BRIDGE_JWT_AUDIENCE ?? 'carbon-bridge';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const N = Number(process.env.N_CATALOGOS ?? 8);

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok(): string {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'n1-coste', workspaceId: WS, aud: AUD, iat: a, exp: a + 1800 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}

type R = { ok: true; rows: unknown[][]; ms: number } | { ok: false; err: string; ms: number };

// ⚠️ El puente RECHAZA `wait_timeout_s > 50` (422). La primera versión mandaba 120 y
// **todas** las sentencias fallaban en validación; el script las convertía en cadena
// vacía y anunciaba «no se pudo leer la config», que suena a problema del motor. El
// motor estaba perfecto. Es la enésima vez que el instrumento miente antes que el
// sistema, y por eso ahora un fallo de HTTP se DICE con su cuerpo.
const ESPERA_S = 45;

async function ej(sql: string): Promise<R> {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok()}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: ESPERA_S }),
    signal: AbortSignal.timeout(180_000),
  });
  const ms = Date.now() - t0;
  const crudo = await r.text();
  if (!r.ok) return { ok: false, err: `HTTP ${r.status} · ${crudo.slice(0, 200)}`, ms };
  let c: any;
  try { c = JSON.parse(crudo); } catch { return { ok: false, err: 'cuerpo no-JSON', ms }; }
  if (c.status !== 'SUCCEEDED') return { ok: false, err: String(c.error ?? c.status).slice(0, 300), ms };
  return { ok: true, rows: c.result?.rows ?? [], ms };
}

// ⭐⭐ LA CLAVE VA CITADA CON BACKTICKS, Y NO ES ESTÉTICA.
//
// Medido: `SET spark.sql.catalog.x.io-impl=…` da **`INVALID_SET_SYNTAX`**, y
// `SET \`spark.sql.catalog.x.io-impl\`=…` funciona. El culpable es **el guion**: el
// parser de `SET` lo lee como resta. Afecta a `token-endpoint`, `client-id`,
// `client-secret`, `io-impl` y `X-Iceberg-Access-Delegation` — cinco de las once.
//
// Es exactamente la lección de C1 (`ident.ts`, el citador único) apareciendo en una
// superficie nueva: **el identificador se cita siempre, no «cuando hace falta»**, porque
// «cuándo hace falta» es justo lo que nadie acierta a ojo.
const CITA = (k: string) => `\`${k.replace(/`/g, '``')}\``;

/** La configuración de un catálogo Iceberg REST, tal cual la pone `sesiones.py`. */
function setsDe(nombre: string, warehouse: string, cfg: Record<string, string>): string[] {
  const p = `spark.sql.catalog.${nombre}`;
  return ([
    [p, 'org.apache.iceberg.spark.SparkCatalog'],
    [`${p}.type`, 'rest'],
    [`${p}.uri`, cfg.uri!],
    [`${p}.warehouse`, warehouse],
    [`${p}.rest.auth.type`, cfg.authType!],
    [`${p}.rest.auth.oauth2.token-endpoint`, cfg.oauth!],
    [`${p}.rest.auth.oauth2.client-id`, cfg.cid!],
    [`${p}.rest.auth.oauth2.client-secret`, cfg.csec!],
    [`${p}.rest.auth.oauth2.scope`, 'openid'],
    [`${p}.header.X-Iceberg-Access-Delegation`, 'vended-credentials'],
    [`${p}.io-impl`, 'org.apache.iceberg.aws.s3.S3FileIO'],
  ] as [string, string][]).map(([k, v]) => `SET ${CITA(k)}=${v}`);
}

async function main() {
  if (!SECRETO) { console.error('Falta BRIDGE_JWT_SECRET'); process.exit(2); }

  console.log(`\n⭐⭐ N·1 · el coste de N catálogos en una sesión   (N=${N})\n`);

  // ── 0 · de dónde salen los valores: de la sesión VIVA, no de un .env ───────
  //
  // Leerlos del entorno local sería medir MI configuración, no la del motor. La sesión
  // ya los tiene puestos; se le preguntan. (§12·19: medir con «lo que me venía bien»
  // ya costó una regresión.)
  // ⚠️ …con UNA excepción declarada: **Spark REDACTA los valores sensibles**
  // (`*********(redacted)`), así que el `client-secret` no se puede copiar de la sesión.
  // Ése —y sólo ése— sale de `.env.local`, y se COMPRUEBA que el `client-id` de ahí
  // casa con el del motor. Sin esa comprobación estaríamos midiendo otra credencial.
  const claves = ['uri', 'rest.auth.type', 'rest.auth.oauth2.token-endpoint',
    'rest.auth.oauth2.client-id'];
  const leidos: Record<string, string> = {};
  for (const k of claves) {
    const r = await ej(`SET ${CITA(`spark.sql.catalog.carbon.${k}`)}`);
    leidos[k] = r.ok && r.rows[0] ? String((r.rows[0] as unknown[])[1] ?? '') : '';
  }
  const rw = await ej('SET `spark.sql.catalog.carbon.warehouse`');
  const warehouse = rw.ok && rw.rows[0] ? String((rw.rows[0] as unknown[])[1] ?? '') : '';

  // ⚠️⚠️ Y la redacción es MÁS ANCHA de lo que parece: Spark censura también el
  // `token-endpoint` (basta que la clave contenga «token»). La primera corrida le pasó
  // a Iceberg la cadena `*********(redacted)` como URL y el motor contestó, con razón,
  // *«Token endpoint must not be relative»*. ⇒ los valores censurados se leen de la
  // FUENTE (el despliegue del puente), nunca de su eco.
  //
  //   kubectl -n spark get deploy spark-bridge -o jsonpath='{...CATALOG_OAUTH_URI...}'
  const RED = (s: string) => !s || s.includes('redacted');
  if (RED(leidos['rest.auth.oauth2.token-endpoint']!)) {
    leidos['rest.auth.oauth2.token-endpoint'] = process.env.CATALOG_OAUTH_URI ?? '';
  }
  if (RED(leidos['uri']!)) leidos['uri'] = process.env.CATALOG_URI ?? '';
  if (!leidos['rest.auth.oauth2.token-endpoint']) {
    console.error('⛔ el token-endpoint viene REDACTADO y no hay CATALOG_OAUTH_URI en el entorno.');
    console.error("   Exporta:  CATALOG_OAUTH_URI=$(kubectl -n spark get deploy spark-bridge -o jsonpath='{.spec.template.spec.containers[0].env[?(@.name==\"CATALOG_OAUTH_URI\")].value}')");
    process.exit(2);
  }

  const [cidEnv, , csecEnv] = (process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '').match(/^([^:]*):(.*)$/)
    ? [(process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '').split(':')[0], '', (process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '').slice((process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '').indexOf(':') + 1)]
    : ['', '', ''];
  const cidVivo = leidos['rest.auth.oauth2.client-id']!;
  const redactado = (s: string) => s.includes('redacted');
  if (!redactado(cidVivo) && cidEnv && cidVivo !== cidEnv) {
    console.error(`⛔ el client-id del motor (${cidVivo}) NO casa con el de .env.local (${cidEnv}).`);
    console.error('   Medir con otra credencial daría un número que no es el del sistema.');
    process.exit(2);
  }
  const cfg = {
    uri: leidos['uri']!, authType: leidos['rest.auth.type']!,
    oauth: leidos['rest.auth.oauth2.token-endpoint']!,
    cid: cidEnv || cidVivo, csec: csecEnv,
  };
  if (!cfg.csec) { console.error('⛔ falta LAKEHOUSE_CATALOG_CREDENTIAL (usa: npx dotenv -e .env.local -- …)'); process.exit(2); }
  if (!cfg.uri || !warehouse) {
    // ⚠️ Y se dice POR QUÉ. «No se pudo leer» sin el error de debajo hizo perder una
    // corrida entera creyendo que fallaba el motor cuando fallaba la petición.
    const diag = await ej('SET `spark.sql.catalog.carbon.uri`');
    console.error(`⛔ no se pudo leer la config del catálogo vivo (uri="${cfg.uri}" warehouse="${warehouse}")`);
    console.error(`   la sonda dice: ${diag.ok ? JSON.stringify(diag.rows[0]) : diag.err}`);
    process.exit(2);
  }
  console.log(`  config leída de la sesión viva · warehouse=${warehouse}\n`);

  // ── 1 · LÍNEA BASE — el catálogo original, ya caliente ────────────────────
  const base1 = await ej('SHOW NAMESPACES IN carbon');
  const base2 = await ej('SHOW NAMESPACES IN carbon');
  console.log(`  línea base · SHOW NAMESPACES IN carbon .......... ${base1.ms} ms · ${base2.ms} ms (2ª)\n`);

  // ── 2 · N catálogos: el coste de los SET, y el del PRIMER TOQUE ───────────
  console.log(`  ${'catálogo'.padEnd(10)} ${'SETs'.padStart(7)} ${'1er toque'.padStart(11)} ${'caliente'.padStart(10)}`);
  console.log(`  ${'─'.repeat(10)} ${'─'.repeat(7)} ${'─'.repeat(11)} ${'─'.repeat(10)}`);

  const primeros: number[] = [];
  const setsMs: number[] = [];
  for (let i = 1; i <= N; i++) {
    const nombre = `n1cat${i}`;
    let acumulado = 0;
    let fallo = '';
    for (const s of setsDe(nombre, warehouse, cfg)) {
      const r = await ej(s);
      acumulado += r.ms;
      if (!r.ok && !fallo) fallo = r.err;
    }
    setsMs.push(acumulado);
    if (fallo) { console.log(`  ${nombre.padEnd(10)} ⛔ ${fallo.slice(0, 60)}`); continue; }

    const t1 = await ej(`SHOW NAMESPACES IN ${nombre}`);
    const t2 = await ej(`SHOW NAMESPACES IN ${nombre}`);
    if (!t1.ok) { console.log(`  ${nombre.padEnd(10)} ${String(acumulado).padStart(5)}ms  ⛔ ${t1.err.slice(0, 55)}`); continue; }
    primeros.push(t1.ms);
    console.log(`  ${nombre.padEnd(10)} ${String(acumulado).padStart(5)}ms ${String(t1.ms).padStart(9)}ms ${String(t2.ms).padStart(8)}ms`);
  }

  // ── 3 · ⚠️ EL CONTROL — ¿degradó el catálogo que ya iba bien? ─────────────
  const tras = await ej('SHOW NAMESPACES IN carbon');
  const trasSelect = await ej('SELECT 1');

  const media = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0);
  console.log(`\n${'─'.repeat(72)}`);
  console.log(`  coste de REGISTRAR (11 SETs) ......... ${media(setsMs)} ms de media  ⇒ ${media(setsMs) < 500 ? 'despreciable' : 'NO despreciable'}`);
  console.log(`  coste del PRIMER TOQUE ............... ${media(primeros)} ms de media  (${primeros.length}/${N} vivos)`);
  console.log(`  ⚠️ control · carbon DESPUÉS de ${String(N).padStart(2)} ...... ${tras.ms} ms   (antes: ${base2.ms} ms)`);
  console.log(`  ⚠️ control · SELECT 1 después ........ ${trasSelect.ms} ms`);
  console.log(`${'─'.repeat(72)}`);

  const degrada = tras.ok && base2.ok && tras.ms > base2.ms * 2 + 200;
  console.log(degrada
    ? '  ⛔ el catálogo original DEGRADA con N registrados.\n'
    : '  ✅ el catálogo original NO degrada con N registrados.\n');
}

main().catch((e) => { console.error(e); process.exit(2); });
