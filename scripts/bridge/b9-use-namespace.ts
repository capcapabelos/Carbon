// scripts/bridge/b9-use-namespace.ts
//
// ⭐ B9 · ¿PUEDE `USE` SUSTITUIR AL PRÓLOGO DE CTEs?
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/b9-use-namespace.ts
//
// ── LA PREGUNTA ──────────────────────────────────────────────────────────────
//
// `duck-plan.ts` antepone un prólogo de CTEs para que Spark resuelva un nombre
// pelado:  `WITH \`diets\` AS (SELECT * FROM main.default.\`diets\`) SELECT … FROM diets`
//
// Ese prólogo es la causa DIRECTA de tres de los seis fallos de dialecto de la
// semana (`WITH … CREATE TABLE` → ParseException · el ancla `^` que no lo veía ·
// el CTE homónimo capturando el destino de un DELETE).
//
// Existe porque `sesiones.py` fija `spark.sql.defaultCatalog` pero **no fija
// namespace**, así que `FROM diets` da `UnresolvedRelation`. La hipótesis es que un
// `USE <ns>` al crear la sesión lo resolvería sin tocar el texto de la query.
//
// ── LO QUE HAY QUE PROBAR, Y NO ES SÓLO QUE `USE` FUNCIONE ───────────────────
//
// El puente reutiliza **sesiones calientes** (LRU 8 por inquilino). Que `USE`
// funcione dentro de una petición no vale de nada si la siguiente petición cae en
// una sesión sin ese estado. ⇒ la sonda que decide es la **4**: el `USE` y la
// lectura van en PETICIONES HTTP DISTINTAS.
//
// ⚠️ Y con su CONTROL NEGATIVO delante (sonda 2): si el nombre pelado resolviera
// YA, la premisa del prólogo sería falsa por otro motivo y habría que mirar otra
// cosa. Una sonda sin negativo no mide, confirma.
//
// ⚠️ MUTA ESTADO COMPARTIDO: `USE` cambia el namespace de una sesión que el
// inquilino comparte. La sonda 0 lo lee y la sonda 7 lo restaura.

import { createHmac } from 'node:crypto';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const AUD = process.env.BRIDGE_JWT_AUDIENCE ?? 'carbon-bridge';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(): string {
  const ahora = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'b9-use-namespace', workspaceId: WS, aud: AUD, iat: ahora, exp: ahora + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}

type Res = { ok: true; cols: string[]; rows: unknown[][] } | { ok: false; err: string };

async function ejecutar(sql: string): Promise<Res> {
  const res = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token()}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) return { ok: false, err: `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}` };
  const c: any = await res.json();
  if (c.status === 'FAILED') return { ok: false, err: String(c.error ?? '').slice(0, 400) };
  if (c.status !== 'SUCCEEDED') return { ok: false, err: `estado no terminal: ${c.status}` };
  return { ok: true, cols: c.result?.columns ?? [], rows: c.result?.rows ?? [] };
}

const linea = (n: string, r: Res) =>
  r.ok
    ? `  ✅ ${n}\n     cols=[${r.cols.join(', ')}] filas=${r.rows.length} ${r.rows[0] ? JSON.stringify(r.rows[0]).slice(0, 160) : ''}`
    : `  ⛔ ${n}\n     ${r.err.replace(/\s+/g, ' ').slice(0, 300)}`;

async function main() {
  if (!SECRETO) { console.error('Falta BRIDGE_JWT_SECRET'); process.exit(2); }
  console.log(`\n⭐ B9 · ¿puede USE sustituir al prólogo de CTEs?   ws=${WS}\n`);

  // ── 0 · estado inicial de la sesión ───────────────────────────────────────
  const s0 = await ejecutar('SELECT current_catalog() AS cat, current_schema() AS sch');
  console.log(linea('0 · estado inicial de la sesión', s0));
  const nsOriginal = s0.ok && s0.rows[0] ? String((s0.rows[0] as unknown[])[1] ?? '') : '';

  // ── 0·bis · APARCAR la sesión fuera de `main.default` ─────────────────────
  //
  // ⚠️ Sin esto el gate NO ES IDEMPOTENTE, y se midió: en la 2ª corrida el control
  // negativo «pasó» porque la sesión conservaba el namespace que le puso la 1ª. Eso
  // es prueba de que persiste —buena noticia— pero deja la sonda sin negativo, y una
  // sonda sin negativo confirma en vez de medir. Se aparca en otro namespace para que
  // el nombre pelado NO pueda resolver por estado heredado.
  const sNs = await ejecutar('SHOW NAMESPACES IN main');
  const otros = sNs.ok
    ? sNs.rows.map(r => String((r as unknown[])[0])).filter(n => n !== 'main.default')
    : [];
  console.log(linea('0·bis · namespaces bajo `main`', sNs));
  if (otros.length > 0) {
    const p = await ejecutar(`USE ${otros[0]}`);
    console.log(linea(`0·bis · sesión aparcada en ${otros[0]} (para que el negativo sea real)`, p));
  } else {
    console.log('  ⚠️  0·bis · no hay otro namespace donde aparcar — el control negativo\n' +
                '            sólo es válido en una sesión FRÍA.');
  }

  // ── 1 · descubrir una tabla REAL (no suponer que `diets` existe) ──────────
  const s1 = await ejecutar('SHOW TABLES IN main.default');
  console.log(linea('1 · tablas en main.default', s1));
  if (!s1.ok || s1.rows.length === 0) {
    console.error('\n⛔ Sin tabla con la que sondear. Se para: sin sujeto no hay medición.\n');
    process.exit(1);
  }
  // SHOW TABLES → (namespace, tableName, isTemporary)
  const tabla = String((s1.rows[0] as unknown[])[1]);
  console.log(`\n  → sujeto de la sonda: \`${tabla}\`\n`);

  // ── 2 · CONTROL NEGATIVO · nombre pelado SIN USE ──────────────────────────
  const s2 = await ejecutar(`SELECT * FROM \`${tabla}\` LIMIT 1`);
  console.log(linea('2 · CONTROL NEGATIVO — nombre pelado sin USE (debe FALLAR)', s2));
  if (s2.ok) {
    console.log('\n⚠️  El control negativo PASÓ: el nombre pelado ya resuelve.');
    console.log('    ⇒ la premisa del prólogo de CTEs es falsa por otro motivo. Hallazgo, no éxito.\n');
  }

  // ── 3 · el USE ────────────────────────────────────────────────────────────
  const s3 = await ejecutar('USE main.default');
  console.log(linea('3 · USE main.default', s3));

  // ── 4 · ⭐ LA SONDA QUE DECIDE · petición HTTP DISTINTA ───────────────────
  const s4 = await ejecutar('SELECT current_catalog() AS cat, current_schema() AS sch');
  console.log(linea('4 · ¿PERSISTE el namespace en la sesión pooled? (otra petición)', s4));

  // ── 5 · la hipótesis ──────────────────────────────────────────────────────
  const s5 = await ejecutar(`SELECT * FROM \`${tabla}\` LIMIT 1`);
  console.log(linea('5 · ⭐ nombre pelado DESPUÉS del USE', s5));

  // ── 6 · no-regresión: la FQN completa sigue funcionando ───────────────────
  const s6 = await ejecutar(`SELECT * FROM main.default.\`${tabla}\` LIMIT 1`);
  console.log(linea('6 · no-regresión — la FQN completa sigue resolviendo', s6));

  // ── 7 · restaurar ─────────────────────────────────────────────────────────
  if (nsOriginal && nsOriginal !== 'default') {
    const s7 = await ejecutar(`USE ${nsOriginal}`);
    console.log(linea(`7 · restaurado el namespace original (${nsOriginal})`, s7));
  } else {
    console.log(`  ·  7 · namespace original = "${nsOriginal}" — nada que restaurar`);
  }

  // ── VEREDICTO ─────────────────────────────────────────────────────────────
  // ⚠️ La 1ª versión comparaba contra `'default'` y declaraba «no persiste» sobre una
  // sesión que SÍ persistía: `current_schema()` devuelve el namespace ENTERO
  // (`main.default`), no su última hoja. El instrumento falló antes de acertar — y no
  // se detectó razonando, sino mirando el valor que imprimió al lado del veredicto.
  const nsTrasUse = s4.ok ? String((s4.rows[0] as unknown[])?.[1] ?? '') : '';
  const persiste = nsTrasUse === 'main.default';
  const veredicto = !s2.ok && s3.ok && persiste && s5.ok;
  console.log(`\n${'─'.repeat(74)}`);
  console.log(`  control negativo falla ....... ${!s2.ok ? 'SÍ ✅' : 'NO ⚠️'}`);
  console.log(`  USE aceptado ................. ${s3.ok ? 'SÍ ✅' : 'NO ⛔'}`);
  console.log(`  persiste entre peticiones .... ${persiste ? 'SÍ ✅' : 'NO ⛔'}  (current_schema="${nsTrasUse}")`);
  console.log(`  pelado resuelve tras USE ..... ${s5.ok ? 'SÍ ✅' : 'NO ⛔'}`);
  console.log(`  FQN sigue resolviendo ........ ${s6.ok ? 'SÍ ✅' : 'NO ⛔'}`);
  console.log(`${'─'.repeat(74)}`);
  console.log(veredicto
    ? '  ⭐ HIPÓTESIS CONFIRMADA — `USE` por sesión sustituye al prólogo para\n     tablas del namespace por defecto.\n'
    : '  ⛔ HIPÓTESIS NO CONFIRMADA — el prólogo no se puede retirar por esta vía.\n');
  process.exit(veredicto ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
