// scripts/bridge/b8-gate-sesion-larga.ts
//
// ⭐⭐⭐ EL GATE DE B8 — «¿la sesión SOBREVIVE a la caducidad de su token?»
//
//   SPARK_BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/b8-gate-sesion-larga.ts \
//     <workspaceId> <namespace> <nombreLogico> [esperaSegundos]
//
// ── POR QUÉ ESTE GATE TARDA SEIS MINUTOS, Y NO PUEDE TARDAR MENOS ─────────────
//
// B8 era invisible para todos los demás gates **porque todos corrían en frío**:
// creaban la sesión y consultaban en el mismo minuto, dentro de la ventana de
// validez del token. Salían verdes mientras el editor moría a los 5 minutos.
//
// Es el principio 2 del sustrato en su forma más cara: *la sonda tiene que medir
// el mismo objeto, la misma identidad, **EL MISMO MOMENTO** y el mismo vocabulario
// que el sistema real*. Un usuario no lanza su segunda query 800 ms después de la
// primera. Este gate mide **el momento** — y por eso hay que esperar de verdad.
//
// ── LO QUE DISTINGUE, Y ES LA MITAD ÚTIL ─────────────────────────────────────
//
// Que la 2ª query funcione admite DOS explicaciones, y no valen lo mismo:
//
//   ① el **AuthManager** renovó el token en segundo plano → la sesión siguió viva;
//   ② la **auto-recuperación** del puente tiró la sesión y la rehízo.
//
// Las dos dan un resultado correcto al usuario, pero ① es el arreglo y ② es la
// red. Si el gate sólo mirase «devolvió filas», no distinguiría el sistema
// arreglado del que se cae y se levanta cada cinco minutos.
//
// ⭐⭐ **Y NO se distingue por el TIEMPO.** La primera versión de este gate usaba
// un umbral (< 3 s ⇒ caliente) y estuvo a punto de dar un veredicto falso: la 2ª
// query tardó **4.879 ms** y el gate lo llamó «en frío», cuando la sesión estaba
// viva y renovada — esos milisegundos eran la metadata Iceberg fría tras seis
// minutos, no una sesión nueva (que cuesta ≈8.000 ms). Lo que lo aclaró fue contar
// los eventos en Index: la 2ª query dejó los MISMOS dos que la 1ª, y una sesión
// nueva deja más.
//
// ⇒ Ahora se lee el contador `recreaciones_por_auth` de `/admin/pool`, ANTES y
// DESPUÉS. Un umbral de tiempo es una inferencia; esto es un hecho. Es la misma
// corrección que §12·1: no calcular el veredicto por una señal indirecta.

import { createHmac } from 'node:crypto';

const [, , WS, NS, LOGICO, ESPERA_ARG] = process.argv;
const SECRETO = (process.env.SPARK_BRIDGE_JWT_SECRET ?? '').trim();
const PUENTE = (process.env.SPARK_BRIDGE_URL ?? 'https://sql.paladio.io').replace(/\/$/, '');
/** El TTL medido del token de Keycloak es 300 s. Se espera MÁS, con margen. */
const ESPERA_S = Number(ESPERA_ARG ?? 360);

if (!WS || !NS || !LOGICO) {
  console.error('uso: npx tsx scripts/bridge/b8-gate-sesion-larga.ts <workspaceId> <namespace> <nombreLogico> [esperaSegundos]');
  process.exit(64);
}
if (!SECRETO) {
  console.error('⛔ falta SPARK_BRIDGE_JWT_SECRET. Fuente de verdad = el cluster:');
  console.error("   kubectl -n spark get secret spark-bridge-auth -o jsonpath='{.data.jwt-secret}' | base64 -d");
  process.exit(65);
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** ⚠️ Token NUEVO en cada llamada: el del PUENTE vive 120 s y este gate dura más.
 *  Reusarlo daría un 401 del puente que se leería como «B8 sigue roto». */
function token(): string {
  const ahora = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64({ sub: 'gate-b8', workspaceId: WS, aud: 'carbon-bridge', iat: ahora, exp: ahora + 300 });
  return `${head}.${body}.${createHmac('sha256', SECRETO).update(`${head}.${body}`).digest('base64url')}`;
}

interface Respuesta {
  status: string;
  elapsed_ms?: number | null;
  result?: { columns: string[]; rows: unknown[][] };
  error?: string;
}

async function consultar(sql: string): Promise<Respuesta> {
  const res = await fetch(`${PUENTE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token()}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 50 }),
  });
  if (!res.ok) return { status: `HTTP_${res.status}`, error: (await res.text()).slice(0, 300) };
  return (await res.json()) as Respuesta;
}

/** El contador de sesiones tiradas por fallo de auth. `null` si el puente no lo
 *  expone todavía — y entonces el gate lo DICE en vez de inventarse el veredicto. */
async function recreaciones(): Promise<number | null> {
  const res = await fetch(`${PUENTE}/admin/pool`, { headers: { authorization: `Bearer ${token()}` } });
  if (!res.ok) return null;
  const d = (await res.json()) as { recreaciones_por_auth?: number };
  return typeof d.recreaciones_por_auth === 'number' ? d.recreaciones_por_auth : null;
}

const SQL = `SELECT * FROM ${NS}.${LOGICO} LIMIT 5`;

async function main() {
  console.log(`puente  ${PUENTE}`);
  console.log(`espera  ${ESPERA_S} s (el token del catálogo dura 300 s)`);
  console.log(`query   ${SQL}\n`);

  // ── ① primera query: crea la sesión ────────────────────────────────────────
  const recreacionesAntes = await recreaciones();
  const a = await consultar(SQL);
  if (a.status !== 'SUCCEEDED' || !a.result?.columns?.length) {
    console.error(`⛔ la PRIMERA query ya falla — B8 ni se llega a medir: ${a.status} ${String(a.error).slice(0, 200)}`);
    process.exit(2);
  }
  console.log(`① ${a.result.columns.length} col · ${a.result.rows.length} filas · ${Math.round(a.elapsed_ms ?? 0)} ms (sesión nueva)`);

  // ── ② esperar a que el token caduque ───────────────────────────────────────
  const fin = Date.now() + ESPERA_S * 1000;
  process.stdout.write('   esperando');
  while (Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 30_000));
    process.stdout.write(`·${Math.max(0, Math.round((fin - Date.now()) / 1000))}s`);
  }
  console.log('\n');

  // ── ③ la MISMA sesión, con el token ya caducado ────────────────────────────
  const b = await consultar(SQL);
  if (b.status !== 'SUCCEEDED' || !b.result?.columns?.length) {
    console.error(`⛔ GATE EN ROJO — la sesión NO sobrevivió a su token`);
    console.error(`   ${b.status}: ${String(b.error).slice(0, 300).replace(/\n/g, ' ')}`);
    console.error(`   Ni el AuthManager renovó, ni la auto-recuperación entró.`);
    process.exit(2);
  }
  const ms = Math.round(b.elapsed_ms ?? 0);
  console.log(`② ${b.result.columns.length} col · ${b.result.rows.length} filas · ${ms} ms`);

  // ⭐ El VEREDICTO no es «funcionó»: es CUÁL de los dos mecanismos actuó — y se
  // LEE del puente, no se infiere del tiempo (ver la cabecera).
  const recreacionesDespues = await recreaciones();
  if (recreacionesAntes === null || recreacionesDespues === null) {
    console.log(`\n🏁 GATE VERDE (alcance reducido) · la sesión sobrevivió a su token`);
    console.log(`   ⚠️ Pero el puente NO expone \`recreaciones_por_auth\` en /admin/pool,`);
    console.log(`      así que NO se puede afirmar cuál de los dos mecanismos actuó.`);
    console.log(`      Un despliegue viejo del puente da esto: actualízalo y repite.`);
    return;
  }
  const recreada = recreacionesDespues > recreacionesAntes;
  console.log(`   recreaciones por auth: ${recreacionesAntes} → ${recreacionesDespues}`);

  if (!recreada) {
    console.log(`\n🏁 GATE VERDE · el AUTH MANAGER renovó en segundo plano`);
    console.log(`   La sesión NO se recreó ⇒ es el arreglo, no la red. B8 cerrado.`);
  } else {
    console.log(`\n🏁 GATE VERDE (con reserva) · respondió, pero la sesión SE RECREÓ`);
    console.log(`   Actuó la AUTO-RECUPERACIÓN, no el AuthManager: el usuario no ve un`);
    console.log(`   error, pero paga el 47× cada vez que el token expira.`);
    console.log(`   Revisar \`rest.auth.oauth2.*\` y que el JAR esté en el classpath.`);
  }
}

main().catch((e) => {
  console.error(`⛔ el gate no pudo ejecutarse: ${(e as Error).message}`);
  process.exit(70);
});
