#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/f2-vending-api-gate.ts
//
// P4-bis · F2 · El gate de la máquina de acuñar como superficie propia.
// Approach: docs/architecture/storage-vending-p4bis-approach.md §6·F2
//
// ⭐ **El gate es NEGATIVO, y sin él esto sólo ha movido código de sitio.**
// Lo que hay que demostrar no es que se pueda pedir una llave —eso ya pasaba por
// `loadTable`— sino que **el privilegio decide**:
//
//   ① `warehouse-writer` (CATALOG_MANAGE_CONTENT) pide ESCRITURA → la recibe
//   ② ⭐ `duck-server` (sólo lectura) pide ESCRITURA → **no la recibe**
//   ③ `duck-server` pide LECTURA → la recibe
//   ④ ⭐ un principal SIN grants pide lo que sea → **no la recibe**
//   ⑤ la credencial entregada está acotada al prefijo del inquilino, no al bucket
//   ⑥ todo ello queda en `access_events`, permitido y denegado
//
// ② es la prueba de que `TABLE_WRITE_DATA` —separado desde C3 y que hasta hoy no
// abría nada— por fin decide algo.
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/f2-vending-api-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { vendCredential } from '../../lib/governance/credential-vending';
import { flushAccessEvents, __resetEmitter } from '../../lib/governance/access-event';
import type { PrincipalRef } from '../../lib/governance/privilege';

process.env.ENABLE_ACCESS_EVENTS = 'true';

const REQ = `f2-gate-${process.pid}`;
let pass = 0, fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

const p = (id: string): PrincipalRef => ({ kind: 'service', id });

async function main() {
  const c = new Client({ connectionString: process.env.DATABASE_URL_DIRECT!, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const ds = await c.query(`
    select d.id, d.workspace_id ws from datasets d
      join schemas s on s.id = d.schema_id
     where s.name = 'default' limit 1`);
  if (ds.rowCount === 0) { console.log('❌ no hay dataset sobre el que probar'); process.exit(1); }
  const { id: datasetId, ws: workspaceId } = ds.rows[0];
  await c.query(`delete from access_events where request_id = $1`, [REQ]);

  console.log('═══ P4-bis · F2 · LA MÁQUINA DE ACUÑAR, COMO PUERTA ═══\n');
  console.log(`   dataset : ${datasetId}\n`);
  __resetEmitter();

  const pedir = (quien: string, mode: 'read' | 'write') =>
    vendCredential({ principal: p(quien), workspaceId, datasetId, mode, engine: 'f2-gate', requestId: REQ });

  try {
    // ── ① el escritor escribe ──────────────────────────────────────
    console.log('① warehouse-writer pide ESCRITURA');
    const w = await pedir('lakekeeper-warehouse-writer', 'write');
    w.allowed && w.credential
      ? ok('la recibe', `${w.scopeKind} · ${w.scopePrefix}`)
      : ko('el escritor no puede escribir', `${w.reason}${w.missing ? ':' + w.missing : ''}`);

    // ── ② ⭐ el lector NO ──────────────────────────────────────────
    console.log('\n② ⭐ duck-server pide ESCRITURA');
    const d = await pedir('lakekeeper-duck-server', 'write');
    !d.allowed && d.missing === 'TABLE_WRITE_DATA'
      ? ok('NEGADA', 'TABLE_WRITE_DATA por fin decide algo')
      : ko('un lector obtuvo credencial de ESCRITURA', JSON.stringify({ ...d, credential: undefined }));

    // ── ③ …pero sí lee ─────────────────────────────────────────────
    console.log('\n③ duck-server pide LECTURA');
    const r = await pedir('lakekeeper-duck-server', 'read');
    r.allowed && r.credential
      ? ok('la recibe', `${r.scopeKind} · ${r.scopePrefix}`)
      : ko('el lector no puede leer', `${r.reason}${r.missing ? ':' + r.missing : ''}`);

    // ── ④ ⭐ el desconocido, nada ──────────────────────────────────
    console.log('\n④ ⭐ Un principal sin grants');
    const x = await pedir('motor-desconocido', 'read');
    !x.allowed
      ? ok('NEGADA', `falta ${x.missing}`)
      : ko('entregó llave a quien no tiene ningún grant');

    // ── ⑤ el alcance ───────────────────────────────────────────────
    console.log('\n⑤ El alcance de lo entregado');
    const scope = w.scopePrefix ?? r.scopePrefix ?? '';
    scope && scope !== '' && scope !== '/'
      ? ok('acotado a un prefijo, no al bucket', scope)
      : ko('la credencial abría el bucket entero', JSON.stringify(scope));

    // ── ⑥ la constancia ────────────────────────────────────────────
    console.log('\n⑥ El registro');
    await flushAccessEvents();
    const ev = await c.query(
      `select outcome, denied_reason, operation from access_events
        where request_id = $1 and surface = 'storage-vending'`, [REQ]);
    const oks = ev.rows.filter((r: any) => r.outcome === 'ok').length;
    const dens = ev.rows.filter((r: any) => r.outcome === 'denied').length;
    oks >= 2 && dens >= 2
      ? ok(`${oks} entregas y ${dens} negativas anotadas`, 'con su razón')
      : ko('faltan eventos', JSON.stringify({ oks, dens }));
    ev.rows.some((r: any) => r.operation === 'write')
      ? ok('y distinguen leer de escribir')
      : ko('la operación no se distingue en el registro');
  } finally {
    await c.query(`delete from access_events where request_id = $1`, [REQ]).catch(() => {});
    await c.end();
    delete process.env.ENABLE_ACCESS_EVENTS;
    __resetEmitter();
  }

  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
