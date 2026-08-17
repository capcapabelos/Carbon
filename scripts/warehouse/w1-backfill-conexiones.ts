#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ W·1·b · LOS ORÍGENES QUE YA EXISTÍAN — darles su securable
//
//   # ensayo
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/w1-backfill-conexiones.ts
//   # de verdad
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/w1-backfill-conexiones.ts --aplicar
//
// El asistente ya crea el securable (W·1), pero los orígenes dados de alta ANTES sólo
// tienen su credencial. Se ven en el Catalog Explorer —que lee integraciones— y no se
// pueden consultar por SQL, que es la peor combinación: **aparece, luego debería
// funcionar**.
//
// ⚠️ **Y comprueba si el creador podría USARLA**, que es la otra mitad. Crear el
// securable sin que nadie tenga `CONNECTION_USE` deja la conexión gobernada… y muda:
// el usuario la ve, escribe el `SELECT` y recibe «falta CONNECTION_USE» sobre algo que
// acaba de crear él. Por eso el gate lo mide en vez de suponerlo.
//
// ⛔ NO toca `user_credentials`: el secreto ya está donde tiene que estar.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { provisionarConexion } from '../../lib/governance/connection-provision';
import { decidePrivilege, type PrincipalRef } from '../../lib/governance/privilege';
import { loadGrantsForPrincipal } from '../../lib/governance/privilege-queries';
import { resolveSecurableChain } from '../../lib/governance/policy-queries';
import type { SecurableRef } from '../../lib/governance/policy';

const APLICAR = process.argv.includes('--aplicar');

/** Descifra como la app, para leer host/port/database (NO el secreto). */
function descifrar(blob: unknown): Record<string, unknown> {
  const crypto = require('crypto') as typeof import('crypto');
  const key = process.env.CREDENTIALS_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET
    || 'default-dev-key-32-chars-long!!';
  const kb = crypto.scryptSync(key, 'salt', 32);
  const o = typeof blob === 'string' ? JSON.parse(blob) : (blob as Record<string, string>);
  const d = crypto.createDecipheriv('aes-256-gcm', kb, Buffer.from(o.iv, 'hex'));
  d.setAuthTag(Buffer.from(o.authTag, 'hex'));
  return JSON.parse(d.update(o.data, 'hex', 'utf8') + d.final('utf8'));
}

async function main(): Promise<void> {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) { console.log('⛔ sin DATABASE_URL_DIRECT'); process.exit(3); }
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('═'.repeat(76));
  console.log(`W·1·b · securable para los orígenes existentes   ${APLICAR ? '⚠️  APLICAR' : 'ENSAYO'}`);
  console.log('═'.repeat(76));

  // Los orígenes que el árbol enseña: credencial + su nombre en Files.
  // ⚠️⚠️ SÓLO LOS ORÍGENES DE VERDAD, y el filtro lo enseñó el ensayo.
  //
  // Un `LEFT JOIN project_files` traía también las credenciales que el TUBO creaba por
  // cada sync («Batch sync · olist.order_items · 11 ago 20:34») y las que nunca
  // recibieron nombre. Darles un securable habría llenado el Catalog Explorer de
  // conexiones que nadie quiere consultar — y cada una ocupando un nombre.
  //
  // ⇒ el nombre viene de `file_items` con `kind = 'source'`, que es **la** entidad que
  // el usuario creó a propósito. Sin ella, no hay origen que gobernar.
  const { rows } = await c.query<{
    id: string; workspace_id: string; service_type: string; created_by: string;
    encrypted_data: unknown; nombre: string | null;
  }>(`
    select uc.id, uc.workspace_id, uc.service_type, uc.created_by, uc.encrypted_data,
           fi.name as nombre
      from user_credentials uc
      join file_items fi
        on fi.metadata->>'credentialId' = uc.id::text
       and fi.kind = 'source'

     where uc.service_type = 'postgresql'
       and not exists (select 1 from connections cn where cn.credential_id = uc.id)
     order by uc.created_at`);

  console.log(`\n${rows.length} credencial(es) de Postgres SIN securable\n`);
  // ⚠️ Sin nada que crear NO se sale: la comprobación de permisos de abajo es el
  // estado que de verdad importa, y saltársela dejaría «0 pendientes» leyéndose
  // como «todo bien» cuando puede haber securables que nadie puede usar.
  if (!rows.length) console.log('   (nada que crear)');

  let creadas = 0;
  for (const r of rows) {
    let host = '', db = '', port: number | string = 0;
    try {
      const cred = descifrar(r.encrypted_data);
      host = String(cred.host ?? '');
      db = String(cred.database ?? '');
      port = (cred.port as number | string) ?? 5432;
    } catch (e) {
      console.log(`   ⚠️  ${r.id}  no se pudo leer la credencial: ${(e as Error).message.slice(0, 60)}`);
      continue;
    }
    const nombre = (r.nombre ?? '').trim();
    const etiqueta = `${(nombre || '(sin nombre)').padEnd(38)} ${host}:${port}/${db}`;

    if (!APLICAR) { console.log(`   · ${etiqueta}`); continue; }

    const alta = await provisionarConexion({
      workspaceId: r.workspace_id, userId: r.created_by, service: r.service_type,
      credentialId: r.id, nombre, host, port, database: db,
    });
    if (alta.creada) { creadas++; console.log(`   ✅ ${etiqueta}`); }
    else console.log(`   ⛔ ${etiqueta}  → ${alta.motivo} ${alta.detalle ?? ''}`);
  }

  if (!APLICAR && rows.length) {
    console.log('\n(ensayo — no se ha creado nada. Añade `--aplicar`.)');
    await c.end();
    return;
  }
  console.log(`\n🏁 ${creadas} securable(s) creado(s).`);

  // ── ⭐⭐ LA OTRA MITAD: ¿puede alguien USARLAS? ────────────────────────────
  //
  // Crear el securable sin que nadie tenga `CONNECTION_USE` deja la conexión gobernada
  // y MUDA: el usuario la ve en el árbol, escribe el `SELECT` y recibe «falta
  // CONNECTION_USE» sobre algo que acaba de crear. Es medible, así que se mide.
  //
  // ⚠️⚠️ Y se comprueba contra **el OWNER del workspace de cada conexión**, no contra
  // su `created_by`. Dos motivos, los dos medidos:
  //
  //   · el `created_by` de los orígenes viejos es un id de la instancia DEV de Clerk
  //     que **no es miembro** de ningún workspace (ver la deriva de identidades), así
  //     que preguntar por él da un «no» que no significa nada;
  //   · y las conexiones están repartidas entre VARIOS workspaces. La primera versión
  //     de esta comprobación usaba el workspace de la primera conexión para todas y
  //     daba 5 de 6 denegadas — **un falso negativo enterito**, y muy convincente.
  //     Cada securable se decide en SU workspace o no se decide nada.
  const { rows: nuevas } = await c.query<{ id: string; name: string; workspace_id: string; slug: string }>(
    `select cn.id, cn.name, cn.workspace_id, w.slug
       from connections cn join workspaces w on w.id = cn.workspace_id
      where cn.deleted_at is null order by cn.created_at desc limit 30`);
  console.log('\n── ¿puede el owner de cada workspace consultarlas? ──');
  for (const cn of nuevas) {
    const { rows: dueno } = await c.query<{ user_id: string }>(
      `select user_id from workspace_members where workspace_id = $1 and role = 'owner' limit 1`,
      [cn.workspace_id]);
    const id = dueno[0]?.user_id;
    if (!id) { console.log(`   ⚠️  ${cn.name.padEnd(36)} ws=${cn.slug} sin owner`); continue; }
    try {
      const grants = await loadGrantsForPrincipal({ kind: 'user', id } as PrincipalRef, cn.workspace_id);
      const cadena = await resolveSecurableChain('connection', cn.id) as SecurableRef[];
      const d = decidePrivilege(cadena, grants, 'CONNECTION_USE');
      console.log(`   ${d.allowed ? '✅' : '⛔'} ${cn.name.padEnd(36)} ws=${cn.slug}` +
        `${d.allowed ? '' : '  SIN CONNECTION_USE — la verá y no podrá consultarla'}`);
    } catch (e) {
      console.log(`   ⚠️  ${cn.name.padEnd(36)} no se pudo decidir: ${(e as Error).message.slice(0, 60)}`);
    }
  }

  await c.end();
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
