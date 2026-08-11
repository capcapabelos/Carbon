// scripts/bridge/c0b-comillas.ts
//
// ⭐ C0·b · ¿SIGUE EL PLAN EMITIENDO COMILLAS DOBLES HACIA SPARK?
//
// C0 midió `spark.sql.ansi.doubleQuotedIdentifiers = false` ⇒ en Spark, `"x"` es un
// LITERAL DE CADENA, no un identificador. Y `duck-plan.ts` tiene DOS citadores:
//
//   qIdent(name)              → `"name"`   (comillas dobles — el de DuckDB)
//   qIdentFor(name,'spark')   → `` `name` ``
//
// El CTE de una tabla base usa `qIdentFor`. Pero el de una VISTA expandida y el de una
// relación inline de `information_schema` usan **`qIdent`**, o sea comillas dobles —
// también cuando el dialecto es `spark`.
//
// Esta sonda decide si eso rompe de verdad o si Spark lo tolera.

import { createHmac } from 'node:crypto';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const AUD = process.env.BRIDGE_JWT_AUDIENCE ?? 'carbon-bridge';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok(): string {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'c0b', workspaceId: WS, aud: AUD, iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}

async function ej(sql: string): Promise<{ ok: boolean; rows?: unknown; err?: string }> {
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok()}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(90_000),
  });
  const c: any = await r.json();
  return c.status === 'SUCCEEDED'
    ? { ok: true, rows: c.result?.rows }
    : { ok: false, err: String(c.error ?? c.status).slice(0, 200) };
}

async function main() {
  if (!SECRETO) { console.error('Falta BRIDGE_JWT_SECRET'); process.exit(2); }
  console.log('\n⭐ C0·b · el citador del plan contra el dialecto real de Spark\n');

  const casos: Array<[string, string]> = [
    ['CTE con COMILLAS DOBLES  (lo que emite qIdent)', 'WITH "v" AS (SELECT 1 AS a) SELECT * FROM v'],
    ['CTE con BACKTICKS        (lo que emite qIdentFor)', 'WITH `v` AS (SELECT 1 AS a) SELECT * FROM v'],
    ['CTE sin citar', 'WITH v AS (SELECT 1 AS a) SELECT * FROM v'],
    ['columna citada con dobles', 'SELECT "a" FROM (SELECT 1 AS a) t'],
  ];

  let rotos = 0;
  for (const [n, sql] of casos) {
    const r = await ej(sql);
    if (!r.ok) rotos++;
    console.log(`  ${r.ok ? '✅' : '⛔'} ${n.padEnd(50)} ${r.ok ? JSON.stringify(r.rows) : (r.err ?? '').replace(/\s+/g, ' ')}`);
  }
  console.log('');
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(2); });
