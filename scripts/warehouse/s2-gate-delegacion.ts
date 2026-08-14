#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ S·2 · GATE — ¿ANUNCIA la cara la delegación, y el motor la USA sin cambiar nada?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/s2-gate-delegacion.ts
//
// S·2 cambia **el comportamiento del motor**: con el endpoint de plan anunciado, un
// cliente Iceberg 1.11 deja de leer los manifiestos y le pide el plan al servidor. Eso es
// lo que hace que la política de fila pueda vivir en el catálogo… y también lo que puede
// romper una lectura que hoy funciona.
//
// ── EL CONTROL QUE DE VERDAD IMPORTA ────────────────────────────────────────
// ⭐⭐ **Las mismas filas.** Sin política de por medio, delegar la planificación **no
// puede cambiar el resultado**. Si cambia, no es «gobernanza»: es que la traducción se
// rompió. Por eso el gate compara ANTES y DESPUÉS sobre las mismas consultas.
//
// ── LO QUE AFIRMA ───────────────────────────────────────────────────────────
//   ①  el `/v1/config` de la cara declara los endpoints que SIRVE (ya no `[]`)
//   ②  el del scan planning aparece **sólo si el canary está encendido** para el inquilino
//   ③  ⭐ y lo anunciado **es la ruta de la SPEC** (`…/tables/{table}/plan`)
//   ④  ⭐⭐ las lecturas devuelven **las mismas filas** que sin delegar
//
// ⚠️ ③ no es cosmético: si se anunciara `/scan` —la ruta interna de Gravitino— el cliente
// pediría una ruta que la spec no define. Anunciar mal es el error que nos costó una tarde.
//
// ⏭️ Falta una quinta pata que este gate NO puede dar solo — que el catálogo REGISTRE el
// plan. Se comprueba con:
//   kubectl exec deploy/gravitino-server -n catalog -c gravitino-server -- \
//     sh -c 'grep -c "Plan table scan" /root/gravitino/logs/gravitino-server.log'
// Si el contador no sube tras una lectura, el motor NO delegó por mucho que se anuncie.
//
// ⚠️ Sólo LEE.
// ═══════════════════════════════════════════════════════════════════

import { runQuery } from '../../lib/compute/junction';
import { ENDPOINT_SCAN_PLANNING } from '@/lib/governance/catalog-route';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';

const CARA = (process.env.CARA_URI ?? 'https://app.paladio.io/api/iceberg').replace(/\/$/, '');
const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const USER = process.env.E3_USER ?? '00000000-0000-0000-0000-000000000000';

/** Las consultas del control: sin política, su resultado NO puede cambiar. */
const CONSULTAS = [
  'SELECT COUNT(*) AS n FROM bronze_clientes',
  'SELECT COUNT(*) AS n FROM fighter_jets',
  'SELECT COUNT(*) AS n FROM karma.test.order_items',
];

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
      'falta CARA_CREDENTIAL. Obtenla con:\n' +
      "  kubectl get secret carbon-catalog-oauth-editor -n spark -o jsonpath='{.data.credential}' | base64 -d",
    );
  }
  const r = await fetch(uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: cred.slice(0, i), client_secret: cred.slice(i + 1),
      scope: process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid',
    }),
  });
  if (!r.ok) throw new Error(`el emisor rechazó la credencial del motor: ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

async function filas(sql: string): Promise<string> {
  const r = await runQuery(sql, { userId: USER, workspaceId: WS }, { maxRows: 5 });
  const fila = (r as { rows?: Array<Record<string, unknown>> })?.rows?.[0] ?? {};
  return JSON.stringify(fila);
}

async function main(): Promise<void> {
  const tok = await tokenDeMotor();
  const prefijo = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());

  console.log(`\n⭐⭐⭐ S·2 · ¿anuncia la cara la delegación?\n   cara=${CARA}\n`);

  // ── ①②③ el anuncio ─────────────────────────────────────────────────────────
  const rc = await fetch(`${CARA}/v1/config?warehouse=${prefijo}`, {
    headers: { authorization: `Bearer ${tok}` },
  });
  const cfg = (await rc.json()) as { endpoints?: string[]; overrides?: Record<string, string> };
  const eps = cfg.endpoints ?? [];

  console.log('── ①②③ el `/v1/config` de la cara');
  check('declara los endpoints que sirve (ya no `[]`)', eps.length > 0, `${eps.length} endpoints`);
  const anunciaPlan = eps.includes(ENDPOINT_SCAN_PLANNING);
  const canary = (process.env.SCAN_PLANNING_WORKSPACES ?? '').trim();
  const esperado = canary === '*' || canary.toLowerCase().split(',').map((s) => s.trim()).includes(WS.toLowerCase());
  check(`el scan planning se anuncia SÓLO con canary (local dice: ${esperado ? 'sí' : 'no'})`,
    anunciaPlan === esperado,
    anunciaPlan ? 'anunciado' : 'no anunciado');
  if (anunciaPlan) {
    check('⭐ y con la ruta de la SPEC (`…/tables/{table}/plan`)',
      eps.some((e) => e.endsWith('/tables/{table}/plan')),
      ENDPOINT_SCAN_PLANNING);
  }
  console.log(`      ${eps.slice(0, 3).join(' · ')}${eps.length > 3 ? ' …' : ''}`);

  // ── ④ LAS MISMAS FILAS ─────────────────────────────────────────────────────
  //
  // ⚠️ El valor de referencia NO se calcula aquí: se PASA (`S2_ESPERADO`). Medir el
  // «antes» y el «después» en la misma corrida, con el mismo despliegue, no compararía
  // nada — sería el mismo camino dos veces.
  console.log('\n── ④ ⭐⭐ las MISMAS filas que sin delegar');
  const esperados: Record<string, string> = process.env.S2_ESPERADO
    ? JSON.parse(process.env.S2_ESPERADO)
    : {};
  const obtenidos: Record<string, string> = {};
  for (const sql of CONSULTAS) {
    try {
      obtenidos[sql] = await filas(sql);
      const ref = esperados[sql];
      if (ref === undefined) {
        console.log(`   🔍 ${sql}  →  ${obtenidos[sql]}   (sin referencia: se ESTABLECE)`);
      } else {
        check(`${sql}`, obtenidos[sql] === ref, obtenidos[sql] === ref ? obtenidos[sql] : `esperaba ${ref}, vino ${obtenidos[sql]}`);
      }
    } catch (e) {
      check(`${sql}`, false, (e as Error).message.replace(/\s+/g, ' ').slice(0, 160));
    }
  }

  if (!process.env.S2_ESPERADO) {
    console.log('\n   ⇒ Guarda esta línea y vuelve a correr el gate DESPUÉS de encender el canary:');
    console.log(`   S2_ESPERADO='${JSON.stringify(obtenidos)}'`);
  }

  console.log('\n── VEREDICTO');
  console.log(fallos === 0
    ? '\n⭐ S·2: el anuncio es correcto y las lecturas no cambiaron.\n' +
      '   ⏭️ Falta confirmar que el catálogo REGISTRA el plan (ver la cabecera).\n'
    : `\n⛔ S·2: ${fallos} comprobación(es).\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
