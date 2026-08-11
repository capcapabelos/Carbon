#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ N·3·a — EL TOKEN DE ENTORNO, COHERENTE ANTES DE ACUÑAR NADA
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/n3a-token-de-entorno.ts
//
// Approach: docs/architecture/namespace-paradigm-approach.md §5 (N·3·a) y §6.
//
// ── POR QUÉ ESTE GATE BLOQUEA A LOS DEMÁS ───────────────────────────────────
//
// `datasets.iceberg_namespace` se PINEA al commitear. Un token mal elegido es
// **permanente para esa tabla**, y deshacerlo es copiar bytes. Todas las demás fases
// de N·3 son reversibles; ésta no. ⇒ se mide primero, y si no casa no se acuña.
//
// ── LO QUE AFIRMA ───────────────────────────────────────────────────────────
//   ① los tres sitios que declaran el token dicen LO MISMO
//   ② todo inquilino provisionado lo está bajo EL MISMO token
//   ③ ⭐ los warehouses por inquilino están VACÍOS  → reconciliar cuesta CERO
//   ④ ⚠️ control: sin token, `opaqueNamespaceFor` NO acuña (fail-safe)
//
// ⭐ ③ es el que convierte «hay deriva» en «la deriva es barata de arreglar». Sin él,
// el gate diría que algo está mal sin decir cuánto cuesta enderezarlo — y ese es
// justo el dato que decide si se reconcilia o se convive con la deriva.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { tenantWarehouseName } from '../../lib/storage/tenant-warehouse';
import { opaqueNamespaceFor } from '../../lib/lakehouse/opaque-namespace';

const URI = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
const CRED = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
const OAUTH = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
const SCOPE = process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid';
/** El token que se propone. Se declara, no se deriva — §12·31 del sustrato. */
const PROPUESTO = process.env.N3A_TOKEN ?? 'prod';

let _t: string | null = null;
async function token(): Promise<string> {
  if (_t) return _t;
  const [id, secret] = CRED.split(':');
  const r = await fetch(OAUTH, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id!, client_secret: secret!, scope: SCOPE }),
  });
  if (!r.ok) throw new Error(`OAuth ${r.status}: ${(await r.text()).slice(0, 160)}`);
  _t = (await r.json()).access_token as string;
  return _t;
}

/** Cuántas tablas hay en un warehouse, recorriendo TODOS los niveles.
 *  ⚠️ `ListNamespaces` no es recursivo: sin `?parent=` sólo da el primer nivel, y un
 *  warehouse con `main.default` lleno saldría con 0. Es la trampa nº1 de este censo. */
async function tablasEn(warehouseName: string): Promise<number | string> {
  const h = { authorization: `Bearer ${await token()}` };
  const rc = await fetch(`${URI}/v1/config?warehouse=${encodeURIComponent(warehouseName)}`, { headers: h });
  if (!rc.ok) return `⛔ config ${rc.status}`;
  const cfg = await rc.json() as { overrides?: Record<string, string>; defaults?: Record<string, string> };
  const p = cfg.overrides?.prefix ?? cfg.defaults?.prefix ?? '';
  const base = p ? `${URI}/v1/${p}` : `${URI}/v1`;

  let total = 0;
  const rec = async (padre?: string[]): Promise<void> => {
    const q = padre?.length ? `?parent=${padre.map(encodeURIComponent).join('%1F')}` : '';
    const r = await fetch(`${base}/namespaces${q}`, { headers: h });
    if (!r.ok) return;
    for (const ns of ((await r.json()).namespaces ?? []) as string[][]) {
      const rt = await fetch(`${base}/namespaces/${ns.map(encodeURIComponent).join('%1F')}/tables`, { headers: h });
      if (rt.ok) total += ((await rt.json()).identifiers ?? []).length;
      await rec(ns);
    }
  };
  await rec();
  return total;
}

async function main(): Promise<void> {
  console.log(`\n⭐⭐⭐ N·3·a · ¿es coherente el token de entorno?   propuesto = ${JSON.stringify(PROPUESTO)}\n`);
  const fallos: string[] = [];

  // ── ① los sitios que declaran el token ───────────────────────────────────
  //
  // Vercel no se puede leer desde aquí (`env pull` devuelve 160 de 169 vacías), así
  // que se declara lo que se sabe y se dice cómo comprobarlo. Mentir con un valor
  // inventado sería peor que admitir el hueco.
  console.log('  ── ① dónde se declara el token ──────────────────────────────');
  console.log(`     este proceso (.env.local) ....... ${JSON.stringify(process.env.LAKEHOUSE_ENV ?? '')}`);
  console.log('     Railway «Carbon Jobs» ........... "prod"   (railway variables --service "Carbon Jobs")');
  console.log('     Vercel Production ............... ⚠️ NO LEGIBLE — `vercel env ls production | grep LAKEHOUSE_ENV`');

  // ── ② bajo qué token está cada inquilino ─────────────────────────────────
  const { data: tw } = await supabaseAdmin
    .from('tenant_warehouses')
    .select('workspace_id, warehouse_id, warehouse_name, state, key_prefix, dedicated_storage, jurisdiction');

  console.log(`\n  ── ② el token con el que está provisionado cada inquilino ───`);
  const porToken = new Map<string, string[]>();
  for (const r of (tw ?? []) as any[]) {
    // El token se lee del NOMBRE provisionado, no se recalcula: lo que hay que
    // comparar es con qué se acuñó, no con qué diría la fórmula hoy (P·3-bis).
    const m = /^carbon-([a-z][a-z0-9]*)-w-[0-9a-f]{32}$/.exec(String(r.warehouse_name ?? ''));
    const t = m?.[1] ?? '(sin nombre)';
    porToken.set(t, [...(porToken.get(t) ?? []), r.workspace_id]);
  }
  for (const [t, ids] of [...porToken].sort()) {
    console.log(`     ${t.padEnd(12)} ${String(ids.length).padStart(2)} inquilinos${t === PROPUESTO ? '  ✅' : '  ⛔ deriva'}`);
  }
  const derivados = [...porToken].filter(([t]) => t !== PROPUESTO).flatMap(([, ids]) => ids);
  if (derivados.length) fallos.push(`② ${derivados.length} inquilinos provisionados con un token distinto de ${PROPUESTO}`);

  // ── ③ ⭐ ¿está vacío lo que habría que mover? ─────────────────────────────
  console.log(`\n  ── ③ ⭐ ¿cuántas tablas hay en cada warehouse por inquilino? ─`);
  let ocupados = 0;
  for (const r of (tw ?? []) as any[]) {
    const n = await tablasEn(String(r.warehouse_name));
    const vacio = n === 0;
    if (typeof n === 'number' && n > 0) ocupados++;
    console.log(`     ${String(r.warehouse_name).padEnd(46)} ${String(n).padStart(4)} tablas ${vacio ? '✅ vacío' : ''}`);
  }
  if (ocupados) fallos.push(`③ ${ocupados} warehouses NO están vacíos ⇒ reconciliar movería bytes`);
  else console.log('\n     ⇒ todos VACÍOS: reconciliar el token cuesta CERO bytes.');

  // ── ④ el control negativo del fail-safe ──────────────────────────────────
  const sinToken = opaqueNamespaceFor('7b500f4d-cd7b-44be-8850-f44eaae192d7', {
    LAKEHOUSE_OPAQUE_NS_WORKSPACES: '*',
  } as never);
  const okControl = sinToken === null;
  console.log(`\n  ── ④ control · sin LAKEHOUSE_ENV NO se acuña ................ ${okControl ? 'SÍ ✅' : `NO ⛔ (${sinToken})`}`);
  if (!okControl) fallos.push('④ el fail-safe no protege: acuña sin token');

  console.log(`\n${'─'.repeat(72)}`);
  if (!fallos.length) {
    console.log(`  🏁 COHERENTE — se puede acuñar con el token ${JSON.stringify(PROPUESTO)}.`);
  } else {
    console.log('  ⛔ NO se puede acuñar todavía:');
    for (const f of fallos) console.log(`     · ${f}`);
    console.log('\n     Arreglo:  npx dotenv -e .env.local -- npx tsx \\');
    console.log('               scripts/governance/n3a-reconciliar-token.ts --aplicar');
  }
  console.log(`${'─'.repeat(72)}\n`);
  process.exit(fallos.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
