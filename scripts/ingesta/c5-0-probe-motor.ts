// scripts/ingesta/c5-0-probe-motor.ts
//
// ⭐ C·5·0 · ¿EL MOTOR YA PUEDE HABLAR JDBC?
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   npx dotenv -e .env.local -- npx tsx scripts/ingesta/c5-0-probe-motor.ts
//
// ── QUÉ MIDE, Y POR QUÉ EXISTE ───────────────────────────────────────────────
//
// El 08-16 C·5 quedó bloqueado por una sola línea medida:
//
//     CREATE TEMPORARY VIEW … USING jdbc OPTIONS (…, driver 'org.postgresql.Driver')
//       → FAILED: java.lang.ClassNotFoundException: org.postgresql.Driver
//
// El bloqueo NUNCA fue el CTAS: era que el motor no podía hablar con PostgreSQL.
// La imagen `spark-k8s:4.1.2-carbon1` mete el driver y el proveedor de Carbon.
// Esta sonda comprueba que **la JVM del motor los carga** — no que el fichero esté
// en el disco, que es otra cosa y ya se vio con `ls`.
//
// ── ⚠️ EL CONTROL NEGATIVO NO ES ADORNO ──────────────────────────────────────
//
// `java_method('java.lang.Class','forName', …)` podría fallar por veinte motivos
// que no son «la clase no está» (la función deshabilitada, el ANSI mode, un error
// de sintaxis). Si la sonda sólo comprobara las clases buenas, un entorno donde
// TODO falla se leería igual que uno donde todo falta, y un entorno donde
// `java_method` devuelve cualquier cosa se leería como éxito.
//
// ⇒ La sonda 3 pide una clase **que no existe** y EXIGE que falle con
// `ClassNotFoundException`. Sólo entonces los verdes de arriba significan algo.
//
// ── ALCANCE, dicho para que el verde no se lea de más ─────────────────────────
//
// Esto prueba el CLASSPATH del motor. **No** prueba que el SPI de Spark descubra
// al proveedor de Carbon (eso sólo lo demuestra una lectura JDBC real con
// `carbon.connection`, y es el gate de C·5), ni prueba nada sobre la credencial.

import { createHmac } from 'node:crypto';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
// ⚠️ El nombre canónico es el que lee la cara (`lib/compute/engines/spark.ts`).
// `BRIDGE_JWT_SECRET` se acepta por compatibilidad con los gates de la serie B.
const SECRETO = process.env.SPARK_BRIDGE_JWT_SECRET ?? process.env.BRIDGE_JWT_SECRET ?? '';
const AUD = process.env.BRIDGE_JWT_AUDIENCE ?? 'carbon-bridge';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';

const DRIVER = 'org.postgresql.Driver';
const PROVEEDOR = 'io.paladio.spark.jdbc.CarbonJdbcConnectionProvider';
const FANTASMA = 'io.paladio.spark.jdbc.NoExisteEstaClase';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(): string {
  const ahora = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'c5-0-probe-motor', workspaceId: WS, aud: AUD, iat: ahora, exp: ahora + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}

type Res = { ok: true; filas: unknown[][] } | { ok: false; err: string };

async function ejecutar(sql: string): Promise<Res> {
  try {
    const res = await fetch(`${BASE}/v1/statements`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token()}` },
      // ⚠️ El puente topa `wait_timeout_s` en 50 y responde 422 — que NO es un
      // fallo del motor. Medido: con 60 las cuatro sondas daban NO_MEDIDO.
      body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) return { ok: false, err: `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}` };
    const c: any = await res.json();
    // ⚠️ El error se guarda ENTERO (sólo se recorta al imprimir). Medido: con un
    // corte de 500, Spark envuelve el `ClassNotFoundException` en un
    // `SparkException` con la traza de la tarea delante y la causa quedaba fuera
    // ⇒ el control negativo daba NO_MEDIDO por culpa del recorte, no del motor.
    if (c.status === 'FAILED') return { ok: false, err: String(c.error ?? '') };
    if (c.status !== 'SUCCEEDED') return { ok: false, err: `estado no terminal: ${c.status}` };
    return { ok: true, filas: c.result?.rows ?? [] };
  } catch (e) {
    return { ok: false, err: (e as Error).message };
  }
}

const cargar = (clase: string) =>
  ejecutar(`SELECT java_method('java.lang.Class', 'forName', '${clase}') AS clase`);

// ⚠️ Veredicto ENUMERADO: cada sonda declara sus salidas válidas y cualquier otra
// cosa es NO_MEDIDO. «No apareció la palabra mala» no es un aprobado.
type V = 'OK' | 'NO' | 'NO_MEDIDO';
const actas: { sonda: string; v: V; det: string }[] = [];
function anota(sonda: string, v: V, det: string) {
  actas.push({ sonda, v, det });
  const icono = v === 'OK' ? '✅' : v === 'NO' ? '⛔' : '⚠️';
  console.log(`${icono} ${sonda.padEnd(38)} ${det.replace(/\s+/g, ' ').slice(0, 180)}`);
}

async function main() {
  if (!SECRETO) {
    console.error('Falta SPARK_BRIDGE_JWT_SECRET (usa: npx dotenv -e .env.local -- …)');
    process.exit(2);
  }
  console.log('='.repeat(78));
  console.log(`C·5·0 · ¿el motor ya habla JDBC?   ${BASE}   ws=${WS}`);
  console.log('='.repeat(78));

  // ① CONTROL POSITIVO. Sin esto, cualquier fallo posterior es ambiguo: no se
  //    sabría si falta la clase o si el camino hasta el motor está roto.
  const s1 = await ejecutar('SELECT 1 AS uno');
  if (s1.ok && String(s1.filas[0]?.[0]) === '1') anota('① el motor contesta', 'OK', 'SELECT 1 → 1');
  else anota('① el motor contesta', 'NO_MEDIDO', s1.ok ? JSON.stringify(s1.filas) : s1.err);

  // ② LAS CLASES QUE TIENEN QUE ESTAR.
  for (const [n, clase] of [['② driver de PostgreSQL', DRIVER], ['③ proveedor de Carbon', PROVEEDOR]] as const) {
    const r = await cargar(clase);
    if (r.ok) anota(n, 'OK', `carga · ${String(r.filas[0]?.[0] ?? '')}`);
    else if (/ClassNotFoundException/.test(r.err)) anota(n, 'NO', `NO está en el classpath — ${r.err}`);
    else anota(n, 'NO_MEDIDO', r.err);
  }

  // ③ EL CONTROL NEGATIVO — el que hace que lo de arriba signifique algo.
  //
  // ⚠️ NO se busca `ClassNotFoundException` a secas, y el motivo se midió: el puente
  // **recorta el CENTRO** de la traza (`…[664 caracteres omitidos]…`) y la causa cae
  // justo ahí. Buscar la palabra daba NO_MEDIDO con el motor perfectamente sano — el
  // recorte del transporte leyéndose como un fallo del motor.
  //
  // ⇒ Lo que discrimina es el CONTRASTE: la misma consulta, cambiando sólo el nombre
  // de la clase, tiene que dar el resultado opuesto. `Class.forName` fallando bajo
  // `java_method` sale siempre como `InvocationTargetException` (la reflexión envuelve
  // la causa), así que ése es el marcador que sí sobrevive al recorte.
  const rn = await cargar(FANTASMA);
  if (!rn.ok && /(ClassNotFoundException|InvocationTargetException)/.test(rn.err)) {
    anota('④ control negativo', 'OK', 'una clase inexistente SÍ falla ⇒ la sonda distingue');
  } else if (rn.ok) {
    anota('④ control negativo', 'NO', `⛔⛔ una clase que no existe «cargó»: la sonda NO mide nada — ${JSON.stringify(rn.filas[0])}`);
  } else {
    anota('④ control negativo', 'NO_MEDIDO', `falló por otro motivo: ${rn.err}`);
  }

  console.log('='.repeat(78));
  const negativoBueno = actas.find(a => a.sonda.startsWith('④'))?.v === 'OK';
  const todoOk = actas.every(a => a.v === 'OK');
  if (todoOk) {
    console.log('🏁 VERDE · el motor carga el driver y el proveedor. El bloqueante de C·5 CAYÓ.');
    console.log('   ⚠️ Alcance: esto es el CLASSPATH. El SPI y la credencial los prueba el gate de C·5.');
  } else if (!negativoBueno) {
    console.log('⚠️ SIN VEREDICTO · el control negativo no distingue ⇒ ningún verde de arriba vale.');
  } else {
    console.log('⛔ ROJO · ver las sondas marcadas arriba.');
  }
  process.exit(todoOk ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(2); });
