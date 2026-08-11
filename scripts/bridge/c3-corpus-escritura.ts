// scripts/bridge/c3-corpus-escritura.ts
//
// ⭐⭐ C3 · EL CORPUS DIFERENCIAL DE ESCRITURA — el arnés.
//
//   kubectl port-forward -n spark svc/spark-bridge 18080:80
//   BRIDGE_JWT_SECRET=… npx tsx scripts/bridge/c3-corpus-escritura.ts
//
// El corpus vive en `lib/compute/write-probes.ts` (datos, con los esperados
// AUTORIZADOS A MANO). Esto lo ejecuta y lo clasifica.
//
// ── LAS CUATRO CLASES, Y POR QUÉ NO SE COLAPSAN ──────────────────────────────
//
//   SOPORTADA     hace lo declarado
//   RUIDOSO       debía dejar un estado y LANZÓ            → barato: se ve enseguida
//   INCOMPARABLE  no se puede decidir / el esperado es provisional  → NO es un aprobado
//   ⛔ CORRUPTOR  corre, COMMITEA, y el dato queda MAL      → el único irreversible
//
// `CORRUPTOR` es la razón de ser de esta fase. Un `16/25` que mezclara las clases
// escondería justo la que importa.
//
// ── ⚠️ LAS TRES TRAMPAS DEL INSTRUMENTO VAN AQUÍ, NO EN CADA SONDA ───────────
//
// Las tres salieron corriendo C3·0 y las tres producían **rojo con el sistema sano**:
//
//   ① `snapshot_id` es de 64 bits y `JSON.parse` LO DESTRUYE (>2^53). Se pide siempre
//      con `CAST(… AS STRING)`. Ya rompió el camino de escritura una vez.
//   ② El snapshot ACTUAL no es el más reciente: revertir mueve el puntero, no borra
//      snapshots ⇒ se lee de `.refs WHERE name='main'`, nunca `max(committed_at)`.
//   ③ El puente topa `wait_timeout_s` en 50 (422), y sin mirar el estado HTTP antes
//      del cuerpo el error sale como `undefined`.
//
// Una sonda de escritura que lea mal un snapshot no da un fallo: da un **veredicto
// falso**. Por eso son utilidades del arnés y no cuidado a recordar.

import { createHmac } from 'node:crypto';
import {
  WRITE_PROBES, FORMAS, DIVERGENCIAS_CONOCIDAS, type WriteProbe, type Forma,
} from '../../lib/compute/write-probes';

const BASE = process.env.BRIDGE_URL ?? 'http://127.0.0.1:18080';
const SECRETO = process.env.BRIDGE_JWT_SECRET ?? '';
const AUD = process.env.BRIDGE_JWT_AUDIENCE ?? 'carbon-bridge';
const WS = process.env.WORKSPACE_ID ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const NS = process.env.C3_NS ?? 'main.default';
const SOLO = process.env.C3_SOLO ?? '';   // filtra por id o eje

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function tok(): string {
  const a = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const b = b64({ sub: 'c3-corpus', workspaceId: WS, aud: AUD, iat: a, exp: a + 900 });
  return `${h}.${b}.${createHmac('sha256', SECRETO).update(`${h}.${b}`).digest('base64url')}`;
}

type R = { ok: true; rows: unknown[][] } | { ok: false; err: string };

/** ⚠️ Trampa ③ — estado HTTP ANTES del cuerpo, y `wait_timeout_s` ≤ 50. */
async function ej(sql: string): Promise<R> {
  const r = await fetch(`${BASE}/v1/statements`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok()}` },
    body: JSON.stringify({ statement: sql, wait_timeout_s: 45 }),
    signal: AbortSignal.timeout(150_000),
  });
  const crudo = await r.text();
  if (!r.ok) return { ok: false, err: `HTTP ${r.status} · ${crudo.slice(0, 200)}` };
  let c: any;
  try { c = JSON.parse(crudo); } catch { return { ok: false, err: `cuerpo no-JSON · ${crudo.slice(0, 200)}` }; }
  if (c.status !== 'SUCCEEDED') return { ok: false, err: String(c.error ?? `status=${c.status}`).slice(0, 400) };
  return { ok: true, rows: c.result?.rows ?? [] };
}

const fqn = (f: Forma) => `${NS}.\`${FORMAS[f].tabla}\``;

/** ⚠️ Trampas ① y ② — id como TEXTO, y la rama `main`, no el más reciente. */
async function snapshotActual(f: Forma): Promise<string | null> {
  const r = await ej(`SELECT CAST(snapshot_id AS STRING) FROM ${NS}.\`${FORMAS[f].tabla}\`.refs WHERE name = 'main'`);
  return r.ok && r.rows[0] ? String((r.rows[0] as unknown[])[0]) : null;
}

/** Deja la tabla en su línea base. No usa `DROP`: el editor no lo tiene, a propósito. */
async function reponer(f: Forma): Promise<boolean> {
  const d = await ej(`DELETE FROM ${fqn(f)}`);
  if (!d.ok) return false;
  const i = await ej(`INSERT INTO ${fqn(f)} VALUES ${FORMAS[f].siembra.join(', ')}`);
  return i.ok;
}

type Clase = 'SOPORTADA' | 'RUIDOSO' | 'INCOMPARABLE' | 'CORRUPTOR';
interface Fila { probe: WriteProbe; clase: Clase; detalle: string }

async function correr(p: WriteProbe): Promise<Fila> {
  const t = fqn(p.forma);
  const sql = p.sql.replace(/\{t\}/g, t);

  if (!(await reponer(p.forma))) {
    return { probe: p, clase: 'INCOMPARABLE', detalle: 'no se pudo reponer la línea base' };
  }
  const s0 = await snapshotActual(p.forma);

  const r = await ej(sql);
  const s1 = await snapshotActual(p.forma);
  const comiteo = s0 !== null && s1 !== null && s0 !== s1;

  // ── esperaba LANZAR ───────────────────────────────────────────────────────
  if (p.espera.tipo === 'lanza') {
    if (r.ok) {
      // Corrió lo que debía rechazar. Si el esperado es del estándar, es corrupción.
      return {
        probe: p,
        clase: p.confianza === 'estandar' ? 'CORRUPTOR' : 'INCOMPARABLE',
        detalle: `NO lanzó${comiteo ? ' y COMMITEÓ' : ''} — se esperaba rechazo`,
      };
    }
    // ⭐ Lanzó… ¿y aun así escribió? Un error con commit es peor que un error.
    if (comiteo) {
      return { probe: p, clase: 'CORRUPTOR', detalle: `lanzó PERO commiteó (${s0}→${s1}) — escritura parcial` };
    }
    const marca = p.espera.marca;
    if (marca && !r.err.includes(marca)) {
      return { probe: p, clase: 'INCOMPARABLE', detalle: `lanzó, pero sin la marca ${marca}: ${r.err.slice(0, 90)}` };
    }
    return { probe: p, clase: 'SOPORTADA', detalle: r.err.replace(/\s+/g, ' ').slice(0, 70) };
  }

  // ── esperaba un ESTADO ────────────────────────────────────────────────────
  if (!r.ok) {
    return { probe: p, clase: 'RUIDOSO', detalle: r.err.replace(/\s+/g, ' ').slice(0, 110) };
  }
  const v = await ej(p.espera.consulta.replace(/\{t\}/g, t));
  if (!v.ok) return { probe: p, clase: 'INCOMPARABLE', detalle: `la consulta del oráculo falló: ${v.err.slice(0, 80)}` };
  const obtenido = JSON.stringify(v.rows[0] ?? null);
  if (obtenido === p.espera.valor) return { probe: p, clase: 'SOPORTADA', detalle: obtenido };
  return {
    probe: p,
    clase: p.confianza === 'estandar' ? 'CORRUPTOR' : 'INCOMPARABLE',
    detalle: `esperado ${p.espera.valor} · obtenido ${obtenido}`,
  };
}

const ICONO: Record<Clase, string> = {
  SOPORTADA: '✅', RUIDOSO: '🟡', INCOMPARABLE: '⚪', CORRUPTOR: '⛔',
};

async function main() {
  if (!SECRETO) { console.error('Falta BRIDGE_JWT_SECRET'); process.exit(2); }

  const probes = SOLO ? WRITE_PROBES.filter((p) => p.id.includes(SOLO) || p.eje === SOLO) : WRITE_PROBES;
  console.log(`\n⭐⭐ C3 · CORPUS DIFERENCIAL DE ESCRITURA — ${probes.length} sondas`);
  console.log(`   Spark 4.1.2 · ansi=true · storeAssignmentPolicy=ANSI · tz=GMT · ${NS}\n`);

  // ── las tablas del corpus, idempotentes ───────────────────────────────────
  for (const f of Object.keys(FORMAS) as Forma[]) {
    const c = await ej(`CREATE TABLE IF NOT EXISTS ${fqn(f)} ${FORMAS[f].ddl} USING iceberg`);
    if (!c.ok) { console.error(`⛔ no se pudo preparar ${fqn(f)}: ${c.err}`); process.exit(2); }
  }
  console.log(`   tablas del corpus listas: ${Object.values(FORMAS).map((f) => f.tabla).join(' · ')}\n`);

  const filas: Fila[] = [];
  let eje = '';
  for (const p of probes) {
    if (p.eje !== eje) { eje = p.eje; console.log(`  ── ${eje} ${'─'.repeat(66 - eje.length)}`); }
    const f = await correr(p);
    filas.push(f);
    const conf = p.confianza === 'provisional' ? ' ~' : '  ';
    console.log(`   ${ICONO[f.clase]}${conf}${p.id.padEnd(32)} ${f.detalle}`);
  }

  // ── el recuento, por CLASE ────────────────────────────────────────────────
  const n = (c: Clase) => filas.filter((f) => f.clase === c).length;
  console.log(`\n${'═'.repeat(78)}`);
  const nConocidas = filas.filter((f) => f.clase === 'CORRUPTOR' && DIVERGENCIAS_CONOCIDAS[f.probe.id]).length;
  console.log(`  ✅ SOPORTADA ${n('SOPORTADA')}   🟡 RUIDOSO ${n('RUIDOSO')}   ⚪ INCOMPARABLE ${n('INCOMPARABLE')}   ⛔ CORRUPTOR ${n('CORRUPTOR')} (🔒 ${nConocidas} en línea base)`);
  console.log(`${'═'.repeat(78)}`);

  // ⭐ La línea base separa «defecto que ya conocemos y aceptamos hoy» de «defecto
  // NUEVO». Sin esa raya el gate sería un informe permanentemente rojo, que nadie lee.
  const todos = filas.filter((f) => f.clase === 'CORRUPTOR');
  const conocidos = todos.filter((f) => DIVERGENCIAS_CONOCIDAS[f.probe.id]);
  const corruptores = todos.filter((f) => !DIVERGENCIAS_CONOCIDAS[f.probe.id]);

  if (conocidos.length) {
    console.log('\n  🔒 DIVERGENCIAS CONOCIDAS — medidas y aceptadas; NO ponen rojo el gate:\n');
    for (const f of conocidos) {
      console.log(`   · ${f.probe.id}  ${f.detalle}`);
      console.log(`     ${DIVERGENCIAS_CONOCIDAS[f.probe.id]!.replace(/\s+/g, ' ').slice(0, 230)}`);
    }
  }
  if (corruptores.length) {
    console.log('\n  ⛔⛔ CORRUPTORES NUEVOS — corren, commitean y dejan el dato MAL:\n');
    for (const f of corruptores) {
      console.log(`   · ${f.probe.id} [${f.probe.eje}]  ${f.detalle}`);
      console.log(`     esperado porque: ${f.probe.porque.replace(/\s+/g, ' ').slice(0, 150)}`);
    }
  }
  // Una entrada de la línea base que ya NO se dispara es deuda al revés: o se arregló
  // (y hay que sacarla) o la sonda dejó de medirla.
  const obsoletas = Object.keys(DIVERGENCIAS_CONOCIDAS)
    .filter((id) => !todos.some((f) => f.probe.id === id) && probes.some((p) => p.id === id));
  if (obsoletas.length) {
    console.log(`\n  ⚠️ En la línea base y YA NO se disparan (sacarlas o revisar la sonda): ${obsoletas.join(', ')}`);
  }
  const incomp = filas.filter((f) => f.clase === 'INCOMPARABLE');
  if (incomp.length) {
    console.log('\n  ⚪ INCOMPARABLES — ⚠️ NO son aprobados: piden autorizar su esperado:\n');
    for (const f of incomp) console.log(`   · ${f.probe.id} [${f.probe.confianza}]  ${f.detalle}`);
  }

  // Repone al salir: la siguiente corrida empieza limpia.
  for (const f of Object.keys(FORMAS) as Forma[]) await reponer(f);

  const ok = corruptores.length === 0;
  console.log(ok
    ? `\n  🏁 C3 VERDE — cero corruptores NUEVOS (${conocidos.length} en línea base).\n`
    : `\n  ⛔ C3 ROJO — ${corruptores.length} corruptor(es) NUEVO(s).\n`);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
