#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/sts-gate.ts
//
// ⭐ EL GATE DE §6: ¿el catálogo ENTREGA credenciales temporales a un motor?
// Sustrato: docs/architecture/sustrato-02.md §6
//
// No basta con que `POST /storage` devuelva 200 — eso dice que la credencial del
// ACUÑADOR sirve. Lo que decide si Spark puede repartir trabajo es lo que un
// `loadTable` con delegación devuelve al cliente.
//
// El control negativo está incorporado: la MISMA llamada SIN la cabecera de
// delegación no debe traer credenciales. Sin ese contraste, un `config` con
// claves no prueba que el vending esté haciendo nada.
//
// No imprime secretos: sólo qué claves vienen y el sha256 truncado.
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/sts-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';
import { upstreamToken } from '../../lib/governance/catalog-upstream';

const h = (v?: string) => (v ? createHash('sha256').update(v).digest('hex').slice(0, 12) : '—');
const base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/catalog$/, '').replace(/\/$/, '');

async function cargar(H: Record<string, string>, wh: string, ns: string, tabla: string, delegar: boolean) {
  const r = await fetch(`${base}/catalog/v1/${wh}/namespaces/${ns}/tables/${tabla}`, {
    headers: delegar ? { ...H, 'X-Iceberg-Access-Delegation': 'vended-credentials' } : H,
  });
  if (!r.ok) return { status: r.status, cfg: {} as Record<string, string> };
  return { status: r.status, cfg: ((await r.json()) as any).config ?? {} };
}

async function main() {
  const H = { authorization: `Bearer ${await upstreamToken()}` };

  const wr = await fetch(`${base}/management/v1/warehouse`, { headers: H });
  const { warehouses } = (await wr.json()) as { warehouses: { id: string; name: string }[] };
  const wh = warehouses.find((w) => w.name === (process.env.LAKEHOUSE_REST_WAREHOUSE ?? 'lakehouse'));
  if (!wh) throw new Error('no encuentro el warehouse compartido');

  // `datasets` es de UN SOLO nivel a propósito: los namespaces anidados van con
  // el separador de unidad (%1F) y ese carácter no sobrevive a copiar-pegar.
  const lr = await fetch(`${base}/catalog/v1/${wh.id}/namespaces/datasets/tables`, { headers: H });
  const tabla = (((await lr.json()) as any).identifiers ?? [])[0]?.name;
  if (!tabla) throw new Error('no hay tabla en `datasets` para probar');
  console.log(`warehouse=${wh.name}  tabla=datasets.${tabla}\n`);

  const con = await cargar(H, wh.id, 'datasets', tabla, true);
  const sin = await cargar(H, wh.id, 'datasets', tabla, false);

  const clave = (c: Record<string, string>) =>
    ['s3.access-key-id', 's3.secret-access-key', 's3.session-token'].filter((k) => c[k]);

  console.log(`① CON delegación  → ${con.status}`);
  console.log(`   claves de credencial: ${clave(con.cfg).join(', ') || '(ninguna)'}`);
  console.log(`   access-key-id: ${h(con.cfg['s3.access-key-id'])}`);
  console.log(`   session-token: ${con.cfg['s3.session-token'] ? `presente (${h(con.cfg['s3.session-token'])})` : 'AUSENTE'}`);

  console.log(`\n② SIN delegación (control negativo) → ${sin.status}`);
  console.log(`   claves de credencial: ${clave(sin.cfg).join(', ') || '(ninguna) ✅'}`);

  console.log(`\n${'═'.repeat(58)}`);
  const vende = Boolean(con.cfg['s3.access-key-id'] && con.cfg['s3.session-token']);
  const controlLimpio = clave(sin.cfg).length === 0;

  if (vende && controlLimpio) {
    console.log('🟢 EL CATÁLOGO VENDE. Credencial temporal con session-token, y sólo');
    console.log('   cuando el motor la PIDE. Spark puede repartir trabajo sin llave estática.');
  } else if (vende) {
    console.log('🟡 Vende, pero el control negativo NO está limpio: también entrega');
    console.log('   credenciales sin pedir delegación. Revisar antes de dar §6 por cerrado.');
  } else {
    console.log('🔴 NO vende. `sts-enabled` puede estar a true y aun así no entregar');
    console.log('   nada si la credencial del warehouse no es `cloudflare-r2`.');
    process.exit(1);
  }

  // La otra mitad de «temporal»: que el propio catálogo declare la caducidad.
  const d = (await (await fetch(`${base}/management/v1/warehouse/${wh.id}`, { headers: H })).json()) as any;
  const p = d['storage-profile'] ?? {};
  console.log(`\n   sts-enabled=${p['sts-enabled']}  validez=${p['sts-token-validity-seconds']}s`);
}

main().catch((e) => {
  console.error(`\n${(e as Error).message}`);
  process.exit(1);
});
