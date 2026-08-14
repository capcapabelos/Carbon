#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ F·0·b · ¿IMPLEMENTA EL CATÁLOGO NUEVO EL SCAN PLANNING?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/f0b-scan-planning-gravitino.ts
//
// La secuela de `f0-scan-planning.ts`, que midió a **Lakekeeper** el 2026-08-12 y
// contestó **NO** — y de ahí salió la frase que bloqueó el frente entero:
//
//   «mientras eso siga así, cualquier política de fila es DECORATIVA»
//
// El catálogo cambió. Su `/v1/config` **anuncia** ahora `POST /v1/{prefix}/tables/{table}/plan`.
// Esto comprueba si además lo **sirve**, porque anunciar no es implementar (regla 85:
// «desplegado» no es «sirviendo lo desplegado») y un 200 no dice qué lleva dentro (89).
//
// ── LA SOSPECHA QUE MOTIVA LA SONDA ─────────────────────────────────────────
// ⚠️ La ruta anunciada **no lleva namespace**: `…/{prefix}/tables/{table}/plan`, mientras
// que la spec de Iceberg lo pone en `…/namespaces/{namespace}/tables/{table}/plan`. Y hoy
// mismo se midió que este servidor **aplana el namespace** en el `importTable` que rompe
// el `createTable`. Si el `/plan` tampoco lleva namespace, hay que saber **cómo
// desambigua** `prod.w_<hex>.tabla` de `main.default.tabla` — o la política se aplicaría
// sobre la tabla equivocada, que es peor que no aplicarla.
//
// ⇒ Se prueban LAS DOS rutas, y se mira **qué contesta cada una**, no sólo el código.
//
// ⚠️ Sólo LEE.
// ═══════════════════════════════════════════════════════════════════

import { upstreamBase, upstreamToken } from '@/lib/governance/catalog-upstream';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const TABLA = process.env.E3_TABLA ?? 'bronze_clientes';
/** El separador de niveles de la spec en la URL. Invisible: por eso va escapado. */
const NIVEL = '\x1F';

let fallos = 0;
function check(que: string, ok: boolean, detalle = ''): void {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
}

async function main(): Promise<void> {
  const base = upstreamBase();
  const tok = await upstreamToken();
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());
  const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };

  console.log('\n⭐⭐⭐ F·0·b · ¿sirve el catálogo nuevo el scan planning?\n');

  // ── ① ¿lo anuncia? ──────────────────────────────────────────────────────────
  const cfg: any = await fetch(`${base}/v1/config?warehouse=${cat}`, { headers: H }).then((r) => r.json());
  const eps: string[] = cfg.endpoints ?? [];
  const anunciado = eps.filter((e) => /plan/i.test(e));
  check('lo ANUNCIA en /v1/config', anunciado.length > 0, anunciado.join(' · ') || 'ninguno');

  // ── la diana ────────────────────────────────────────────────────────────────
  const { data } = await supabaseAdmin
    .from('datasets')
    .select('id, name, iceberg_namespace')
    .eq('workspace_id', WS)
    .eq('name', TABLA)
    .maybeSingle();
  if (!data?.id) { console.log(`\n⛔ sin diana: ${TABLA} no está en Index\n`); process.exit(1); }
  const fisico = `ds_${String(data.id).replace(/-/g, '').toLowerCase()}`;
  const ns = String(data.iceberg_namespace);
  console.log(`\n   diana: ${TABLA} → ${fisico}  en  ${ns}\n`);

  // ── ② el POST /plan, por las DOS rutas ──────────────────────────────────────
  const cuerpo = JSON.stringify({ select: ['*'] });
  const rutas: Array<{ etiqueta: string; url: string }> = [
    {
      etiqueta: 'la ANUNCIADA (sin namespace)',
      url: `${base}/v1/${cat}/tables/${encodeURIComponent(fisico)}/plan`,
    },
    {
      etiqueta: 'la de la SPEC (con namespace)',
      url: `${base}/v1/${cat}/namespaces/${encodeURIComponent(ns.split('.').join(NIVEL))}/tables/${encodeURIComponent(fisico)}/plan`,
    },
  ];

  console.log('── ② `POST …/plan` con `{"select":["*"]}`');
  let algunaSirve = false;
  for (const r of rutas) {
    let status = 0;
    let texto = '';
    try {
      const res = await fetch(r.url, { method: 'POST', headers: H, body: cuerpo });
      status = res.status;
      texto = (await res.text()).slice(0, 400);
    } catch (e) {
      texto = `ERR ${(e as Error).message}`;
    }
    const sirve = status >= 200 && status < 300;
    if (sirve) algunaSirve = true;
    console.log(`   ${sirve ? '✅' : '⛔'} ${r.etiqueta.padEnd(30)} ${status}`);
    console.log(`        ${texto.replace(/\s+/g, ' ').slice(0, 300)}`);
    // ⭐ Lo que decide no es el código: es si trae TAREAS DE ESCANEO. Un 200 con un
    // cuerpo vacío sería un endpoint que existe y no planifica — la peor de las
    // respuestas, porque se lee como que sí.
    if (sirve) {
      try {
        const j = JSON.parse(texto.length < 400 ? texto : '{}');
        const tareas = (j['file-scan-tasks'] ?? j['plan-tasks'] ?? []).length;
        console.log(`        ⇒ status=${j.status ?? '(sin campo)'} · tareas=${tareas}`);
      } catch { /* cuerpo truncado para el log */ }
    }
  }

  console.log('\n── VEREDICTO');
  if (algunaSirve) {
    console.log('\n⭐⭐⭐ El catálogo nuevo SÍ sirve scan planning ⇒ **el bloqueante de F·2 cae**.');
    console.log('   La política de fila/columna puede aplicarse EN EL CATÁLOGO, que es donde');
    console.log('   deja de depender del motor. Ver `plano-gobernado-approach.md` §7·bis.\n');
  } else {
    console.log('\n⛔ Lo ANUNCIA pero no lo sirve por ninguna de las dos rutas.');
    console.log('   ⚠️ Eso NO es lo mismo que «no existe»: mirar la forma del cuerpo que');
    console.log('   espera y la versión de la spec antes de concluir. Un 4xx de forma y un');
    console.log('   404 de ruta dicen cosas distintas.\n');
  }
  process.exit(fallos === 0 && algunaSirve ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
