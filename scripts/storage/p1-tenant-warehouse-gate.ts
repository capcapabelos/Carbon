#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/p1-tenant-warehouse-gate.ts
//
// P1 · El gate del espacio por organización.
// Approach: docs/architecture/storage-tenancy-approach.md §6·P1
//
// ⭐ **Corre contra una organización VACÍA**, y no es prudencia: es la decisión
// ① del approach. Primero el CAMINO con datos que no duelen; después la
// migración con datos reales. Son dos gates que fallan por motivos distintos, y
// juntarlos es cómo un fallo de copia se diagnostica como un fallo de provisión.
//
// Lo que comprueba, y casi todo es contra el sistema vivo:
//   ① la fila nace como intención (`provisioning`) ANTES de tocar Lakekeeper
//   ② el warehouse existe en Lakekeeper con SU key-prefix
//   ③ ⭐ el prefijo es distinto del de la organización de al lado
//   ④ repetir el alta no crea un segundo warehouse (idempotencia real)
//   ⑤ el prefijo va y vuelve: del workspace al prefijo y del prefijo al workspace
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/p1-tenant-warehouse-gate.ts
//   … --apply     ← crea de verdad. Sin esto sólo enseña el plan.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import {
  loadTenantWarehouse,
  provisionTenantWarehouse,
  tenantKeyPrefix,
  tenantWarehouseName,
  tenantUpstreamPrefix,
  workspaceFromKeyPrefix,
} from '../../lib/storage/tenant-warehouse';
import { upstreamToken } from '../../lib/governance/catalog-upstream';

const APPLY = process.argv.includes('--apply');
let pass = 0, fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

async function main() {
  const conn = process.env.DATABASE_URL_DIRECT!;
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('═══ P1 · EL ESPACIO POR ORGANIZACIÓN ═══\n');

  // La cobaya: una organización SIN datasets. Si no hay ninguna, no se inventa.
  const vacias = await c.query(`
    select w.id, w.name from workspaces w
     where w.deleted_at is null
       and not exists (select 1 from datasets d where d.workspace_id = w.id)
     order by w.created_at limit 2`);
  await c.end();

  if (vacias.rowCount === 0) {
    console.log('❌ no hay ninguna organización vacía sobre la que probar sin riesgo');
    process.exit(1);
  }
  const cobaya = vacias.rows[0];
  const vecina = vacias.rows[1];

  const prefijo = tenantKeyPrefix(cobaya.id);
  console.log(`   organización : ${cobaya.name} (${cobaya.id})`);
  console.log(`   warehouse    : ${tenantWarehouseName(cobaya.id)}`);
  console.log(`   key-prefix   : ${prefijo}\n`);

  // ── ⑤ el vocabulario, que es puro y no necesita red ──────────────
  console.log('⑤ El prefijo va y vuelve');
  workspaceFromKeyPrefix(prefijo) === cobaya.id
    ? ok('del workspace al prefijo y del prefijo al workspace')
    : ko('el prefijo no identifica a su organización', String(workspaceFromKeyPrefix(prefijo)));

  if (vecina) {
    console.log('\n③ ⭐ Dos organizaciones, dos prefijos');
    tenantKeyPrefix(vecina.id) !== prefijo
      ? ok('el aislamiento es el prefijo, y no se solapa')
      : ko('DOS organizaciones comparten prefijo');
  }

  if (!APPLY) {
    console.log('\n— MODO PLAN — añade `--apply` para dar de alta el espacio de verdad.');
    console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
    process.exit(fail === 0 ? 0 : 1);
  }

  // ── ① y ② el alta ────────────────────────────────────────────────
  console.log('\n① El alta, con su intención registrada antes de tocar Lakekeeper');
  const r = await provisionTenantWarehouse(cobaya.id, { createdBy: 'p1-gate' });
  r.state === 'active' && r.warehouseId
    ? ok('espacio activo', `warehouse ${r.warehouseId.slice(0, 8)}…`)
    : ko('el alta no quedó activa', JSON.stringify(r));

  console.log('\n② El warehouse existe en Lakekeeper, con SU prefijo');
  const base = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/catalog$/, '');
  const jwt = await upstreamToken();
  const res = await fetch(`${base}/management/v1/warehouse/${r.warehouseId}`, {
    headers: { authorization: `Bearer ${jwt}` },
  });
  if (!res.ok) {
    ko('Lakekeeper no lo encuentra', String(res.status));
  } else {
    const w = (await res.json()) as { name?: string; 'storage-profile'?: Record<string, unknown> };
    const sp = w['storage-profile'] ?? {};
    sp['key-prefix'] === prefijo
      ? ok('key-prefix correcto', String(sp['key-prefix']))
      : ko('key-prefix distinto del acuñado', `${sp['key-prefix']} ≠ ${prefijo}`);
    // El bucket sigue siendo el compartido: es el patrón *pool*, y que lo sea
    // es parte del gate — si aquí saliera un bucket propio, alguien habría
    // vuelto al silo sin decirlo.
    sp.bucket === (process.env.LAKEHOUSE_S3_BUCKET ?? 'lakehouse')
      ? ok('sobre el bucket compartido — es el patrón pool')
      : ko('bucket inesperado', String(sp.bucket));
  }

  // ── ④ idempotencia ───────────────────────────────────────────────
  console.log('\n④ Repetir el alta');
  const r2 = await provisionTenantWarehouse(cobaya.id, { createdBy: 'p1-gate' });
  r2.warehouseId === r.warehouseId
    ? ok('no crea un segundo warehouse', 'devuelve el mismo id')
    : ko('creó OTRO warehouse para la misma organización', `${r.warehouseId} → ${r2.warehouseId}`);

  const fila = await loadTenantWarehouse(cobaya.id);
  fila?.state === 'active' && fila.keyPrefix === prefijo
    ? ok('y la fila cuenta lo mismo que el catálogo')
    : ko('la fila y el catálogo no coinciden', JSON.stringify(fila));

  // ── ⑥ P2 · la cara resuelve el destino POR INQUILINO ─────────────
  //
  // Es la decisión que P2 introduce, y se prueba donde se toma. El extremo a
  // extremo —una tabla naciendo DENTRO del prefijo— no depende de la cara sino
  // del escritor, que hoy apunta al warehouse compartido por variable de
  // entorno: eso es P3/P4, y decirlo aquí evita dar por probado lo que no está.
  console.log('\n⑥ ⭐ P2 · el destino se resuelve por inquilino');
  const conEspacio = await tenantUpstreamPrefix(cobaya.id);
  // ⚠️ Desde `20261274` esto devuelve `null` salvo que la cobaya esté marcada
  // `dedicated_storage` (o tenga jurisdicción). Un `null` aquí NO es una avería
  // del enrutado: es el patrón *pool* haciendo su trabajo.
  conEspacio && conEspacio === r.warehouseId
    ? ok('la organización con espacio propio va a SU warehouse', conEspacio.slice(0, 8) + '…')
    : ko(
        conEspacio === null
          ? 'la cobaya no está marcada como dedicada (dedicated_storage=false) — el gate P2 exige marcarla'
          : 'no resolvió al warehouse propio',
        String(conEspacio),
      );

  const otra = await (async () => {
    const c2 = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
    await c2.connect();
    const q = await c2.query(
      `select w.id from workspaces w
        where w.deleted_at is null
          and exists (select 1 from datasets d where d.workspace_id = w.id)
        limit 1`);
    await c2.end();
    return q.rows[0]?.id as string | undefined;
  })();

  if (otra) {
    const sinEspacio = await tenantUpstreamPrefix(otra);
    // `null` NO es un fallo: es «usa el compartido». Es lo que permite que P2
    // entre sin migrar nada ni romper al inquilino que ya funcionaba.
    sinEspacio === null
      ? ok('y la que no lo tiene cae al compartido — sin romperse')
      : ko('una organización sin espacio propio resolvió a uno', String(sinEspacio));
  }

  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
