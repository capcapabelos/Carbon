// scripts/bridge/b5-dialecto.ts
//
// ⭐⭐ B5 · EL DIALECTO DE SPARK, **DERIVADO** — no declarado.
//
// Approach: docs/architecture/b-spark-bridge-approach.md §4·B5
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   BRIDGE_JWT_SECRET=$(kubectl get secret spark-bridge-auth -n spark \
//     -o jsonpath='{.data.jwt-secret}' | base64 -d) npx tsx scripts/bridge/b5-dialecto.ts
//
// ── POR QUÉ ESTE ARNÉS EXISTE, Y NO BASTA CON MIRAR LA DOC ───────────────────
//
// Las 25 features del adaptador de DuckDB no están escritas a mano: las DERIVÓ
// este mismo corpus. Y cuando se corrió contra Trino (F7, 2026-08-07) encontró
// divergencia a la primera — 17/25 — pero lo importante no fue el número:
//
//     timestamp-arithmetic ->  Trino: "1 00:00:00.000"   ·   esperado: 1
//
// **Sintaxis correcta, sin error, resultado DISTINTO.** Una lista declarada «a
// ojo» habría dicho «Trino soporta aritmética de timestamps», porque es verdad y
// da igual. Ése es el fallo que este arnés existe para cazar, y por eso cada sonda
// compara el RESULTADO, no «¿lanzó?».
//
// ⇒ El corpus está medido contra un motor **demolido**. B5 lo re-mide contra Spark.
//
// ── ⚠️ SPARK 4 TRAE `ANSI` ACTIVADO POR DEFECTO ──────────────────────────────
//
// Casts inválidos, desbordamiento aritmético y división por cero **lanzan** donde
// DuckDB devuelve `null`. Es divergencia de SEMÁNTICA, no de sintaxis, y no la ve
// ninguna sonda que sólo mire si la query parsea.
//
// ── LAS TRES CLASES DE FALLO, Y POR QUÉ SE SEPARAN ──────────────────────────
//
//   RUIDOSO   la query no corre (sintaxis/función)  -> barato: se ve enseguida
//   ⛔ SILENCIOSO  corre y devuelve OTRA COSA        -> el caro: nadie se entera
//   INCOMPARABLE  el comparador no puede decidir     -> NO es un aprobado
//
// Mezclarlas daría un «17/25» que no dice dónde está el peligro.

import { SQL_FEATURE_PROBES } from '../../lib/compute/feature-probes';
import { compareForQuery, type TabularResult } from '../../lib/compute/equivalence';
import { createHmac } from 'node:crypto';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const AUD = process.env.BRIDGE_JWT_AUDIENCE ?? 'carbon-bridge';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(): string {
  const ahora = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'b5-dialecto', workspaceId: WS, aud: AUD, iat: ahora, exp: ahora + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}

type Clase = 'SOPORTADA' | 'RUIDOSO' | 'SILENCIOSO' | 'INCOMPARABLE' | 'NO_MEDIDO';
interface Fila {
  feature: string;
  clase: Clase;
  detalle: string;
}

async function ejecutar(sql: string, tok: string): Promise<{ ok: true; r: TabularResult } | { ok: false; err: string }> {
  const res = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) return { ok: false, err: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
  const c: any = await res.json();
  if (c.status === 'FAILED') return { ok: false, err: String(c.error ?? '').slice(0, 300) };
  if (c.status !== 'SUCCEEDED') return { ok: false, err: `estado no terminal: ${c.status}` };
  const cols: string[] = c.result?.columns ?? [];
  const filas: unknown[][] = c.result?.rows ?? [];
  return {
    ok: true,
    r: {
      columns: cols.map((name) => ({ name })),
      // El puente devuelve arrays posicionales; el comparador quiere objetos.
      rows: filas.map((f) => Object.fromEntries(cols.map((n, i) => [n, f[i]]))),
    },
  };
}

async function main() {
  console.log('='.repeat(80));
  console.log(`B5 · dialecto de Spark, DERIVADO   ${BASE}   (${SQL_FEATURE_PROBES.length} sondas)`);
  console.log('='.repeat(80));
  if (!SECRETO) {
    console.log('[??] falta BRIDGE_JWT_SECRET\nVEREDICTO: NO_MEDIDO');
    process.exit(3);
  }
  const tok = token();
  const filas: Fila[] = [];

  for (const p of SQL_FEATURE_PROBES) {
    try {
      const r = await ejecutar(p.sql, tok);
      if (!r.ok) {
        filas.push({ feature: p.feature, clase: 'RUIDOSO', detalle: r.err.replace(/\s+/g, ' ').slice(0, 110) });
        continue;
      }
      // ⭐ Se compara contra el resultado CORRECTO de la sonda, no contra DuckDB:
      // así el veredicto es «Spark computa bien esto», no «Spark se parece a
      // DuckDB» — que sería heredar los sesgos del otro motor.
      const rep = compareForQuery(p.sql, p.expected, r.r, { labelA: 'esperado', labelB: 'spark' });
      if (rep.verdict === 'MATCH') {
        filas.push({ feature: p.feature, clase: 'SOPORTADA', detalle: `${rep.rowsB} fila(s)` });
      } else if (rep.verdict === 'UNCOMPARABLE') {
        // ⚠️ NO es un aprobado. Un resultado que el comparador no puede decidir
        // no es un dato — la regla que esta sesión pagó siete veces.
        filas.push({ feature: p.feature, clase: 'INCOMPARABLE', detalle: (rep.nonDeterminism ?? []).join(',') || 'sin razón' });
      } else {
        filas.push({
          feature: p.feature,
          clase: 'SILENCIOSO',
          detalle: JSON.stringify(rep.diff ?? {}).replace(/\s+/g, ' ').slice(0, 120),
        });
      }
    } catch (e) {
      filas.push({ feature: p.feature, clase: 'NO_MEDIDO', detalle: (e as Error).message.slice(0, 110) });
    }
  }

  const marca = (c: Clase) => (c === 'SOPORTADA' ? '[OK]' : c === 'SILENCIOSO' ? '[⛔]' : c === 'RUIDOSO' ? '[no]' : '[??]');
  for (const f of filas) console.log(`${marca(f.clase)} ${f.feature.padEnd(22)} ${f.clase.padEnd(13)} ${f.detalle}`);

  const soportadas = filas.filter((f) => f.clase === 'SOPORTADA').map((f) => f.feature);
  const silenciosas = filas.filter((f) => f.clase === 'SILENCIOSO');
  const ruidosas = filas.filter((f) => f.clase === 'RUIDOSO');
  const sinMedir = filas.filter((f) => f.clase === 'NO_MEDIDO' || f.clase === 'INCOMPARABLE');

  console.log('\n' + '='.repeat(80));
  console.log(`SOPORTADAS ${soportadas.length}/${filas.length}  ·  ruidosas ${ruidosas.length}  ·  ⛔ SILENCIOSAS ${silenciosas.length}  ·  sin medir ${sinMedir.length}`);

  if (silenciosas.length) {
    console.log('\n⛔⛔ LAS QUE IMPORTAN — corren SIN ERROR y devuelven OTRA COSA:');
    for (const s of silenciosas) console.log(`   ${s.feature.padEnd(22)} ${s.detalle}`);
    console.log('   (una query del editor cambiaría de resultado al cambiar de motor,');
    console.log('    sin lanzar y sin que el usuario vea la decisión)');
  }

  console.log('\n── Para pegar en lib/compute/engines/spark.ts (features), MEDIDAS ──');
  console.log(JSON.stringify(soportadas, null, 2).replace(/"/g, "'").replace(/'/g, "'"));

  console.log('\n' + '='.repeat(80));
  if (sinMedir.length) {
    console.log(`VEREDICTO: NO_MEDIDO — ${sinMedir.length} sonda(s) sin salida válida: ${sinMedir.map((f) => f.feature).join(', ')}`);
    process.exit(3);
  }
  // ⚠️ El umbral NO es «todas verdes»: es que no haya divergencias SILENCIOSAS.
  // Una feature que no existe se ve; una que miente, no.
  if (silenciosas.length) {
    console.log('VEREDICTO: ROJO — hay divergencia SILENCIOSA. No enciendas Spark en el editor');
    console.log('           sin decidir qué hacer con cada una (traducir, rechazar o asumir).');
    process.exit(1);
  }
  console.log(`VEREDICTO: VERDE — ${soportadas.length} features derivadas, ninguna divergencia silenciosa.`);
  process.exit(0);
}

main().catch((e) => {
  console.log(`\n[??] el arnés reventó: ${(e as Error).message}\nVEREDICTO: NO_MEDIDO`);
  process.exit(3);
});
