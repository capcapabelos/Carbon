/**
 * ⭐⭐ P·5·b·2 · GATE — ¿es el namespace de resolución POR INQUILINO?
 *
 *   kubectl port-forward -n spark svc/spark-bridge 18081:80
 *   BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/p5b2-gate-namespace-por-workspace.ts
 *
 * ── QUÉ SE PRUEBA ────────────────────────────────────────────────────────────
 *
 * §6·decies decidió que el default de RESOLUCIÓN deja de ser una variable global y
 * pasa a ser **del inquilino** —como el *workspace default catalog* de Databricks—,
 * viajando en el token porque **el puente no tiene base de datos, a propósito**.
 *
 *   ① sin `ns` en el token  → la sesión cae al GLOBAL  (compatibilidad: permite
 *                             desplegar el puente ANTES que Node, sin coordinar)
 *   ② con `ns` en el token  → la sesión adopta ESE                      ⭐ lo nuevo
 *   ③ cambiando el `ns`     → la sesión CALIENTE lo re-emite, sin tirarla
 *   ④ con un `ns` inválido  → se IGNORA y cae al global (no llega basura a un `USE`)
 *
 * ⭐ ③ es el que evita el coste escondido: el namespace es estado mutable de la
 * sesión, no configuración de catálogo. Tirar la sesión costaría el **47×** de una
 * fría por algo que se arregla con una sentencia.
 */
import { createHmac } from 'node:crypto';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18081';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const GLOBAL = process.env.DEFAULT_NAMESPACE ?? 'main.default';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok(ns?: string): string {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'p5b2', workspaceId: WS, aud: 'carbon-bridge', iat: a, exp: a + 900, ...(ns ? { ns } : {}) });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}
async function schema(ns?: string): Promise<{ sch: string; ms: number }> {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok(ns)}` },
    body: JSON.stringify({ statement: 'SELECT current_schema() AS s', wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(120_000),
  });
  const ms = Date.now() - t0;
  const t = await r.text();
  if (!r.ok) return { sch: `HTTP ${r.status}`, ms };
  const c: any = JSON.parse(t);
  if (c.status !== 'SUCCEEDED') return { sch: `⛔ ${String(c.error).slice(0, 80)}`, ms };
  return { sch: String((c.result?.rows?.[0] ?? [])[0] ?? ''), ms };
}

let fallos = 0;
const comprobar = (n: string, obtenido: string, esperado: string, extra = '') => {
  const ok = obtenido === esperado;
  if (!ok) fallos++;
  console.log(`  ${ok ? '✅' : '⛔'} ${n.padEnd(46)} "${obtenido}"${ok ? '' : ` (esperaba "${esperado}")`} ${extra}`);
};

async function main() {
  if (!SECRETO) { console.error('Falta BRIDGE_JWT_SECRET'); process.exit(2); }
  console.log(`\n⭐⭐ P·5·b·2 · ¿el namespace es POR INQUILINO?   global="${GLOBAL}"\n`);

  const a = await schema();
  comprobar('① sin `ns` en el token → cae al GLOBAL', a.sch, GLOBAL, `(${a.ms} ms)`);

  const b = await schema('main.test');
  comprobar('② con `ns=main.test` → lo adopta', b.sch, 'main.test', `(${b.ms} ms)`);
  const caliente = b.ms < 2000;
  console.log(`     ${caliente ? '✅' : '⚠️ '} y sin recrear la sesión (${b.ms} ms ${caliente ? '⇒ caliente' : '⇒ pudo recrearse'})`);
  if (!caliente) fallos++;

  const c = await schema(GLOBAL);
  comprobar('③ volviendo al global → lo re-emite', c.sch, GLOBAL, `(${c.ms} ms)`);

  const d = await schema('esto no es; un namespace');
  comprobar('④ `ns` inválido → se IGNORA, cae al global', d.sch, GLOBAL, `(${d.ms} ms)`);

  console.log(`\n${'─'.repeat(72)}`);
  console.log(fallos === 0
    ? '  🏁 P·5·b·2 VERDE — el namespace de resolución es del INQUILINO, se cambia en\n     caliente y lo inválido no llega al motor.\n'
    : `  ⛔ P·5·b·2 ROJO — ${fallos} fallo(s).\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
