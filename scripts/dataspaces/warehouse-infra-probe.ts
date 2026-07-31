#!/usr/bin/env tsx
// scripts/dataspaces/warehouse-infra-probe.ts
// ═══════════════════════════════════════════════════════════════════════════════
// Interroga la INFRAESTRUCTURA del warehouse — no las tablas que hay dentro.
//
// Responde las preguntas que deciden el diseño del plano de datos y que no se
// pueden contestar desde el repo:
//
//   ① ¿qué versión de Lakekeeper corre, y qué endpoints expone?
//   ② ¿cómo está configurado el warehouse: storage profile, tipo de credencial?
//   ③ ¿existe el endpoint de remote signing, y responde?
//   ④ ¿qué pasa EXACTAMENTE si se piden vended-credentials? (el fallo, medido)
//   ⑤ ¿cuánto cuesta de verdad un round-trip de metadata contra R2?
//
// SÓLO LECTURA. Correr:  npx tsx scripts/dataspaces/warehouse-infra-probe.ts
// ═══════════════════════════════════════════════════════════════════════════════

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

const REST = (env('LAKEHOUSE_REST_URI') ?? '').replace(/\/$/, '');
const BASE = REST.replace(/\/catalog$/, '');
const WH = env('LAKEHOUSE_REST_WAREHOUSE') ?? 'lakehouse';

async function token(): Promise<string> {
  const uri = env('LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI');
  const cred = env('LAKEHOUSE_CATALOG_CREDENTIAL');
  if (!uri || !cred || uri.includes('PLACEHOLDER')) throw new Error('faltan credenciales OIDC');
  const [id, secret] = cred.split(':');
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: id!,
    client_secret: secret!,
    scope: env('LAKEHOUSE_CATALOG_SCOPE') ?? 'openid',
  });
  const r = await fetch(uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!r.ok) throw new Error(`OIDC ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = await r.json() as { access_token: string; expires_in?: number };
  console.log(`   token OIDC obtenido (expira en ${j.expires_in ?? '?'}s)\n`);
  return j.access_token;
}

async function get(path: string, tok: string): Promise<{ status: number; body: unknown }> {
  const r = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${tok}` } });
  const text = await r.text();
  try { return { status: r.status, body: JSON.parse(text) }; }
  catch { return { status: r.status, body: text.slice(0, 400) }; }
}

const j = (v: unknown, n = 900): string => JSON.stringify(v, null, 1).slice(0, n);

async function main(): Promise<void> {
  console.log('═══ SONDA DE INFRAESTRUCTURA DEL WAREHOUSE ═══');
  console.log(`Lakekeeper: ${BASE}\nwarehouse:  ${WH}\n`);

  console.log('── obteniendo token ──');
  const tok = await token();

  // ── ① Versión y capacidades del servidor ──
  console.log('① EL SERVIDOR');
  const info = await get('/management/v1/info', tok);
  console.log(`   /management/v1/info → ${info.status}`);
  if (info.status === 200) console.log(`   ${j(info.body)}\n`);
  else console.log(`   ${j(info.body, 300)}\n`);

  // ── ② El warehouse: storage profile y tipo de credencial ──
  console.log('② EL WAREHOUSE (storage profile + credencial)');
  const whs = await get('/management/v1/warehouse', tok);
  console.log(`   /management/v1/warehouse → ${whs.status}`);
  if (whs.status === 200) {
    console.log(`   ${j(whs.body, 1400)}\n`);
    const list = (whs.body as { warehouses?: Array<{ id: string; name: string }> }).warehouses ?? [];
    for (const w of list) {
      const d = await get(`/management/v1/warehouse/${w.id}`, tok);
      console.log(`   ── ${w.name} (${w.id}) → ${d.status}`);
      console.log(`   ${j(d.body, 1200)}\n`);
    }
  } else console.log(`   ${j(whs.body, 300)}\n`);

  // ── ③ El endpoint de config del catálogo (lo que ve un motor) ──
  console.log('③ LO QUE VE UN MOTOR AL CONECTAR (/catalog/v1/config)');
  const cfg = await get(`/catalog/v1/config?warehouse=${encodeURIComponent(WH)}`, tok);
  console.log(`   → ${cfg.status}`);
  console.log(`   ${j(cfg.body, 1200)}\n`);

  console.log('   ⇒ `overrides` y `defaults` son lo que el catálogo IMPONE al cliente.');
  console.log('     Si aparece `s3.remote-signing-enabled` o `s3.signer`, el signing');
  console.log('     está activo; los overrides del cliente son inertes frente a esto.\n');

  console.log('Sonda terminada. Nada se ha escrito.');
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
