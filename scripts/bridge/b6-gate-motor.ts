// scripts/bridge/b6-gate-motor.ts
//
// ⭐⭐ EL GATE QUE FALTABA — «¿qué motor sirve el editor EN ESTE DESPLIEGUE?»
//
//   npx tsx scripts/bridge/b6-gate-motor.ts https://app.paladio.io
//
// ── POR QUÉ EXISTE ────────────────────────────────────────────────────────────
//
// El 2026-08-10 el puente llevaba días vivo, con 8/8 contra el dominio público, y
// el editor seguía sirviendo DuckDB. No había error que mirar: una lectura servida
// por el motor equivocado devuelve filas correctas. El síntoma de «Spark no está
// cableado aquí» y el de «todo va bien» eran EL MISMO byte.
//
// La causa era trivial —`SPARK_BRIDGE_*` existía en Production y no en Preview, que
// es donde se probaba— y costó tres deploys, un revert de `vercel.json` y una
// sesión entera, porque **no había forma de preguntarlo**. Este gate es esa forma.
//
// ── LAS REGLAS DEL SUSTRATO, APLICADAS ────────────────────────────────────────
//
//  §12·1 · No se calcula por AUSENCIA. No basta con que no aparezca «duckdb»: se
//          EXIGE `lectura === 'spark'` y se enumera qué se esperaba.
//  §12·3 · Todo negativo lleva su positivo al lado. Se comprueba que la lectura ES
//          Spark **y** que la escritura SIGUE en DuckDB — porque un gate que sólo
//          verifica que DuckDB no lee aprobaría un despliegue sin ningún motor.
//  §12·4 · El formato de salida es parte del gate: el cuerpo del fallo se imprime
//          entero, no truncado.
//  §12·8 · Declarado ≠ efectivo. Por eso se pregunta al DESPLIEGUE, no al repo.

const base = (process.argv[2] ?? '').replace(/\/$/, '');
const clave = (process.env.SPARK_BRIDGE_JWT_SECRET ?? '').trim();

if (!base) {
  console.error('uso: npx tsx scripts/bridge/b6-gate-motor.ts <origen>');
  console.error('     p.ej. https://app.paladio.io');
  process.exit(64);
}
if (!clave) {
  // ⚠️ Ruidoso a propósito: sin la llave el endpoint responde 401, y un 401 leído
  // como «el motor no está» sería exactamente el error que este gate previene.
  console.error('⛔ falta SPARK_BRIDGE_JWT_SECRET en el entorno — es la llave de `x-diag-key`.');
  // ⛔ NO con `vercel env pull`: en Production estas dos son de tipo **sensitive**
  // y la CLI las escribe VACÍAS (`KEY=""`) sin avisar. La fuente de verdad es el
  // cluster, que es contra quien valida el puente:
  //   kubectl -n spark get secret spark-bridge-auth -o jsonpath='{.data.jwt-secret}' | base64 -d
  console.error('   kubectl -n spark get secret spark-bridge-auth -o jsonpath=\'{.data.jwt-secret}\' | base64 -d');
  process.exit(65);
}

interface Diag {
  seleccion: { lectura: string; escritura: string };
  motores: { engine: string; available: boolean; sql: boolean; write: boolean; unavailableReason: string | null }[];
  disponiblesParaSql: string[];
  env: Record<string, unknown>;
}

// ⭐ Los deploys de PREVIEW van detrás de Vercel SSO (`ssoProtection:
// all_except_custom_domains`), así que un gate sin esta cabecera sólo puede medir
// el dominio de producción — y medir sólo producción fue justamente lo que dejó
// pasar días con Preview mal cableado. El secreto se genera una vez en
// Settings → Deployment Protection → Protection Bypass for Automation.
const bypass = (process.env.VERCEL_AUTOMATION_BYPASS_SECRET ?? '').trim();

// `main()` y no top-level await: `tsx` compila estos scripts a CJS y el
// await de nivel superior no existe ahí (falla en TRANSFORM, no en ejecución).
async function main() {
const url = `${base}/api/diag/motor`;
const res = await fetch(url, {
  headers: {
    'x-diag-key': clave,
    ...(bypass ? { 'x-vercel-protection-bypass': bypass } : {}),
  },
});

// Un 302 a `vercel.com/sso-api` NO es un fallo del motor: es que el gate no puede
// entrar. Se nombra, porque leído como «no disponible» manda a arreglar el motor.
if (res.status === 302 || res.status === 307) {
  console.error(`⛔ ${url} devolvió ${res.status} → ${res.headers.get('location')?.slice(0, 60)}`);
  console.error('   Es la protección de despliegue de Vercel, no el motor.');
  console.error('   Exporta VERCEL_AUTOMATION_BYPASS_SECRET y repite.');
  process.exit(66);
}

if (!res.ok) {
  const cuerpo = await res.text();
  console.error(`⛔ ${url} respondió ${res.status}`);
  // ⭐ El 404 tiene DOS causas y sólo una es «no desplegado». La otra costó la
  // sesión entera, así que se nombra aquí en vez de dejarla deducir.
  if (res.status === 404) {
    console.error('   Un 404 aquí significa UNA de dos cosas, y NO son distinguibles por el código:');
    console.error('     (a) la ruta no está en este despliegue, o');
    console.error('     (b) `auth.protect()` de Clerk la bloqueó ⇒ falta `/api/diag(.*)`');
    console.error('         en `isPublicRoute` de proxy.ts. Comprobar ESO primero.');
  }
  // §12·4 · el formato de salida es parte del gate — pero la regla es «no destruir
  // la parte útil», NO «imprimirlo todo». Un cuerpo JSON va entero porque cada
  // campo dice algo; la página 404 de Next son 8 KB de HTML donde lo único con
  // información es el <title>. Volcarla ahoga el mensaje que sí importa.
  const tipo = res.headers.get('content-type') ?? '';
  if (tipo.includes('json')) {
    console.error(cuerpo);
  } else {
    const titulo = /<title>([^<]*)<\/title>/.exec(cuerpo)?.[1];
    console.error(`   cuerpo: ${tipo || 'sin content-type'}, ${cuerpo.length} bytes` + (titulo ? ` · <title>${titulo}</title>` : ''));
  }
  process.exit(1);
}

const d = (await res.json()) as Diag;
const { lectura, escritura } = d.seleccion;

console.log(`origen    ${base}`);
console.log(`lectura   ${lectura}`);
console.log(`escritura ${escritura}`);
console.log(`sql-aptos ${d.disponiblesParaSql.join(', ') || '(ninguno)'}`);

const fallos: string[] = [];

// POSITIVO — lo que TIENE que pasar.
if (lectura !== 'spark') {
  fallos.push(`la lectura la sirve "${lectura}", y tiene que ser "spark"`);
  const spark = d.motores.find((m) => m.engine === 'spark');
  if (spark?.unavailableReason) fallos.push(`  motivo del motor: ${spark.unavailableReason}`);
}

// NEGATIVO CON SU POSITIVO — DuckDB no lee, pero SIGUE escribiendo (§12·3). El
// brazo de escritura del puente es B4; el día que exista, esta línea cambia AQUÍ.
if (escritura !== 'duckdb') {
  fallos.push(`la escritura la sirve "${escritura}", y hasta B4 tiene que ser "duckdb"`);
}

if (fallos.length) {
  console.error('\n⛔ GATE EN ROJO');
  for (const f of fallos) console.error(`   ${f}`);
  process.exit(2);
}

console.log('\n🏁 GATE VERDE — la lectura es de Spark y la escritura sigue en DuckDB.');
}

main().catch((e) => {
  // Un fallo de RED no es un veredicto sobre el motor, y confundirlos manda a
  // depurar el sitio equivocado. Código propio (§12·1).
  console.error(`⛔ el gate no pudo ejecutarse: ${(e as Error).message}`);
  process.exit(70);
});

// Módulo, no script global: sin un `export`, sus `const`/`function` de nivel superior
// son GLOBALES y chocan con las de cualquier otro script suelto (`Cannot redeclare` /
// `Duplicate function implementation`), que es un error que aparece en un fichero ajeno.
export {};
