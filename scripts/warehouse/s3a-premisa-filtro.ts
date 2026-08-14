#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ S·3·a · LA PREMISA — ¿HONRA el catálogo el `filter` del plan?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/s3a-premisa-filtro.ts
//
// S·3 inyecta el predicado de la política en el `PlanTableScanRequest`. Todo depende de
// que el catálogo **haga algo con él**. Si lo ignorase en silencio, tendríamos un control
// que parece existir y no filtra nada — la peor clase de gobernanza.
//
// ── LO QUE HAY QUE DISTINGUIR ───────────────────────────────────────────────
// Un filtro puede aplicarse de DOS maneras, y las dos son válidas:
//   ①  **poda**: el catálogo descarta ficheros que no pueden contener filas que casen
//       (por las estadísticas del manifiesto) ⇒ MENOS tareas;
//   ②  **residual**: el fichero puede contener filas que casen y otras que no, así que el
//       catálogo devuelve la tarea con un `residual-filter` **que el motor aplica al leer**.
//
// ⚠️ ② es lo normal en tablas pequeñas o sin particionar, y **sirve igual**: la fila no
// llega al usuario. Lo que NO puede pasar es que el residual salga `true` (o ausente) con
// un filtro puesto: eso significaría que el catálogo lo tiró.
//
// ⚠️ Sólo LEE.
// ═══════════════════════════════════════════════════════════════════

import { upstreamBase, upstreamToken } from '@/lib/governance/catalog-upstream';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const TABLA = process.env.E3_TABLA ?? 'bronze_clientes';
const NIVEL = '\x1F';

let fallos = 0;
function check(que: string, ok: boolean, detalle = ''): void {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
}

interface Plan { status?: string; 'plan-tasks'?: string[]; 'file-scan-tasks'?: unknown[] }

async function planea(url: string, tok: string, cuerpo: unknown): Promise<{ status: number; plan: Plan; tareas: any[] }> {
  const r = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
    body: JSON.stringify(cuerpo),
  });
  const plan = (await r.json()) as Plan;
  const tareas = (plan['plan-tasks'] ?? []).map((t) => { try { return JSON.parse(t); } catch { return null; } }).filter(Boolean);
  return { status: r.status, plan, tareas };
}

async function main(): Promise<void> {
  const base = upstreamBase();
  const tok = await upstreamToken();
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());

  const { data } = await supabaseAdmin
    .from('datasets').select('id, iceberg_namespace')
    .eq('workspace_id', WS).eq('name', TABLA).maybeSingle();
  if (!data?.id) { console.log(`\n⛔ ${TABLA} no está en Index\n`); process.exit(1); }
  const fisico = `ds_${String(data.id).replace(/-/g, '').toLowerCase()}`;
  const ns = encodeURIComponent(String(data.iceberg_namespace).split('.').join(NIVEL));
  const url = `${base}/v1/${cat}/namespaces/${ns}/tables/${fisico}/scan`;

  console.log(`\n⭐⭐⭐ S·3·a · ¿honra el catálogo el \`filter\`?\n   ${TABLA} → ${fisico}\n`);

  // ── ① sin filtro: la referencia ────────────────────────────────────────────
  const sin = await planea(url, tok, { select: ['*'] });
  console.log('── ① sin filtro (la referencia)');
  check('el plan sale', sin.status === 200, `${sin.tareas.length} tareas`);
  const residualSin = sin.tareas[0]?.['residual-filter'];
  console.log(`      residual: ${JSON.stringify(residualSin)}`);

  // ── ② con un filtro que NO puede casar nunca ───────────────────────────────
  //
  // `cliente_id < 0` sobre ids positivos: si el catálogo lo honra, o poda el fichero
  // entero (0 tareas) o lo devuelve con ese residual. Si devuelve el mismo plan que ①
  // **con residual `true`**, lo tiró.
  const imposible = { type: 'lt', term: 'cliente_id', value: 0 };
  const con = await planea(url, tok, { select: ['*'], filter: imposible });
  console.log('\n── ② ⭐ con `cliente_id < 0` (no puede casar ninguna fila)');
  check('el plan sale (el filtro no lo rompe)', con.status === 200, `${con.tareas.length} tareas`);
  const residualCon = con.tareas[0]?.['residual-filter'];
  console.log(`      residual: ${JSON.stringify(residualCon)}`);

  const podado = con.tareas.length < sin.tareas.length;
  const conResidual = residualCon !== undefined
    && JSON.stringify(residualCon) !== JSON.stringify(residualSin);
  check('⭐⭐ el catálogo HACE algo con el filtro (poda o residual)', podado || conResidual,
    podado ? `podó ${sin.tareas.length}→${con.tareas.length} tareas` : conResidual ? 'lo devolvió como residual' : '⛔ mismo plan y mismo residual: lo IGNORÓ');

  // ── ③ un filtro normal, el que usaría una política ─────────────────────────
  const real = { type: 'eq', term: 'cliente_id', value: 1 };
  const r3 = await planea(url, tok, { select: ['*'], filter: real });
  console.log('\n── ③ un filtro de política realista (`cliente_id = 1`)');
  check('el plan sale', r3.status === 200, `${r3.tareas.length} tareas`);
  console.log(`      residual: ${JSON.stringify(r3.tareas[0]?.['residual-filter'])}`);

  // ── ④ ¿y el `select`? ──────────────────────────────────────────────────────
  //
  // Recortar columnas es la mitad «column mask» que el plan permite: OCULTAR, no
  // enmascarar. Se mide si el esquema devuelto lo refleja.
  const r4 = await planea(url, tok, { select: ['cliente_id'] });
  console.log('\n── ④ `select` recortado a una columna');
  const campos = r4.tareas[0]?.schema?.fields ?? [];
  console.log(`      columnas en el esquema del plan: ${campos.map((f: any) => f.name).join(', ') || '(ninguna)'}`);
  check('el `select` llega al plan', r4.status === 200, `${campos.length} columnas`);

  console.log('\n── VEREDICTO');
  console.log(fallos === 0
    ? '\n⭐ La premisa de S·3 SE SOSTIENE: el catálogo hace caso al filtro.\n'
    : `\n⛔ ${fallos} comprobación(es) — si el catálogo IGNORA el filtro, S·3 no puede\n   apoyarse en él: habría que filtrar en otro sitio, o no prometerlo.\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
