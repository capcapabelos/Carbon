#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/p3-born-in-tenant-gate.ts
//
// P3 · ⭐ **EL GATE QUE DE VERDAD DEMUESTRA EL AISLAMIENTO.**
// Approach: docs/architecture/storage-tenancy-approach.md §6·P3
//
// Todo lo anterior —la fila, el warehouse, el prefijo, la cara resolviendo por
// inquilino— se puede tener entero y **seguir escribiendo en el espacio
// compartido sin que nada falle**. La escritura devuelve 200, la tabla existe,
// la consulta funciona. Lo único que no cuadra es dónde están los bytes, y eso
// no se ve desde ninguna pantalla.
//
// Por eso este gate no mira configuración: **mira el `metadata-location` de una
// tabla recién nacida** y comprueba que empieza por el prefijo de su
// organización. Es la única evidencia que no se puede fingir.
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/p3-born-in-tenant-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { loadTenantWarehouse, tenantKeyPrefix } from '../../lib/storage/tenant-warehouse';

let pass = 0, fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

async function main() {
  const c = new Client({ connectionString: process.env.DATABASE_URL_DIRECT!, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const q = await c.query(`select workspace_id, warehouse_name, key_prefix from tenant_warehouses where state = 'active' limit 1`);
  await c.end();
  if (q.rowCount === 0) { console.log('❌ ninguna organización tiene espacio propio activo (corre el gate de P1)'); process.exit(1); }

  const { workspace_id: wsId } = q.rows[0];
  const wh = (await loadTenantWarehouse(wsId))!;
  const prefijo = tenantKeyPrefix(wsId);

  console.log('═══ P3 · ¿NACE LA TABLA DENTRO DE SU ORGANIZACIÓN? ═══\n');
  console.log(`   organización : ${wsId}`);
  console.log(`   warehouse    : ${wh.warehouseName}`);
  console.log(`   prefijo      : ${prefijo}\n`);

  const url = (process.env.WAREHOUSE_WRITER_URL ?? process.env.ML_RUNNER_URL ?? '').replace(/\/$/, '');
  const token = process.env.ML_RUNNER_TOKEN ?? process.env.WAREHOUSE_WRITER_TOKEN ?? '';
  if (!url) { console.log('❌ falta WAREHOUSE_WRITER_URL'); process.exit(1); }

  // Un dataset sintético: el escritor sólo usa el id para nombrar la tabla, así
  // que no hace falta ensuciar el catálogo de Index para probar esto.
  const datasetId = randomUUID();
  const meta = {
    dataset_id: datasetId,
    namespace: `${process.env.LAKEHOUSE_ENV ?? 'test'}.p3_gate`,
    warehouse: wh.warehouseName,
    schema: [{ name: 'id', type: 'long', nullable: false }, { name: 'nombre', type: 'string', nullable: true }],
    write_mode: 'replace',
  };
  const body = `${JSON.stringify(meta)}\n${JSON.stringify({ id: 1, nombre: 'uno' })}\n${JSON.stringify({ id: 2, nombre: 'dos' })}\n`;

  console.log('① Una tabla nueva, escrita CON el warehouse de la organización');
  const res = await fetch(`${url}/lakehouse/ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-ndjson', authorization: `Bearer ${token}` },
    body,
  });
  const texto = await res.text();
  if (!res.ok) {
    ko('la escritura falló', `${res.status} ${texto.slice(0, 220)}`);
    console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
    process.exit(1);
  }
  const r = JSON.parse(texto) as { rows?: number; location?: string; identifier?: string };
  ok('escrita', `${r.rows} filas · ${r.identifier}`);

  // ── ⭐ La evidencia ──────────────────────────────────────────────
  console.log('\n② ⭐ ¿DÓNDE están los bytes?');
  console.log(`   location: ${r.location}`);
  const esperado = `s3://${wh.bucket}/${prefijo}/`;
  (r.location ?? '').startsWith(esperado)
    ? ok('DENTRO del prefijo de su organización', esperado)
    : ko('nació FUERA de su organización', `esperaba ${esperado}`);

  // Y el control negativo del control negativo: que no esté en el compartido.
  (r.location ?? '').includes('/warehouse/')
    ? ko('está en el espacio COMPARTIDO', 'el override no llegó al escritor')
    : ok('y no en el espacio compartido');

  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
