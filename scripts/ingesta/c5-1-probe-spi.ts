// scripts/ingesta/c5-1-probe-spi.ts
//
// ⭐⭐⭐ C·5·1 · ¿LLAMA SPARK A NUESTRO PROVEEDOR, Y LE PASA LAS OPCIONES `carbon.*`?
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   npx dotenv -e .env.local -- npx tsx scripts/ingesta/c5-1-probe-spi.ts
//
// ── QUÉ DECIDE ESTA SONDA ────────────────────────────────────────────────────
//
// C·5·0 probó que las clases CARGAN. Eso no dice nada sobre si Spark las USA: el SPI
// `JdbcConnectionProvider` se descubre por `META-INF/services`, y entre «el jar está en
// el classpath» y «Spark instancia el proveedor y le pasa MIS opciones» hay dos cosas
// que pueden fallar en silencio —que el servicio no se registre, y que Spark filtre las
// opciones desconocidas antes de dárselas—.
//
// Si cualquiera de las dos falla, **todo el diseño de C·5 se cae**: la credencial
// tendría que volver al texto del SQL, violando el invariante de C·3.
//
// ── ⭐⭐ EL TRUCO: SE MIDE SIN NINGÚN POSTGRES ───────────────────────────────
//
// El proveedor exige `carbon.face.token` y **lanza antes de conectar** si falta. Así que
// se le manda una sentencia con `carbon.connection` y SIN token, contra una `url`
// deliberadamente muerta:
//
//   · si vuelve NUESTRO mensaje  ⇒ Spark lo instanció y le pasó las opciones ✅
//   · si vuelve un error de red  ⇒ el proveedor ni se enteró: Spark usó el suyo ⛔
//
// Eso evita tener que exponer un Postgres al clúster sólo para saber si el cableado
// existe — y separa el fallo del CABLEADO del fallo de la CONEXIÓN, que es la distinción
// que un gate de punta a punta no sabría hacer.
//
// ── ⚠️ Y EL CONTROL NEGATIVO ES LA OTRA MITAD DEL CONTRATO ──────────────────
//
// `canHandle` sólo debe decir que sí cuando están nuestras opciones: el SPI es **global
// al proceso**, así que un proveedor que responda a todo secuestraría cualquier conexión
// JDBC ajena. La sonda 2 manda la MISMA sentencia sin `carbon.connection` y exige que
// NUESTRO mensaje **no** aparezca. Sin ella, la sonda 1 verde sería compatible con un
// plugin que se ha apropiado de todo el JDBC del clúster.

import { createHmac } from 'node:crypto';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.SPARK_BRIDGE_JWT_SECRET ?? process.env.BRIDGE_JWT_SECRET ?? '';
const AUD = process.env.BRIDGE_JWT_AUDIENCE ?? 'carbon-bridge';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';

/** ⚠️ Una `url` que NO puede conectar, a propósito: si el proveedor está bien cableado,
 *  la ejecución muere ANTES de usarla. Que sea inalcanzable es lo que hace que un falso
 *  positivo sea imposible — no hay ningún Postgres que pudiera contestar. */
const URL_MUERTA = 'jdbc:postgresql://127.0.0.1:1/no_existe';

/** El texto que SÓLO puede haber escrito nuestro proveedor. */
const HUELLA = 'carbon.face.token';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(): string {
  const ahora = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'c5-1-probe-spi', workspaceId: WS, aud: AUD, iat: ahora, exp: ahora + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}

type Res = { ok: true } | { ok: false; err: string };

async function ejecutar(sql: string): Promise<Res> {
  try {
    const res = await fetch(`${BASE}/v1/statements`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token()}` },
      // ⚠️ El puente topa `wait_timeout_s` en 50 y responde 422 — que no es un fallo del motor.
      body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) return { ok: false, err: `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}` };
    const c: any = await res.json();
    // ⚠️ El error va ENTERO: el puente recorta el centro de la traza y una causa raíz
    // buscada sobre un recorte da «no medido» con el motor sano (lección de C·5·0).
    if (c.status === 'FAILED') return { ok: false, err: String(c.error ?? '') };
    if (c.status !== 'SUCCEEDED') return { ok: false, err: `estado no terminal: ${c.status}` };
    return { ok: true };
  } catch (e) {
    return { ok: false, err: (e as Error).message };
  }
}

/**
 * El nombre con el que nuestro proveedor se identifica (`CarbonJdbcConnectionProvider.name`).
 *
 * ⛔⛔ **Y hace falta SIEMPRE**, que es el hallazgo de esta sonda. Que `canHandle` sea
 * selectivo NO basta: el proveedor **básico** de Spark responde a todo, así que en cuanto
 * el nuestro dice que sí hay **DOS**, y Spark no elige — aborta con
 * *«more than one connection provider was found»*. Se desempata por nombre.
 */
const NOMBRE_PROVEEDOR = 'carbon';

/** La vista sobre JDBC. `conNuestrasOpciones` es lo ÚNICO que cambia entre las dos sondas. */
function vista(nombre: string, conNuestrasOpciones: boolean, desempatar = true): string {
  const nuestras = conNuestrasOpciones
    ? `,\n  \`carbon.connection\` 'sonda_c5',\n  \`carbon.face.url\` 'http://127.0.0.1:1',\n` +
      `  \`carbon.workspace\` '${WS}'` +
      (desempatar ? `,\n  connectionProvider '${NOMBRE_PROVEEDOR}'` : '')
    : '';
  // ⛔ Nótese lo que NO hay aquí y no habrá nunca: `password`. Ése es el invariante.
  return (
    `CREATE OR REPLACE TEMPORARY VIEW ${nombre} USING jdbc OPTIONS (\n` +
    `  url '${URL_MUERTA}',\n  dbtable 'public.nada',\n  driver 'org.postgresql.Driver'${nuestras}\n)`
  );
}

type V = 'OK' | 'NO' | 'NO_MEDIDO';
const actas: { sonda: string; v: V; det: string }[] = [];
function anota(sonda: string, v: V, det: string) {
  actas.push({ sonda, v, det });
  console.log(`${v === 'OK' ? '✅' : v === 'NO' ? '⛔' : '⚠️'} ${sonda.padEnd(34)} ${det.replace(/\s+/g, ' ').slice(0, 190)}`);
}

async function main() {
  if (!SECRETO) { console.error('Falta SPARK_BRIDGE_JWT_SECRET (usa: npx dotenv -e .env.local -- …)'); process.exit(2); }
  console.log('='.repeat(78));
  console.log(`C·5·1 · ¿usa Spark el proveedor de Carbon?   ${BASE}`);
  console.log('='.repeat(78));

  // ① CONTROL POSITIVO del camino, para que un fallo posterior no sea ambiguo.
  const s0 = await ejecutar('SELECT 1');
  anota('① el motor contesta', s0.ok ? 'OK' : 'NO_MEDIDO', s0.ok ? 'SELECT 1' : s0.err);

  // ②·a ⭐⭐ SIN DESEMPATE — se mide a propósito, porque es la trampa.
  //
  // Este caso NO es un fallo del cableado: es la prueba de que Spark **sí** descubrió
  // nuestro proveedor. Si no lo hubiera descubierto sólo habría uno y no habría empate.
  // Se deja medido para que nadie vuelva a leer este error como «el plugin no está».
  const sAmb = await ejecutar(vista('c5_spi_amb', true, false));
  if (!sAmb.ok && /more than one connection provider/i.test(sAmb.err)) {
    anota('②·a el empate, medido', 'OK', 'sin `connectionProvider` hay DOS ⇒ prueba de que Spark SÍ descubrió el nuestro');
  } else if (!sAmb.ok && sAmb.err.includes(HUELLA)) {
    // Spark dejó de exigir el desempate: bien, pero el comentario de arriba ya no aplica.
    anota('②·a el empate, medido', 'OK', 'ya no hay empate — este Spark elige solo');
  } else {
    anota('②·a el empate, medido', 'NO_MEDIDO', sAmb.ok ? 'la vista se creó contra una url muerta' : sAmb.err.slice(0, 200));
  }

  // ②·b ¿NOS LLAMA, Y CON NUESTRAS OPCIONES?
  const s1 = await ejecutar(vista('c5_spi_con', true));
  if (s1.ok) {
    // ⚠️ Un éxito aquí NO es una buena noticia: la `url` está muerta, así que nadie
    // debería poder resolver el esquema. Éxito = la sonda no está midiendo lo que cree.
    anota('②·b el proveedor es NUESTRO', 'NO_MEDIDO', 'la vista se creó contra una url muerta ⇒ la sonda no mide lo que cree');
  } else if (s1.err.includes(HUELLA)) {
    anota('②·b el proveedor es NUESTRO', 'OK', `Spark lo instanció y le pasó las opciones · exigió «${HUELLA}»`);
  } else {
    anota('②·b el proveedor es NUESTRO', 'NO', `Spark NO lo usó — falló por otro sitio: ${s1.err.slice(0, 220)}`);
  }

  // ③ CONTROL NEGATIVO · sin nuestra marca, `canHandle` tiene que decir que NO.
  const s2 = await ejecutar(vista('c5_spi_sin', false));
  if (s2.ok) {
    anota('③ no secuestra lo ajeno', 'NO_MEDIDO', 'la vista se creó contra una url muerta ⇒ la sonda no mide lo que cree');
  } else if (s2.err.includes(HUELLA)) {
    anota('③ no secuestra lo ajeno', 'NO', '⛔⛔ contestó a una conexión SIN nuestra marca: el plugin se apropió de todo el JDBC del proceso');
  } else {
    anota('③ no secuestra lo ajeno', 'OK', 'sin la marca falla por la red, no por nosotros ⇒ `canHandle` discrimina');
  }

  console.log('='.repeat(78));
  const todoOk = actas.every(a => a.v === 'OK');
  if (todoOk) {
    console.log('🏁 VERDE · el cableado del SPI existe y discrimina.');
    console.log('   ⇒ La credencial puede viajar FUERA del texto del SQL: el invariante de C·3 se sostiene en C·5.');
    console.log('   ⚠️ Alcance: esto es el CABLEADO. Que la cara entregue la credencial y que la copia');
    console.log('      escriba filas es el gate de C·5, y necesita un Postgres alcanzable desde el clúster.');
  } else {
    console.log('⛔ Ver las sondas marcadas. Si ② es NO, la credencial no puede salir del SQL y C·5 hay que replantearlo.');
  }
  process.exit(todoOk ? 0 : 1);
}

main().catch(e => { console.error(e); process.exit(2); });
