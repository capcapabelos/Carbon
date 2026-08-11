/**
 * ⭐⭐ P·5·b · GATE — ¿nace la sesión YA con su namespace por defecto?
 *
 *   kubectl port-forward -n spark svc/spark-bridge 18080:80
 *   BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/p5b-gate-namespace-de-sesion.ts
 *
 * B9 midió que una sesión nacía con `current_schema()` **VACÍO**, y que ésa era la causa
 * de que `FROM diets` no resolviera — y por tanto la razón de existir del prólogo de
 * CTEs, que en P·6 resultó ser lo que **hacía imposible el rodeo seguro del `DELETE`**.
 *
 * Esto comprueba que el puente ya lo fija al crear la sesión.
 *
 * ⚠️ **Sólo vale sobre una sesión FRÍA.** Si el pool tiene una sesión viva de antes del
 * despliegue, mediría el pasado y daría un verde falso. Por eso la sonda 0 exige que la
 * primera query sea LENTA (sesión nueva ≈ 6 s frente a ≈125 ms en caliente, B0) — es un
 * hecho observable, no una suposición sobre el estado del pool.
 */
import { createHmac } from 'node:crypto';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const NS_ESPERADO = process.env.DEFAULT_NAMESPACE ?? 'main.default';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok() {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'p5b', workspaceId: WS, aud: 'carbon-bridge', iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}
async function ej(sql: string): Promise<{ ok: boolean; filas: unknown[][]; err?: string; ms: number }> {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok()}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(120_000),
  });
  const ms = Date.now() - t0;
  const t = await r.text();
  if (!r.ok) return { ok: false, filas: [], err: `HTTP ${r.status}`, ms };
  const c: any = JSON.parse(t);
  if (c.status !== 'SUCCEEDED') return { ok: false, filas: [], err: String(c.error).slice(0, 160), ms };
  return { ok: true, filas: c.result?.rows ?? [], ms };
}

async function main() {
  if (!SECRETO) { console.error('Falta BRIDGE_JWT_SECRET'); process.exit(2); }
  console.log(`\n⭐⭐ P·5·b · ¿nace la sesión con namespace?   esperado="${NS_ESPERADO}"\n`);

  const s0 = await ej('SELECT current_catalog() AS cat, current_schema() AS sch');
  const fria = s0.ms > 2000;
  const ns = s0.ok && s0.filas[0] ? String((s0.filas[0] as unknown[])[1] ?? '') : '?';
  console.log(`  0 · primera query: ${s0.ms} ms  ⇒ sesión ${fria ? 'FRÍA ✅ (mide el presente)' : 'CALIENTE ⚠️ (podría medir el pasado)'}`);
  console.log(`      current_catalog=${s0.ok ? JSON.stringify((s0.filas[0] as unknown[])[0]) : '?'}  current_schema="${ns}"`);

  const traeNs = ns === NS_ESPERADO;
  console.log(`\n  1 · el namespace viene puesto ....... ${traeNs ? 'SÍ ✅' : `NO ⛔ (dice "${ns}")`}`);

  // El nombre PELADO debe resolver sin prólogo — que es todo el objetivo de P·5·b.
  const tablas = await ej(`SHOW TABLES IN ${NS_ESPERADO}`);
  const alguna = tablas.ok && tablas.filas[0] ? String((tablas.filas[0] as unknown[])[1]) : '';
  let pelado = false;
  if (alguna) {
    const r = await ej(`SELECT * FROM \`${alguna}\` LIMIT 1`);
    pelado = r.ok;
    console.log(`  2 · un nombre PELADO resuelve ....... ${pelado ? 'SÍ ✅' : `NO ⛔ ${r.err ?? ''}`}  (\`${alguna}\`)`);
  } else {
    console.log('  2 · sin tabla con la que sondear ⚠️');
  }

  // Y sin regresión: la coordenada completa sigue valiendo.
  const fqn = alguna ? await ej(`SELECT * FROM ${NS_ESPERADO}.\`${alguna}\` LIMIT 1`) : { ok: false, err: 'sin sujeto' } as any;
  console.log(`  3 · la coordenada completa sigue ..... ${fqn.ok ? 'SÍ ✅' : `NO ⛔ ${fqn.err ?? ''}`}`);

  const ok = traeNs && pelado && fqn.ok;
  console.log(`\n${'─'.repeat(72)}`);
  console.log(ok
    ? '  🏁 P·5·b VERDE — la sesión nace con namespace ⇒ el prólogo de CTEs deja de\n     ser necesario para el caso común.\n'
    : '  ⛔ P·5·b ROJO — no retirar el prólogo en Node.\n');
  if (!fria) console.log('  ⚠️ La sesión estaba caliente: reinicia el puente y repite para medir en frío.\n');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
