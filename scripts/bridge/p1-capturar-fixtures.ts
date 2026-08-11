/**
 * ⭐⭐ P·1 · CAPTURAR LAS FIXTURES DE PLAN — para que el lector se pruebe EN FRÍO.
 *
 *   kubectl port-forward -n spark svc/spark-bridge 18080:80
 *   BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/p1-capturar-fixtures.ts
 *   … --trinquete   no reescribe: falla si el motor ya no dice lo mismo
 *
 * ── POR QUÉ SE CONGELA EL PLAN Y NO SE PIDE CADA VEZ ─────────────────────────
 *
 * El lector (P·2) es código puro: texto de plan → `HechosDelPlan`. Si sus tests
 * necesitaran el cluster encendido, no se correrían — y un test que no se corre no
 * existe. Con las fixtures, **P·2 y P·3 se hacen sin red**, que es la misma disciplina
 * que M3 se impuso («el harness corre en frío») y la que hizo posible el trinquete del
 * contrato.
 *
 * ── ⭐ SÓLO SE GUARDA LA SECCIÓN `Parsed Logical Plan`, Y NO ES UN RECORTE ────
 *
 * Dos razones, y la segunda es la que decide:
 *
 *   ① **Es lo que el lector debe usar** (§3 del approach): el parsed no resuelve
 *      nombres, así que existe aunque la tabla no exista y **no depende del inquilino**.
 *   ② **Es la única sección ESTABLE.** Las de abajo (analyzed/optimized/physical) llevan
 *      identificadores de expresión —`id#18613`— que **cambian en cada corrida**. Una
 *      fixture con esos números daría diff siempre y el trinquete no podría distinguir
 *      «el motor cambió» de «se volvió a correr».
 *
 * ⇒ La fixture queda atada al pinneo (motor + bundle) que la produjo. Si el motor
 * deriva, lo canta `c0-pinneo.ts`; si el FORMATO del plan deriva, lo canta esto.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { PLAN_CORPUS } from '../../lib/warehouse/query/plan-corpus';
import { MOTOR, BUNDLE } from '../../lib/warehouse/carbon-sql-contract';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const AUD = process.env.BRIDGE_JWT_AUDIENCE ?? 'carbon-bridge';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const DESTINO = 'lib/warehouse/query/plan-fixtures.json';
const TRINQUETE = process.argv.includes('--trinquete');

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok(): string {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'p1-fixtures', workspaceId: WS, aud: AUD, iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}

async function ej(sql: string): Promise<{ ok: boolean; txt: string; ms: number }> {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok()}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(150_000),
  });
  const ms = Date.now() - t0;
  const crudo = await r.text();
  if (!r.ok) return { ok: false, txt: `HTTP ${r.status} · ${crudo.slice(0, 200)}`, ms };
  const c: any = JSON.parse(crudo);
  if (c.status !== 'SUCCEEDED') return { ok: false, txt: String(c.error ?? c.status), ms };
  return { ok: true, txt: (c.result?.rows ?? []).map((f: any[]) => String(f[0])).join('\n'), ms };
}

/**
 * Saca la sección `== Parsed Logical Plan ==` de un EXPLAIN EXTENDED.
 *
 * ⚠️ Y neutraliza cualquier `#<n>` que se cuele: no debería haberlos en el parsed
 * —los identificadores de expresión nacen al analizar—, pero **suponerlo sería
 * exactamente lo que este repo no hace**. Si aparecen, la fixture no se vuelve inestable
 * por ello; y si aparecen MUCHOS, es señal de que se está guardando la sección
 * equivocada, que es un fallo que conviene ver y no enmascarar.
 */
function seccionParsed(explain: string): { parsed: string; ids: number } {
  const i = explain.indexOf('== Parsed Logical Plan ==');
  if (i < 0) return { parsed: '', ids: 0 };
  const resto = explain.slice(i + '== Parsed Logical Plan =='.length);
  const j = resto.indexOf('== ');
  const bruto = (j < 0 ? resto : resto.slice(0, j)).trim();
  const ids = (bruto.match(/#\d+/g) ?? []).length;
  return { parsed: bruto.replace(/#\d+/g, '#N'), ids };
}

interface Fixture { sql: string; ok: boolean; parsed?: string; error?: string }

/**
 * Normaliza el texto de un error igual que el del plan.
 *
 * ⚠️ **No es simetría gratuita: sin esto el trinquete era inútil.** Medido al correrlo
 * dos veces seguidas — el error de planificación del caso `cte-homonima-del-destino`
 * incrusta un id de expresión (`Project [1 AS id#22873]` → `id#23855`) y hacía diff en
 * cada corrida. Se normalizaba el plan y no el error: **la mitad del fichero estaba sin
 * cubrir.**
 */
const normalizar = (s: string) => s.replace(/\s+/g, ' ').replace(/#\d+/g, '#N');

async function main() {
  if (!SECRETO) { console.error('Falta BRIDGE_JWT_SECRET'); process.exit(2); }
  console.log(`\n⭐⭐ P·1 · capturando ${PLAN_CORPUS.length} planes  ·  Spark ${MOTOR.version} · bundle ${BUNDLE}\n`);

  const casos: Record<string, Fixture> = {};
  const tiempos: number[] = [];
  let conIds = 0;

  for (const c of PLAN_CORPUS) {
    const r = await ej(`EXPLAIN EXTENDED ${c.sql}`);
    tiempos.push(r.ms);

    if (!r.ok) {
      // Una sentencia rota DEBE fallar: es una fixture negativa, no un problema.
      const esperabaFallo = c.espera === null;
      casos[c.id] = { sql: c.sql, ok: false, error: normalizar(r.txt).slice(0, 200) };
      console.log(`  ${esperabaFallo ? '✅' : '⚠️ '} ${c.id.padEnd(28)} FALLA${esperabaFallo ? ' (esperado)' : ' ⚠️ NO se esperaba'} · ${r.txt.replace(/\s+/g, ' ').slice(0, 60)}`);
      continue;
    }

    const { parsed, ids } = seccionParsed(r.txt);
    if (ids > 0) conIds++;
    if (!parsed) {
      // ⭐⭐ EL TERCER DESENLACE, descubierto capturando este corpus.
      //
      // `EXPLAIN` puede **tener éxito a nivel de RPC y devolver un ERROR como texto**:
      //
      //     Error occurred during query planning:
      //     [INTERNAL_ERROR] Unexpected table relation: …
      //
      // No es una `ParseException` (la sintaxis era válida) ni es un plan. Y es el caso
      // peligroso: si el lector devolviera «sin hechos» aquí, la puerta autorizaría una
      // query que aparenta **no tocar nada** — fail-OPEN, justo lo contrario de lo que
      // este approach promete. ⇒ se guarda como fixture NEGATIVA con su motivo, y el
      // lector tendrá que rechazarla explícitamente.
      const esPlanificacion = /Error occurred during query planning|INTERNAL_ERROR|AnalysisException/i.test(r.txt);
      casos[c.id] = {
        sql: c.sql,
        ok: false,
        error: (esPlanificacion ? 'planificacion: ' : 'sin seccion parsed: ') + normalizar(r.txt).slice(0, 200),
      };
      console.log(`  ${esPlanificacion ? '🟡' : '⛔'} ${c.id.padEnd(28)} ${esPlanificacion ? 'ERROR DE PLANIFICACIÓN (no es plan ni ParseException)' : 'sin sección parsed'}`);
      console.log(`      ${r.txt.replace(/\s+/g, ' ').slice(0, 96)}`);
      continue;
    }
    casos[c.id] = { sql: c.sql, ok: true, parsed };
    const raiz = parsed.split('\n')[0]!.trim().slice(0, 62);
    const aviso = c.espera === null ? ' ⚠️ se esperaba que FALLARA' : '';
    console.log(`  ${c.espera === null ? '⚠️ ' : '✅'} ${c.id.padEnd(28)} ${raiz}${aviso}`);
  }

  const salida = JSON.stringify(
    { motor: MOTOR.version, bundle: BUNDLE, nota: 'GENERADO por p1-capturar-fixtures.ts — no editar a mano', casos },
    null, 2,
  ) + '\n';

  const capturados = Object.values(casos).filter((f) => f.ok).length;
  const negativos = Object.values(casos).filter((f) => !f.ok).length;
  const med = [...tiempos].sort((a, b) => a - b)[Math.floor(tiempos.length / 2)]!;

  console.log(`\n${'─'.repeat(76)}`);
  console.log(`  planes capturados ......... ${capturados}/${PLAN_CORPUS.length}`);
  console.log(`  fixtures negativas ........ ${negativos}`);
  // Medido al capturar: el parsed SÍ lleva ids en los ALIAS (`1 AS n#22451`). Son
  // legítimos y cambian en cada corrida, por eso se normalizan a `#N` — sin eso la
  // fixture daría diff siempre y el trinquete no valdría para nada.
  console.log(`  con ids de alias (→ #N) ... ${conIds} ✅ normalizados`);
  console.log(`  latencia del EXPLAIN ...... mediana ${med} ms`);
  console.log(`${'─'.repeat(76)}`);

  if (TRINQUETE) {
    let actual = '';
    try { actual = readFileSync(DESTINO, 'utf8'); } catch { /* no existe */ }
    if (actual !== salida) {
      console.error(`\n⛔ ${DESTINO} ya no casa con lo que el motor devuelve.`);
      console.error('   El FORMATO del plan cambió. Eso es un cambio de comportamiento del');
      console.error(`   motor: se revisa el lector y entra con un BUNDLE nuevo (hoy ${BUNDLE}).\n`);
      process.exit(1);
    }
    console.log(`\n✅ las fixtures siguen casando con el motor.\n`);
    process.exit(0);
  }

  writeFileSync(DESTINO, salida, 'utf8');
  console.log(`\n✅ escrito ${DESTINO}\n`);
}

main().catch((e) => { console.error(e); process.exit(2); });
