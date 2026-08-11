/**
 * ⭐⭐ P·4·0 · GATE DE DISEÑO — ¿sobre QUÉ SQL se le pide el plan al motor?
 *
 *   kubectl port-forward -n spark svc/spark-bridge 18080:80
 *   BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/p4-0-gate-sobre-que-sql.ts
 *
 * ── LA PREGUNTA, Y POR QUÉ NO ES OBVIA ───────────────────────────────────────
 *
 * El approach daba por hecho que el plan se pide sobre **el SQL del usuario**. Al abrir
 * `runQuery` para implementarlo apareció que eso sería una **REGRESIÓN DE GOBERNANZA**,
 * y lo dice el propio código (`junction.ts:1628`):
 *
 *   «un escaneo paralelo no ve las bases que viven DENTRO del cuerpo de una vista, así
 *    que la gobernanza validaría un conjunto de tablas distinto del que el motor va a
 *    leer. Un `SELECT * FROM mi_vista` autorizaría, de hecho, tablas que nadie miró.»
 *
 * Sobre el SQL del usuario, una consulta a una vista da `referencias = [mi_vista]` y las
 * tablas de dentro **quedan sin gobernar**.
 *
 * ── LA HIPÓTESIS QUE ESTO MIDE ───────────────────────────────────────────────
 *
 * Pedir el plan sobre **el SQL QUE SE VA A EJECUTAR** (`plan.sql`, ya con las vistas
 * expandidas a CTEs). Si es cierto:
 *
 *   · las tablas de DENTRO de la vista salen como referencias reales  ✅
 *   · el nombre de la vista queda como CTE ⇒ excluido, que es correcto ✅
 *   · y se cumple LITERALMENTE el invariante que el código pide:
 *     **la gobernanza ve el mismo conjunto que ejecuta el motor**.
 *
 * Con su CONTROL: la misma consulta preguntada sobre el SQL del USUARIO tiene que
 * enseñar la carencia — si las dos dieran lo mismo, la hipótesis no distingue nada.
 */
import { createHmac } from 'node:crypto';
import { buildDuckReadPlan, type DuckCatalogEntry } from '../../lib/warehouse/query/duck-plan';
import { leerPlan } from '../../lib/warehouse/query/plan-reader';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok(): string {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'p4-0', workspaceId: WS, aud: 'carbon-bridge', iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}

async function explicar(sql: string): Promise<string> {
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok()}` },
    body: JSON.stringify({ statement: `EXPLAIN EXTENDED ${sql}`, wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(120_000),
  });
  const t = await r.text();
  if (!r.ok) return `HTTP ${r.status}`;
  const c: any = JSON.parse(t);
  if (c.status !== 'SUCCEEDED') return String(c.error ?? c.status);
  const txt = (c.result?.rows ?? []).map((f: any[]) => String(f[0])).join('\n');
  const i = txt.indexOf('== Parsed Logical Plan ==');
  if (i < 0) return txt;
  const resto = txt.slice(i + '== Parsed Logical Plan =='.length);
  const j = resto.indexOf('== ');
  return (j < 0 ? resto : resto.slice(0, j)).trim().replace(/#\d+/g, '#N');
}

/** Un catálogo sintético: una base real y una VISTA sobre ella. No hace falta que la
 *  vista exista en Index — `buildDuckReadPlan` la expande igual, que es lo que se mide. */
function catalogo(): Map<string, DuckCatalogEntry> {
  return new Map<string, DuckCatalogEntry>([
    ['enclosure_zones', { id: 'ds-ez', iceberg_namespace: 'main.default', workspace_id: WS, legible: true }],
    ['zonas_altas', {
      id: 'ds-vista', workspace_id: WS, legible: true,
      viewSql: "SELECT * FROM enclosure_zones WHERE security_level = 'Alto'",
    }],
  ]);
}

const refs = (hechos: any) => hechos.referencias.map((r: string[]) => r.join('.'));

async function main() {
  if (!SECRETO) { console.error('Falta BRIDGE_JWT_SECRET'); process.exit(2); }
  console.log('\n⭐⭐ P·4·0 · ¿sobre qué SQL se pide el plan?\n');

  const sqlUsuario = 'SELECT * FROM zonas_altas LIMIT 1';
  const p = buildDuckReadPlan(sqlUsuario, catalogo(), { dialect: 'spark' });
  if (!p.ok) { console.error('el plan de lectura falló:', p.error); process.exit(2); }

  console.log(`  SQL del usuario:\n    ${sqlUsuario}\n`);
  console.log(`  SQL que se EJECUTA (vista ya expandida):\n${p.plan.sql.split('\n').map((l) => '    ' + l).join('\n')}\n`);
  console.log(`  baseTables del camino actual: [${p.plan.baseTables.map((b) => b.token)}]\n`);

  // ── ① sobre el SQL DEL USUARIO — el control, que debe enseñar la carencia ──
  const rUsuario = leerPlan(await explicar(sqlUsuario));
  console.log('  ── ① plan sobre el SQL DEL USUARIO (control) ──────────────────────');
  if (!rUsuario.ok) console.log(`     ⛔ rechazado: ${rUsuario.detalle.slice(0, 80)}`);
  else console.log(`     referencias = [${refs(rUsuario.hechos)}]`);

  // ── ② sobre el SQL QUE SE EJECUTA — la hipótesis ──────────────────────────
  const rEjecuta = leerPlan(await explicar(p.plan.sql));
  console.log('\n  ── ② plan sobre el SQL QUE SE EJECUTA (la hipótesis) ──────────────');
  if (!rEjecuta.ok) console.log(`     ⛔ rechazado: ${rEjecuta.detalle.slice(0, 80)}`);
  else console.log(`     referencias = [${refs(rEjecuta.hechos)}]`);

  // ── veredicto ─────────────────────────────────────────────────────────────
  const veUsuario = rUsuario.ok ? refs(rUsuario.hechos) : [];
  const veEjecuta = rEjecuta.ok ? refs(rEjecuta.hechos) : [];
  const usuarioSoloVeLaVista = veUsuario.some((r: string) => r.endsWith('zonas_altas'))
    && !veUsuario.some((r: string) => r.includes('enclosure_zones'));
  const ejecutaVeLaBase = veEjecuta.some((r: string) => r.includes('enclosure_zones'));
  const ejecutaExcluyeLaVista = !veEjecuta.some((r: string) => r.endsWith('zonas_altas'));

  console.log(`\n${'─'.repeat(76)}`);
  console.log(`  ① sobre el SQL del usuario · sólo ve la VISTA ....... ${usuarioSoloVeLaVista ? 'SÍ ⚠️  (la carencia, confirmada)' : 'NO'}`);
  console.log(`  ② sobre el SQL ejecutado · ve la tabla BASE ......... ${ejecutaVeLaBase ? 'SÍ ✅' : 'NO ⛔'}`);
  console.log(`  ② … y EXCLUYE el nombre de la vista (es una CTE) .... ${ejecutaExcluyeLaVista ? 'SÍ ✅' : 'NO ⛔'}`);
  console.log(`${'─'.repeat(76)}`);

  const ok = usuarioSoloVeLaVista && ejecutaVeLaBase && ejecutaExcluyeLaVista;
  console.log(ok
    ? '  🏁 DECIDIDO: el plan se pide sobre el SQL QUE SE EJECUTA.\n     Es lo único que cumple «la gobernanza ve lo que el motor lee».\n'
    : '  ⛔ La hipótesis no se sostiene. P·4 se replantea antes de tocar la puerta.\n');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
