#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ G·13 · ¿ARREGLA LA 1.3.0 LO QUE NOS ROMPIÓ? — gate DIFERENCIAL.
//
//   # contra el catálogo actual (1.2.0) — reproduce la línea base
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/g13-gate-gravitino-13.ts
//
//   # contra un 1.3.0 levantado aparte
//   IRC_URL=http://localhost:9001/iceberg IRC_TOKEN=… \
//     npx tsx scripts/warehouse/g13-gate-gravitino-13.ts
//
// ── POR QUÉ UN GATE Y NO UNA LECTURA DE RELEASE NOTES ───────────────
// Las notas de 1.3.0 prometen fixes con nombre —«nested multi-level namespaces»,
// «staged create failures», «hierarchical namespace drop handling»— y **una de las
// promesas no es para nosotros**: el `CREATE TABLE AS SELECT` que anuncian es del
// conector de TRINO, y nosotros vamos Spark → IRC. La issue del CTAS en el IRC
// (`apache/gravitino#10750`) sigue abierta.
//
// ⇒ La única forma de saberlo es **medir los mismos tres casos** que nos rompieron.
//
// ── LA LÍNEA BASE, MEDIDA EL 2026-08-16 CONTRA 1.2.0 ───────────────
//   ① namespace de UN nivel + createTable      → 200 · ~1 s       ✅
//   ② namespace MULTINIVEL + createTable       → 500 NoSuchTable  ⛔ (la tabla SÍ se crea)
//   ③ namespace INEXISTENTE                    → 404 · 0,2 s      ✅ **el catálogo responde bien**
//   ④ stage-create, en namespace de UN nivel   → 500 NoSuchTable  ⛔ **roto por su cuenta**
//
// ⭐⭐ DOS COSAS QUE ESTE GATE CORRIGIÓ DE LO QUE CREÍAMOS (08-16):
//
//   · el «namespace inexistente CUELGA 30 s» era **atribución equivocada**: Gravitino
//     contesta 404 en 0,2 s. El cuelgue estaba en el camino Spark → cara, y era el
//     cliente Iceberg REINTENTANDO sobre el 500 del caso ②. Una causa, dos síntomas —
//     y el segundo síntoma se le había colgado al culpable equivocado.
//
//   · ⭐ el `stage-create` falla **también con namespace de UN SOLO nivel**. O sea que
//     el arreglo del namespace NO arregla el CTAS: son fallos independientes. Eso hace
//     del fix «staged create failures» de 1.3.0 el ÚNICO que desbloquea el CTAS.
//
// ⚠️ El caso ② es el que más importa y el que más se malinterpreta: **el 500 es un
// FALSO NEGATIVO**. Por eso el gate, tras el 500, PREGUNTA si la tabla existe. Un gate
// que se fiara del código de estado diría «roto» en 1.2.0 y «roto» en 1.3.0 aunque el
// comportamiento hubiera cambiado por completo.
// ═══════════════════════════════════════════════════════════════════

const SEP = String.fromCharCode(0x1f);
const TIMEOUT_MS = Number(process.env.G13_TIMEOUT_MS ?? 35000);
const marca = Date.now().toString(36);

interface Caso {
  id: string;
  que: string;
  /** Lo que hace 1.2.0 hoy, medido. El gate compara contra esto. */
  base: string;
  ejecutar: (ctx: Ctx) => Promise<string>;
}

interface Ctx {
  irc: string;
  h: Record<string, string>;
  get: (path: string) => Promise<Res>;
  post: (path: string, body: unknown, extra?: Record<string, string>) => Promise<Res>;
  del: (path: string) => Promise<Res>;
  ns1: string;
  ns2: string[];
  basura: string[];
}

interface Res { status: number; ms: number; body: string; colgó: boolean }

const esquema = () => ({
  type: 'struct', 'schema-id': 0,
  fields: [{ id: 1, name: 'a', required: false, type: 'int' }],
});

const enc = (partes: string[]) => encodeURIComponent(partes.join(SEP));

async function pedir(url: string, init: RequestInit): Promise<Res> {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return { status: r.status, ms: Date.now() - t0, body: (await r.text()).slice(0, 2000), colgó: false };
  } catch (e) {
    const ms = Date.now() - t0;
    const timeout = (e as Error).name === 'TimeoutError' || /timeout|abort/i.test((e as Error).message);
    return { status: 0, ms, body: (e as Error).message.slice(0, 160), colgó: timeout };
  }
}

// ── Los casos ────────────────────────────────────────────────────────

const CASOS: Caso[] = [
  {
    id: '①',
    que: 'namespace de UN nivel · createTable',
    base: '200 · ~0,8 s',
    async ejecutar(c) {
      const cre = await c.post('/v1/namespaces', { namespace: [c.ns1], properties: {} });
      if (cre.status >= 400 && cre.status !== 409) return `⛔ no se pudo crear el namespace (${cre.status})`;
      const t = `ds_g13_1n_${marca}`;
      const r = await c.post(`/v1/namespaces/${enc([c.ns1])}/tables`, { name: t, schema: esquema() });
      c.basura.push(`/v1/namespaces/${enc([c.ns1])}/tables/${t}`);
      return `${r.status} · ${(r.ms / 1000).toFixed(1)} s`;
    },
  },
  {
    id: '②',
    que: 'namespace MULTINIVEL · createTable  ⭐ el que nos rompió',
    base: '500 NoSuchTable — pero la tabla SÍ existe (falso negativo)',
    async ejecutar(c) {
      for (let i = 1; i <= c.ns2.length; i++) {
        await c.post('/v1/namespaces', { namespace: c.ns2.slice(0, i), properties: {} });
      }
      const t = `ds_g13_2n_${marca}`;
      const r = await c.post(`/v1/namespaces/${enc(c.ns2)}/tables`, { name: t, schema: esquema() });
      c.basura.push(`/v1/namespaces/${enc(c.ns2)}/tables/${t}`);
      if (r.status === 200) return `✅ 200 · ${(r.ms / 1000).toFixed(1)} s — ARREGLADO`;
      // ⭐ El 500 puede ser falso negativo: se PREGUNTA, no se infiere.
      const existe = await c.get(`/v1/namespaces/${enc(c.ns2)}/tables/${t}`);
      const aplanado = await c.get(`/v1/namespaces/${enc([c.ns2[0]!])}/tables/${t}`);
      return `${r.status} · tabla existe=${existe.status === 200} · en el APLANADO=${aplanado.status === 200}`;
    },
  },
  {
    id: '③',
    que: 'namespace INEXISTENTE (strict mode)',
    base: '404 · 0,2 s — el catálogo SÍ responde bien (el cuelgue era de Spark reintentando)',
    async ejecutar(c) {
      const r = await c.get(`/v1/namespaces/${enc([`g13_no_existe_${marca}`])}/tables`);
      if (r.colgó) return `⛔ colgó a los ${(r.ms / 1000).toFixed(1)} s`;
      return `${r.status} · ${(r.ms / 1000).toFixed(1)} s`;
    },
  },
  {
    id: '④',
    que: 'STAGE-CREATE aislado  ⭐ es lo que usa el CTAS',
    base: '500 NoSuchTable — ⭐ roto TAMBIÉN con 1 nivel: es independiente del namespace',
    async ejecutar(c) {
      const t = `ds_g13_stage_${marca}`;
      // `stage-create` pide crear la tabla SIN commitear: es el primer paso del CTAS.
      const r = await c.post(`/v1/namespaces/${enc([c.ns1])}/tables`, {
        name: t, schema: esquema(), 'stage-create': true,
      });
      c.basura.push(`/v1/namespaces/${enc([c.ns1])}/tables/${t}`);
      if (r.status !== 200) return `${r.status} · ${r.body.slice(0, 90)}`;
      // Una staged NO debe aparecer todavía: si aparece, no era staged.
      const visible = await c.get(`/v1/namespaces/${enc([c.ns1])}/tables/${t}`);
      return `200 · ${(r.ms / 1000).toFixed(1)} s · visible antes del commit=${visible.status === 200}`;
    },
  },
  {
    id: '⑤',
    que: 'el modo de acceso que anuncia `/v1/config`',
    base: 'sin `prefix`, sin `data-access` declarado',
    async ejecutar(c) {
      const r = await c.get('/v1/config');
      if (r.status !== 200) return `⛔ ${r.status}`;
      try {
        const b = JSON.parse(r.body) as { defaults?: Record<string, string>; overrides?: Record<string, string> };
        const d = { ...(b.defaults ?? {}), ...(b.overrides ?? {}) };
        const claves = Object.keys(d).filter((k) => /prefix|access|credential|sign/i.test(k));
        return claves.length ? claves.map((k) => `${k}=${d[k]}`).join(' · ') : 'sin prefix ni data-access';
      } catch { return `200 (cuerpo no parseable)`; }
    },
  },
];

// ── Corrida ──────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const irc = (process.env.IRC_URL ?? '').replace(/\/$/, '');
  let token = process.env.IRC_TOKEN ?? '';
  let etiqueta = irc || '(el catálogo de la cara)';

  let base = irc;
  if (!base) {
    // Sin `IRC_URL` se mide el catálogo actual, con la credencial de la cara.
    const { upstreamBase, upstreamToken } = await import('../../lib/governance/catalog-upstream');
    base = upstreamBase();
    if (!base) { console.log('⛔ ni IRC_URL ni GRAVITINO_CATALOG_URI'); process.exit(3); }
    token = await upstreamToken();
    etiqueta = `${base}  (la línea base · 1.2.0)`;
  }

  const h: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
  if (token) h.authorization = `Bearer ${token}`;

  const ctx: Ctx = {
    irc: base, h,
    get: (p) => pedir(`${base}${p}`, { headers: h }),
    post: (p, body, extra) => pedir(`${base}${p}`, { method: 'POST', headers: { ...h, ...extra }, body: JSON.stringify(body) }),
    del: (p) => pedir(`${base}${p}`, { method: 'DELETE', headers: h }),
    ns1: `g13_1n_${marca}`,
    ns2: [`g13_a_${marca}`, `g13_b_${marca}`],
    basura: [],
  };

  console.log(`\n⭐⭐ G·13 · ¿arregla la 1.3.0 lo que nos rompió?`);
  console.log(`   contra: ${etiqueta}\n`);

  const resultados: Array<{ c: Caso; obtenido: string }> = [];
  for (const c of CASOS) {
    process.stdout.write(`   ${c.id} ${c.que.padEnd(48)}`);
    let obtenido: string;
    try { obtenido = await c.ejecutar(ctx); }
    catch (e) { obtenido = `⛔ excepción: ${(e as Error).message.slice(0, 90)}`; }
    console.log(obtenido);
    resultados.push({ c, obtenido });
  }

  console.log('\n── contra la LÍNEA BASE de 1.2.0 ────────────────────────────────');
  for (const { c, obtenido } of resultados) {
    console.log(`   ${c.id} ${c.que}`);
    console.log(`      1.2.0 · ${c.base}`);
    console.log(`      ahora · ${obtenido}\n`);
  }

  // Limpieza. Se hace SIEMPRE: un gate que deja basura contamina la siguiente medición.
  console.log('── limpieza ─────────────────────────────────────────────────────');
  let limpio = 0;
  for (const p of ctx.basura) { const r = await ctx.del(p); if (r.status < 400) limpio++; }
  for (const ns of [[ctx.ns1], ctx.ns2, [ctx.ns2[0]!]]) {
    await ctx.del(`/v1/namespaces/${enc(ns)}`);
  }
  console.log(`   ${limpio}/${ctx.basura.length} tablas retiradas\n`);

  console.log('⚠️  Este gate NO decide solo: dice qué cambia. La decisión de actualizar');
  console.log('    incluye la migración MANUAL del esquema de la base del IRC, el strict');
  console.log('    mode y el cache de metadata por defecto. Ver el análisis de ROI.\n');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
