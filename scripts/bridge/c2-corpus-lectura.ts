// scripts/bridge/c2-corpus-lectura.ts
//
// ⭐⭐ C2 · EL CORPUS DE CONFORMIDAD DE LECTURA — el arnés.
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/c2-corpus-lectura.ts
//   … C2_SOLO=texto   para un solo eje
//
// El corpus vive en `lib/compute/read-probes.ts`. Esto lo ejecuta y lo clasifica.
//
// ── LA DIFERENCIA CON EL DE ESCRITURA, Y POR QUÉ IMPORTA ─────────────────────
//
// En escritura la clase cara es `CORRUPTOR` (commitea y deja el dato mal). Aquí es
// **`SILENCIOSO`**: corre, devuelve otra cosa, y el usuario se lleva un número que
// parece bueno. No destruye nada — por eso este corpus va DESPUÉS del de escritura—
// pero es lo que hace que un informe mienta.
//
// ⚠️ Las sondas son AUTÓNOMAS (VALUES y literales): no tocan el Warehouse, no
// necesitan permisos y no ensucian. Eso es lo que las hace comparables contra otro
// motor el día que se quiera usar DuckDB como referencia (§5·2).

import { createHmac } from 'node:crypto';
import {
  READ_PROBES, DIVERGENCIAS_LECTURA_CONOCIDAS, type ReadProbe,
} from '../../lib/compute/read-probes';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const AUD = process.env.BRIDGE_JWT_AUDIENCE ?? 'carbon-bridge';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const SOLO = process.env.C2_SOLO ?? '';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok(): string {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'c2-corpus', workspaceId: WS, aud: AUD, iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}

type R = { ok: true; rows: unknown[][] } | { ok: false; err: string };

/** Las mismas tres cautelas del arnés de escritura: HTTP antes del cuerpo, tope 50. */
async function ej(sql: string): Promise<R> {
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok()}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(120_000),
  });
  const crudo = await r.text();
  if (!r.ok) return { ok: false, err: `HTTP ${r.status} · ${crudo.slice(0, 160)}` };
  let c: any;
  try { c = JSON.parse(crudo); } catch { return { ok: false, err: `cuerpo no-JSON` }; }
  if (c.status !== 'SUCCEEDED') return { ok: false, err: String(c.error ?? `status=${c.status}`).slice(0, 300) };
  return { ok: true, rows: c.result?.rows ?? [] };
}

type Clase = 'SOPORTADA' | 'RUIDOSO' | 'SILENCIOSO' | 'INCOMPARABLE';
interface Fila { probe: ReadProbe; clase: Clase; detalle: string }

async function correr(p: ReadProbe): Promise<Fila> {
  const r = await ej(p.sql);

  // ── esperaba LANZAR ───────────────────────────────────────────────────────
  if (p.espera === null) {
    if (!r.ok) {
      const marca = r.err.match(/\[([A-Z0-9_.]+)\]/)?.[1] ?? '';
      return { probe: p, clase: 'SOPORTADA', detalle: marca || r.err.slice(0, 60) };
    }
    // Corrió lo que debía rechazar: no da error y devuelve un valor. Silencioso puro.
    return {
      probe: p,
      clase: p.confianza === 'estandar' ? 'SILENCIOSO' : 'INCOMPARABLE',
      detalle: `NO lanzó — devolvió ${JSON.stringify(r.rows).slice(0, 60)}`,
    };
  }

  // ── esperaba un VALOR ─────────────────────────────────────────────────────
  if (!r.ok) {
    const marca = r.err.match(/\[([A-Z0-9_.]+)\]/)?.[1] ?? r.err.slice(0, 70);
    return { probe: p, clase: 'RUIDOSO', detalle: marca };
  }
  const obtenido = JSON.stringify(r.rows);
  if (obtenido === p.espera) return { probe: p, clase: 'SOPORTADA', detalle: obtenido.slice(0, 50) };
  return {
    probe: p,
    clase: p.confianza === 'estandar' ? 'SILENCIOSO' : 'INCOMPARABLE',
    detalle: `esperado ${p.espera.slice(0, 40)} · obtenido ${obtenido.slice(0, 40)}`,
  };
}

const ICONO: Record<Clase, string> = {
  SOPORTADA: '✅', RUIDOSO: '🟡', SILENCIOSO: '⛔', INCOMPARABLE: '⚪',
};

async function main() {
  if (!SECRETO) { console.error('Falta BRIDGE_JWT_SECRET'); process.exit(2); }

  const probes = SOLO ? READ_PROBES.filter((p) => p.eje === SOLO || p.id.includes(SOLO)) : READ_PROBES;
  const ejes = new Set(probes.map((p) => p.eje));
  console.log(`\n⭐⭐ C2 · CORPUS DE CONFORMIDAD DE LECTURA — ${probes.length} sondas · ${ejes.size} ejes`);
  console.log(`   Spark 4.1.2 · ansi=true · tz=GMT · caseSensitive=false · NULLs FIRST\n`);

  const filas: Fila[] = [];
  let eje = '';
  for (const p of probes) {
    if (p.eje !== eje) { eje = p.eje; console.log(`  ── ${eje} ${'─'.repeat(Math.max(2, 64 - eje.length))}`); }
    const f = await correr(p);
    filas.push(f);
    const conf = p.confianza === 'provisional' ? '~' : ' ';
    console.log(`   ${ICONO[f.clase]}${conf}${p.id.padEnd(30)} ${f.detalle}`);
  }

  const n = (c: Clase) => filas.filter((f) => f.clase === c).length;
  const silenciosos = filas.filter((f) => f.clase === 'SILENCIOSO');
  const conocidos = silenciosos.filter((f) => DIVERGENCIAS_LECTURA_CONOCIDAS[f.probe.id]);
  const nuevos = silenciosos.filter((f) => !DIVERGENCIAS_LECTURA_CONOCIDAS[f.probe.id]);

  console.log(`\n${'═'.repeat(78)}`);
  console.log(`  ✅ ${n('SOPORTADA')}/${probes.length} SOPORTADA   🟡 ${n('RUIDOSO')} RUIDOSO   ⛔ ${n('SILENCIOSO')} SILENCIOSO (🔒 ${conocidos.length} conocidas)   ⚪ ${n('INCOMPARABLE')} INCOMPARABLE`);
  console.log(`${'═'.repeat(78)}`);

  if (nuevos.length) {
    console.log('\n  ⛔ SILENCIOSOS NUEVOS — corren y devuelven OTRA COSA:\n');
    for (const f of nuevos) {
      console.log(`   · ${f.probe.id} [${f.probe.eje}]  ${f.detalle}`);
      if (f.probe.porque) console.log(`     ${f.probe.porque.replace(/\s+/g, ' ').slice(0, 150)}`);
    }
  }
  const ruidosos = filas.filter((f) => f.clase === 'RUIDOSO');
  if (ruidosos.length) {
    console.log('\n  🟡 RUIDOSOS — no corren (se ven solos, pero son superficie que no tenemos):\n');
    for (const f of ruidosos) console.log(`   · ${f.probe.id} [${f.probe.eje}]  ${f.detalle}`);
  }
  const incomp = filas.filter((f) => f.clase === 'INCOMPARABLE');
  if (incomp.length) {
    console.log('\n  ⚪ INCOMPARABLES — ⚠️ NO son aprobados: piden AUTORIZAR su esperado:\n');
    for (const f of incomp) console.log(`   · ${f.probe.id} [${f.probe.eje}]  ${f.detalle}`);
  }

  const ok = nuevos.length === 0;
  console.log(ok
    ? `\n  🏁 C2 VERDE — cero silenciosos nuevos.\n`
    : `\n  ⛔ C2 ROJO — ${nuevos.length} silencioso(s) nuevo(s).\n`);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
