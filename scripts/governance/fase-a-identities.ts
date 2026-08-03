#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/fase-a-identities.ts
//
// Fase A · ¿Sabe el catálogo QUIÉN es quién?
//
// Hoy `ml-runner`, `duck-server` y `warehouse-writer` comparten un solo service
// account (`lakekeeper-ml-runner`, con el nombre ya rancio). Mientras eso sea
// así, **no hay nada que autorizar de forma distinta**: ni Cedar en el catálogo
// ni la cara REST de Index Catalog pueden separar lo que el emisor no separa.
//
// Esta sonda contesta una pregunta y sólo una: **con esta credencial, ¿como quién
// me ve el catálogo?** Sirve dos veces:
//   · AHORA, para dejar medido el punto de partida;
//   · DESPUÉS de crear las identidades, para verificar CADA una — pasando su
//     credencial por env y comprobando que `whoami` devuelve un id DISTINTO.
//
// SÓLO LECTURA. No crea nada: crear clientes en Keycloak es trabajo de operador.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/fase-a-identities.ts
//   LAKEHOUSE_CATALOG_CREDENTIAL='cliente:secreto' npx tsx scripts/governance/fase-a-identities.ts
// ═══════════════════════════════════════════════════════════════════

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function env(key: string): string | undefined {
  if (process.env[key]) return process.env[key];
  try {
    const f = readFileSync(join(__dirname, '..', '..', '.env.local'), 'utf-8');
    for (const line of f.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && m[1] === key) return m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* noop */ }
  return undefined;
}

const BASE = (env('LAKEHOUSE_REST_URI') ?? '').replace(/\/$/, '').replace(/\/catalog$/, '');

/** Las cuatro identidades que la Fase A tiene que crear (approach §3). */
const OBJETIVO = [
  ['lakekeeper-warehouse-writer', 'crear/soltar tablas · commitear · leer'],
  ['lakekeeper-duck-server', 'LEER — nada más'],
  ['lakekeeper-operator', 'administrar warehouse y permisos'],
  ['lakekeeper-edc (futuro)', 'entregar credenciales, sólo sobre lo compartido'],
] as const;

async function main() {
  console.log('═══ FASE A · IDENTIDADES DEL CATÁLOGO ═══\n');
  const uri = env('LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI');
  const cred = env('LAKEHOUSE_CATALOG_CREDENTIAL');
  if (!uri || !cred || uri.includes('PLACEHOLDER') || cred.includes('PLACEHOLDER')) {
    console.log('❌ faltan credenciales OIDC (LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI / _CREDENTIAL)');
    process.exit(1);
  }
  const [clientId, secret] = cred.split(':');

  const tok = await fetch(uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId!,
      client_secret: secret!,
      scope: env('LAKEHOUSE_CATALOG_SCOPE') ?? 'openid',
    }),
  });
  if (!tok.ok) { console.log(`❌ OIDC ${tok.status}: ${(await tok.text()).slice(0, 200)}`); process.exit(1); }
  const { access_token } = (await tok.json()) as { access_token: string };

  const whoami = () =>
    fetch(`${BASE}/management/v1/whoami`, { headers: { Authorization: `Bearer ${access_token}` } });

  let who = await whoami();
  let body = await who.json().catch(() => ({}));

  // ⭐ 404 `UserNotFound` NO es un fallo del cliente: es que Lakekeeper mantiene
  // su PROPIO registro de principals y este todavía no está en él. El de
  // `ml-runner` se creó solo — su ficha lo dice: `"last-updated-with":
  // "config-call-creation"`. O sea que un principal se da de alta la primera vez
  // que hace una llamada REAL al catálogo, que es justo lo que hará el servicio
  // al arrancar con su credencial.
  //
  // La sonda no lo hace por su cuenta (sigue siendo de sólo lectura) salvo que se
  // lo pidan: dar de alta un principal es una escritura, y una sonda que muta
  // sin avisar es una sonda en la que no se puede confiar.
  if (who.status === 404 && /UserNotFound/i.test(JSON.stringify(body))) {
    if (process.env.FASE_A_PROVISION === 'true') {
      const wh = env('LAKEHOUSE_REST_WAREHOUSE') ?? 'lakehouse';
      const cfg = await fetch(`${BASE}/catalog/v1/config?warehouse=${encodeURIComponent(wh)}`, {
        headers: { Authorization: `Bearer ${access_token}` },
      });
      console.log(`   (alta por config-call → ${cfg.status})`);
      who = await whoami();
      body = await who.json().catch(() => ({}));
    } else {
      console.log('ℹ️  El cliente FUNCIONA y su identidad es distinta, pero Lakekeeper');
      console.log('   aún no lo tiene en su registro de principals. Se da de alta solo');
      console.log('   en la primera llamada al catálogo — la que hará el servicio al');
      console.log('   arrancar. Para hacerlo ahora y verificarlo:\n');
      console.log('   FASE_A_PROVISION=true LAKEHOUSE_CATALOG_CREDENTIAL=… npx tsx scripts/governance/fase-a-identities.ts\n');
    }
  }

  console.log(`cliente OIDC : ${clientId}`);
  console.log(`whoami       : ${who.status}`);
  console.log(`identidad    : ${JSON.stringify(body)}\n`);

  // El estado que hace inútil cualquier política.
  if (clientId === 'lakekeeper-ml-runner' || /ml-runner/.test(String((body as any)?.name ?? ''))) {
    console.log('⚠️  ESTE ES EL SERVICE ACCOUNT COMPARTIDO.');
    console.log('    ml-runner, duck-server y warehouse-writer hablan con el catálogo');
    console.log('    con esta MISMA identidad ⇒ no hay nada que autorizar de forma distinta,');
    console.log('    y en un incidente los logs no distinguen quién hizo qué.\n');
  }

  const authz = await fetch(`${BASE}/management/v1/info`, {
    headers: { Authorization: `Bearer ${access_token}` },
  });
  const info = (await authz.json().catch(() => ({}))) as { 'authz-backend'?: string };
  console.log(`authz-backend: ${info['authz-backend'] ?? '?'}`);
  if (info['authz-backend'] === 'allow-all') {
    console.log('    ⇒ con `allow-all`, separar identidades NO cambia el comportamiento.');
    console.log('      Es exactamente lo que la hace la fase sin riesgo: se puede hacer HOY.\n');
  }

  console.log('── Lo que falta crear (trabajo de operador, en Keycloak) ──');
  for (const [id, puede] of OBJETIVO) console.log(`   · ${id.padEnd(32)} ${puede}`);
  console.log('\n   Verificación por identidad, una a una:');
  console.log("   LAKEHOUSE_CATALOG_CREDENTIAL='<cliente>:<secreto>' npx tsx scripts/governance/fase-a-identities.ts");
  console.log('   ⇒ cada una debe devolver un `id` DISTINTO en whoami.');
  console.log('\n   ⚠️  Y el orden importa: crear las identidades y repartirlas ANTES de');
  console.log('       tocar `authz-backend`. Al revés deja el warehouse inaccesible.');
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
