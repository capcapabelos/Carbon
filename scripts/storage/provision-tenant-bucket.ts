#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/storage/provision-tenant-bucket.ts
//
// F1 · El alta del espacio de una organización — **un bucket por inquilino**.
// Approach: docs/architecture/storage-tenancy-approach.md
//
// Es el «creando tu espacio…» que hoy no existe, y que en las plataformas de
// datos serias es lo primero que ve un cliente. La diferencia es que en las
// suyas provisiona una INSTANCIA (su motor es de un solo inquilino y ésa es su
// única forma de aislar); en la nuestra provisiona **almacenamiento**, porque el
// cómputo es plural y sin estado y no hay proceso que entregar.
//
// ── QUÉ CIERRA ─────────────────────────────────────────────────────
// La puerta ya acuña llaves acotadas por tabla (`storage-vending.ts`), pero las
// llaves ESTÁTICAS que quedan —writer, duck-server, Lakekeeper— abren el bucket
// entero, y hoy en ese bucket está el dato de todos. En R2 un token duradero
// **sólo se puede acotar por bucket**: un bucket por organización es la única
// forma de que esas llaves dejen de ser universales.
//
//   npx dotenv -e .env.local -- npx tsx scripts/storage/provision-tenant-bucket.ts
//   … --apply                    ← crea de verdad (idempotente)
//   … --workspace <uuid>         ← sólo uno
//   … --region weur              ← locationHint · --jurisdiction eu
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import {
  provisionTenantBucket,
  tenantBucketExists,
  tenantBucketName,
  type Jurisdiction,
  type LocationHint,
} from '../../lib/storage/tenant-bucket';

const arg = (n: string): string | undefined => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const APPLY = process.argv.includes('--apply');
const SOLO = arg('workspace');
const REGION = arg('region') as LocationHint | undefined;
const JURISDICCION = arg('jurisdiction') as Jurisdiction | undefined;

async function main() {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('═══ F1 · UN BUCKET POR ORGANIZACIÓN ═══\n');
  console.log(`   entorno  : ${process.env.LAKEHOUSE_ENV ?? '(SIN LAKEHOUSE_ENV — no se puede acuñar)'}`);
  console.log(`   región   : ${REGION ?? '(la que decida Cloudflare)'}`);
  console.log(`   jurisdic.: ${JURISDICCION ?? 'default'}`);
  if (!APPLY) console.log('\n— MODO PLAN — añade `--apply` para crear de verdad.');
  console.log('');

  const ws = await c.query(
    `select w.id, w.name, count(d.id)::int datasets
       from workspaces w left join datasets d on d.workspace_id = w.id
      ${SOLO ? 'where w.id = $1' : ''}
      group by 1,2 order by 3 desc`,
    SOLO ? [SOLO] : [],
  );
  await c.end();

  if (ws.rowCount === 0) { console.log('(no hay organizaciones que provisionar)'); return; }

  let creados = 0, existentes = 0, fallos = 0;
  for (const org of ws.rows) {
    let bucket: string;
    try {
      bucket = tenantBucketName(org.id);
    } catch (e) {
      console.log(`   ❌ ${org.name} — ${(e as Error).message.split('.')[0]}`);
      fallos++;
      continue;
    }

    if (!APPLY) {
      // En plan sólo se MIRA: saber si ya existe cuesta una llamada y evita
      // prometer un alta que en realidad no va a ocurrir.
      let existe: boolean | null = null;
      try { existe = await tenantBucketExists(org.id); } catch { /* sin credenciales */ }
      console.log(
        `   · ${String(org.name).padEnd(22)} ${bucket}  ` +
          `[${org.datasets} datasets]  ${existe === null ? '(no comprobado)' : existe ? 'YA EXISTE' : 'se crearía'}`,
      );
      continue;
    }

    try {
      const r = await provisionTenantBucket(org.id, {
        locationHint: REGION,
        jurisdiction: JURISDICCION,
      });
      r.created ? creados++ : existentes++;
      console.log(`   ${r.created ? '✅' : '➖'} ${String(org.name).padEnd(22)} ${r.bucket}` +
        `${r.created ? '' : '  (ya existía)'}`);
    } catch (e) {
      fallos++;
      console.log(`   ❌ ${String(org.name).padEnd(22)} ${bucket} — ${(e as Error).message}`);
    }
  }

  if (APPLY) {
    console.log(`\n═══ ${creados} creados · ${existentes} ya existían · ${fallos} fallos ═══`);
    console.log('\n⚠️  Crear el bucket NO mueve ningún dato ni cambia dónde nacen las tablas.');
    console.log('   Falta F2 (un warehouse por organización en Lakekeeper, apuntando aquí)');
    console.log('   y F3 (que la cara resuelva el prefijo POR INQUILINO). Hasta entonces');
    console.log('   esto es espacio reservado, no aislamiento.');
  }
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
