// scripts/bridge/p0-gate-plan-motor.ts
//
// ⭐⭐ P·0 · GATE PREVIO DE LA OPCIÓN **C** — «que parsee el motor».
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/p0-gate-plan-motor.ts
//
// ── QUÉ SE DECIDE AQUÍ ───────────────────────────────────────────────────────
//
// La opción C es la de Databricks: no parsear el SQL en el plano de control, sino
// **pedirle el plan al motor** y leer de él lo que la puerta necesita (verbo, destino,
// relaciones). Antes de escribir un approach sobre eso hay que contestar cuatro
// preguntas, y tres pueden matarla:
//
//   ⛔ ① ¿`EXPLAIN` funciona sobre nuestros verbos de ESCRITURA? En Spark, un
//        `spark.sql("UPDATE …")` **ejecuta**; si `EXPLAIN` no cubre el DML, C no puede
//        autorizar antes de ejecutar, que es su único trabajo.
//   ⛔ ② ¿`EXPLAIN` de un DML tiene EFECTOS? Si borra o actualiza mientras «sólo
//        planifica», C es peor que el problema.
//   ⛔ ③ ¿lo que devuelve es EXTRAÍBLE, o es texto otra vez? Un plan es texto
//        generado por máquina —mucho más regular que el SQL de un usuario— pero
//        si hay que sacarlo con regex, C no elimina el problema: lo mueve.
//   ⚠️ ④ ¿cuánto CUESTA? C mete un viaje de red **antes** de autorizar, en cada query.
//
// ── EL CONTROL NEGATIVO ES LO QUE HACE ÚTIL A ② ──────────────────────────────
//
// No basta con que `EXPLAIN UPDATE` no dé error. Hay que mirar el ESTADO: filas y
// snapshot antes y después. Es la regla de la casa —«no basta con que el comando no
// falle, hay que mirar el RESULTADO»— y aquí decide una arquitectura.

import { createHmac } from 'node:crypto';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const AUD = process.env.BRIDGE_JWT_AUDIENCE ?? 'carbon-bridge';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const NS = 'main.default';
const T = `${NS}.\`c3_corpus_num\``;

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok(): string {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'p0-gate-plan', workspaceId: WS, aud: AUD, iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}

type R = { ok: true; rows: unknown[][]; ms: number } | { ok: false; err: string; ms: number };

async function ej(sql: string): Promise<R> {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok()}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(150_000),
  });
  const ms = Date.now() - t0;
  const crudo = await r.text();
  if (!r.ok) return { ok: false, err: `HTTP ${r.status} · ${crudo.slice(0, 160)}`, ms };
  let c: any;
  try { c = JSON.parse(crudo); } catch { return { ok: false, err: 'cuerpo no-JSON', ms }; }
  if (c.status !== 'SUCCEEDED') return { ok: false, err: String(c.error ?? c.status).slice(0, 300), ms };
  return { ok: true, rows: c.result?.rows ?? [], ms };
}

/** Estado observable de la tabla: filas + suma + snapshot ACTUAL (`.refs`, no el más
 *  reciente) y el id **como texto**, que es la trampa de 64 bits ya medida. */
async function estado(): Promise<string> {
  const f = await ej(`SELECT count(*), coalesce(sum(i),0) FROM ${T}`);
  const s = await ej(`SELECT CAST(snapshot_id AS STRING) FROM ${NS}.\`c3_corpus_num\`.refs WHERE name='main'`);
  const filas = f.ok ? JSON.stringify(f.rows[0]) : '?';
  const snap = s.ok && s.rows[0] ? String((s.rows[0] as unknown[])[0]) : '?';
  return `${filas} @${snap}`;
}

const planTexto = (r: R) => (r.ok ? r.rows.map((f) => String((f as unknown[])[0])).join('\n') : '');

async function main() {
  if (!SECRETO) { console.error('Falta BRIDGE_JWT_SECRET'); process.exit(2); }
  console.log('\n⭐⭐ P·0 · ¿puede el PLAN DEL MOTOR sustituir al parser? (opción C)\n');

  await ej(`DELETE FROM ${T}`);
  await ej(`INSERT INTO ${T} VALUES (1,10,1000,1.50),(2,20,2000,2.50),(3,NULL,NULL,NULL)`);

  // ── ① y ② · ¿EXPLAIN cubre los verbos, y SIN efectos? ─────────────────────
  console.log('  ── ① ¿cubre los verbos?   ② ¿sin EFECTOS? ─────────────────────────\n');
  const VERBOS: Array<{ n: string; sql: string }> = [
    { n: 'SELECT', sql: `SELECT * FROM ${T} WHERE id = 1` },
    { n: 'UPDATE', sql: `UPDATE ${T} SET i = 999 WHERE id = 1` },
    { n: 'DELETE', sql: `DELETE FROM ${T} WHERE id = 1` },
    { n: 'MERGE', sql: `MERGE INTO ${T} AS t USING (SELECT 1 AS id, 5 AS i) AS s ON t.id = s.id WHEN MATCHED THEN UPDATE SET t.i = s.i` },
    { n: 'CREATE TABLE AS', sql: `CREATE TABLE ${NS}.\`p0_no_debe_existir\` AS SELECT * FROM ${T}` },
    { n: 'INSERT', sql: `INSERT INTO ${T} VALUES (9,9,9,9.0)` },
  ];

  const planes = new Map<string, string>();
  let cubiertos = 0;
  let conEfecto = 0;
  for (const v of VERBOS) {
    const antes = await estado();
    const r = await ej(`EXPLAIN EXTENDED ${v.sql}`);
    const despues = await estado();
    const intacto = antes === despues;
    if (r.ok) { cubiertos++; planes.set(v.n, planTexto(r)); }
    if (!intacto) conEfecto++;
    console.log(`   ${r.ok ? '✅' : '⛔'} EXPLAIN ${v.n.padEnd(16)} ${r.ok ? `plan de ${planTexto(r).length} chars` : r.err.replace(/\s+/g, ' ').slice(0, 70)}`);
    console.log(`      ${intacto ? '✅ sin efectos' : '⛔⛔ MUTÓ'}   ${antes}  →  ${despues}`);
  }
  // ¿el CTAS creó la tabla de verdad?
  const fantasma = await ej(`SELECT count(*) FROM ${NS}.\`p0_no_debe_existir\``);
  console.log(`\n   ${fantasma.ok ? '⛔⛔ el CTAS CREÓ la tabla' : '✅ el CTAS no creó nada'}  (${fantasma.ok ? 'existe' : 'no existe'})`);

  // ── ③ · ¿es EXTRAÍBLE lo que devuelve? ────────────────────────────────────
  console.log('\n  ── ③ ¿se puede SACAR el dato de gobernanza del plan? ───────────────\n');
  const muestra = planes.get('UPDATE') ?? planes.get('SELECT') ?? '';
  const lineas = muestra.split('\n').filter((l) => /Relation|RelationV2|Table|Project|Update|Delete|Merge/i.test(l));
  console.log('   primeras líneas reconocibles del plan de un UPDATE:');
  for (const l of lineas.slice(0, 8)) console.log(`     │ ${l.trim().slice(0, 110)}`);
  const veRelacion = /RelationV2|Relation\s*\[/i.test(muestra);
  const veTabla = /c3_corpus_num/.test(muestra);
  const veVerbo = /Update|Replace|Delete|Merge/i.test(muestra);
  console.log(`\n   ¿se ve la RELACIÓN resuelta? ${veRelacion ? 'SÍ ✅' : 'NO ⛔'}`);
  console.log(`   ¿se ve el NOMBRE de la tabla? ${veTabla ? 'SÍ ✅' : 'NO ⛔'}`);
  console.log(`   ¿se ve el VERBO?              ${veVerbo ? 'SÍ ✅' : 'NO ⛔'}`);
  console.log('   ⚠️ pero sigue siendo TEXTO: extraerlo es regex sobre el plan, no sobre el SQL.');

  // ── ④ · la pregunta CORRECTA, y la 1ª versión la hizo mal ─────────────────
  //
  // Preguntaba «¿falla EXPLAIN con un nombre inexistente?» y salió que NO — y marcó
  // rojo. Pero **eso no es lo que hace falta**: quien decide qué existe y de quién es
  // no es Spark, es **Index**, y debe seguir siéndolo. Lo que C necesita del motor es
  // otra cosa: que el plan **NOMBRE lo que la query referencia**, exista o no. Y que
  // el SQL ROTO sí falle, porque validar la sintaxis sí es trabajo del parser.
  //
  // (Quinta vez en la jornada que una aserción mía da rojo sobre un sistema sano.)
  console.log('\n  ── ④ ¿nombra las referencias? ¿y falla con sintaxis rota? ──────────\n');
  const malo = await ej(`EXPLAIN EXTENDED SELECT * FROM ${NS}.\`no_existe_jamas\``);
  const nombraInexistente = malo.ok && planTexto(malo).includes('no_existe_jamas');
  const roto = await ej('EXPLAIN EXTENDED SELEC * FRM x');
  const tvf = await ej(`EXPLAIN EXTENDED SELECT * FROM read_parquet('s3://x/y')`);
  const distingueTvf = tvf.ok && /UnresolvedTableValuedFunction/.test(planTexto(tvf));
  console.log(`   ${nombraInexistente ? '✅' : '⛔'} nombra una tabla que NO existe (Index decidirá)`);
  console.log(`   ${!roto.ok ? '✅' : '⛔'} el SQL sintácticamente roto SÍ falla (${!roto.ok ? (roto.err.match(/\[([A-Z0-9_.]+)\]/)?.[1] ?? '') : 'no falló'})`);
  console.log(`   ${distingueTvf ? '✅' : '⛔'} distingue una FUNCIÓN DE TABLA de una tabla (el vector H5, nativo)`);

  // ── ⑤ · el COSTE ──────────────────────────────────────────────────────────
  console.log('\n  ── ⑤ ¿cuánto cuesta el viaje extra? ────────────────────────────────\n');
  const tExp: number[] = [];
  const tReal: number[] = [];
  for (let k = 0; k < 3; k++) {
    tExp.push((await ej(`EXPLAIN EXTENDED SELECT * FROM ${T} WHERE id = 1`)).ms);
    tReal.push((await ej(`SELECT * FROM ${T} WHERE id = 1`)).ms);
  }
  const med = (a: number[]) => Math.round(a.sort((x, y) => x - y)[Math.floor(a.length / 2)]!);
  console.log(`   EXPLAIN  mediana ${med(tExp)} ms   ·   query real mediana ${med(tReal)} ms`);
  console.log(`   ⇒ C añade ~${med(tExp)} ms A CADA QUERY, antes de autorizar.`);

  // ── limpieza y veredicto ──────────────────────────────────────────────────
  await ej(`DELETE FROM ${T}`);
  await ej(`INSERT INTO ${T} VALUES (1,10,1000,1.50),(2,20,2000,2.50),(3,NULL,NULL,NULL)`);

  const ok = cubiertos === VERBOS.length && conEfecto === 0 && !fantasma.ok
    && veTabla && veVerbo && nombraInexistente && !roto.ok && distingueTvf;
  console.log(`\n${'─'.repeat(78)}`);
  console.log(`  ① EXPLAIN cubre los ${VERBOS.length} verbos ...... ${cubiertos}/${VERBOS.length} ${cubiertos === VERBOS.length ? '✅' : '⛔'}`);
  console.log(`  ② sin efectos secundarios ............ ${conEfecto === 0 && !fantasma.ok ? 'SÍ ✅' : 'NO ⛔⛔'}`);
  console.log(`  ③ el dato se ve en el plan ........... ${veTabla && veVerbo ? 'SÍ ✅ (pero como TEXTO)' : 'NO ⛔'}`);
  console.log(`  ④ nombra · falla si roto · ve TVF .... ${nombraInexistente && !roto.ok && distingueTvf ? 'SÍ ✅' : 'NO ⛔'}`);
  console.log(`  ⑤ coste por query .................... ~${med(tExp)} ms  ⚠️ SIEMPRE, antes de autorizar`);
  console.log(`${'─'.repeat(78)}`);
  console.log(ok
    ? '  🏁 C es VIABLE — se puede escribir su approach.\n'
    : '  ⛔ C tiene un bloqueante. Ver arriba cuál.\n');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
