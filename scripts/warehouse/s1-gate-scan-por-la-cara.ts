#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ S·1 · GATE — ¿enruta LA CARA el scan planning, y lo gobierna?
//
//   CARA_CREDENTIAL="$(kubectl get secret carbon-catalog-oauth-editor -n spark \
//     -o jsonpath='{.data.credential}' | base64 -d)" \
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/s1-gate-scan-por-la-cara.ts
//
// ── POR QUÉ ESTE CANARY NO ES POR `runQuery` ────────────────────────────────
// La regla de la casa dice canarizar por el camino del producto. Aquí **el camino del
// producto ES éste**: el `/scan` no lo pide el usuario, lo pide **el motor**. Hasta S·2
// —cuando la cara anuncie `scan-planning-mode: server`— Spark ni siquiera lo intentará,
// así que un canary por `runQuery` no tocaría esta ruta ni con el cambio desplegado.
//
// ⇒ Se reproduce al MOTOR: mismo emisor y **misma credencial que usa `spark-bridge`**
// (`carbon-catalog-oauth-editor`). Un token cualquiera del realm no vale: la cara
// autoriza por principal, y medir con otro sujeto mediría otra cosa.
//
// ── LO QUE AFIRMA ───────────────────────────────────────────────────────────
//   ①  la cara ENRUTA `POST …/tables/{t}/scan` (hoy, sin desplegar, debe dar 404)
//   ②  ⭐ devuelve un plan real: `status` y `plan-tasks`
//   ③  ⭐ acepta el nombre LÓGICO y lo traduce (es lo que el motor manda)
//   ④  ⭐⭐ CONTROL NEGATIVO CRUZADO: la misma tabla bajo el prefijo de OTRO inquilino
//       NO devuelve plan. Sin esto, ② sólo prueba que planifica — no que gobierna.
//   ⑤  ⛔ y que abrir el scan NO abrió `/credentials` por la misma puerta
//
// ⚠️ Sólo LEE. Un plan de escaneo no modifica nada.
// ═══════════════════════════════════════════════════════════════════

import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const CARA = (process.env.CARA_URI ?? 'https://app.paladio.io/api/iceberg').replace(/\/$/, '');
const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const TABLA = process.env.E3_TABLA ?? 'bronze_clientes';
const NIVEL = '\x1F';
/** El inquilino del control negativo: existe y NO es el nuestro. */
const AJENO = process.env.S1_WS_AJENO ?? 'w_00000000000000000000000000000000';

let fallos = 0;
function check(que: string, ok: boolean, detalle = ''): void {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
}

async function tokenDeMotor(): Promise<string> {
  const cred = (process.env.CARA_CREDENTIAL ?? '').trim();
  const uri = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
  const i = cred.indexOf(':');
  if (i < 1 || !uri) {
    throw new Error(
      'falta CARA_CREDENTIAL (client_id:secret del motor). Obtenla con:\n' +
      "  kubectl get secret carbon-catalog-oauth-editor -n spark -o jsonpath='{.data.credential}' | base64 -d",
    );
  }
  const r = await fetch(uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: cred.slice(0, i),
      client_secret: cred.slice(i + 1),
      scope: process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid',
    }),
  });
  if (!r.ok) throw new Error(`el emisor rechazó la credencial del motor: ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

async function main(): Promise<void> {
  const tok = await tokenDeMotor();
  const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };
  const mio = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());

  const { data } = await supabaseAdmin
    .from('datasets')
    .select('name, iceberg_namespace')
    .eq('workspace_id', WS).eq('name', TABLA).maybeSingle();
  if (!data) { console.log(`\n⛔ ${TABLA} no está en Index\n`); process.exit(1); }
  const ns = encodeURIComponent(String(data.iceberg_namespace).split('.').join(NIVEL));

  console.log(`\n⭐⭐⭐ S·1 · ¿enruta la cara el scan?\n   cara=${CARA}\n   tabla=${TABLA} (nombre LÓGICO) en ${data.iceberg_namespace}\n`);

  // ── ①②③ el scan por la cara ────────────────────────────────────────────────
  const url = `${CARA}/v1/${mio}/namespaces/${ns}/tables/${encodeURIComponent(TABLA)}/scan`;
  const r = await fetch(url, { method: 'POST', headers: H, body: JSON.stringify({ select: ['*'] }) });
  const texto = await r.text();

  console.log('── ①②③ `POST …/tables/{tabla lógica}/scan` por LA CARA');
  check('la cara lo enruta (no 404)', r.status !== 404, `HTTP ${r.status}`);
  check('devuelve un plan', r.ok, r.ok ? '' : texto.replace(/\s+/g, ' ').slice(0, 180));
  if (r.ok) {
    try {
      const j = JSON.parse(texto) as { status?: string; 'plan-tasks'?: unknown[]; 'file-scan-tasks'?: unknown[] };
      const tareas = (j['plan-tasks'] ?? j['file-scan-tasks'] ?? []).length;
      check('trae `status` y tareas de escaneo', Boolean(j.status) && tareas >= 0,
        `status=${j.status} · tareas=${tareas}`);
    } catch {
      check('trae `status` y tareas de escaneo', false, 'el cuerpo no es JSON');
    }
  }

  // ── ④ EL CONTROL NEGATIVO CRUZADO ──────────────────────────────────────────
  //
  // Regla 87: enrutar no es aislar. Sin esto, ② sólo prueba que el catálogo planifica.
  console.log('\n── ④ ⭐⭐ CONTROL CRUZADO · la misma tabla bajo el prefijo de OTRO inquilino');
  const urlAjena = `${CARA}/v1/${AJENO}/namespaces/${ns}/tables/${encodeURIComponent(TABLA)}/scan`;
  const ra = await fetch(urlAjena, { method: 'POST', headers: H, body: JSON.stringify({ select: ['*'] }) });
  const ta = await ra.text();

  // ⚠️⚠️ **Y aquí se aplica la regla 80 a esta misma sonda.** Mientras la cara no enrute
  // el scan, esta petición devuelve 404 «operación no gobernada» — o sea que el control
  // pasaría **por la razón equivocada**: no porque se niegue el acceso ajeno, sino porque
  // la ruta no existe. Un control negativo que aprueba por el motivo que sea no controla
  // nada. Así que se exige que el rechazo sea de GOBIERNO, no de enrutado.
  const noGobernada = /operaci[oó]n no gobernada/i.test(ta);
  const filtrado = !ra.ok && !noGobernada;
  check('NO devuelve plan para el inquilino ajeno (y por GOBIERNO, no por 404 de ruta)',
    filtrado,
    ra.ok ? '⛔ devolvió un plan: el scan NO está gobernado'
      : noGobernada ? `HTTP ${ra.status} pero «no gobernada» ⇒ NO CONCLUYENTE hasta desplegar`
        : `HTTP ${ra.status}`);

  // ── ⑤ lo que abrir el scan no abrió ────────────────────────────────────────
  console.log('\n── ⑤ ⛔ abrir el scan no abrió los otros sufijos');
  const rc = await fetch(`${CARA}/v1/${mio}/namespaces/${ns}/tables/${encodeURIComponent(TABLA)}/credentials`,
    { method: 'GET', headers: H });
  check('`/credentials` sigue cerrado', !rc.ok, `HTTP ${rc.status}`);

  console.log('\n── VEREDICTO');
  console.log(fallos === 0
    ? '\n⭐ S·1 VERDE: la cara enruta el scan, lo traduce y lo GOBIERNA.\n   ⇒ se puede pasar a S·2 (anunciar `scan-planning-mode`).\n'
    : `\n⛔ S·1: ${fallos} comprobación(es).\n   ⚠️ Si ① dice 404, lo más probable es que el cambio NO esté desplegado:\n      vive en la cara (Vercel) y este gate apunta a ${CARA}.\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
