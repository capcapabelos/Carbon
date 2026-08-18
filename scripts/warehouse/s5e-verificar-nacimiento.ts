#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ S·5·② · VERIFICACIÓN POR EL RUNTIME — ¿nace la tabla con su robustez?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/s5e-verificar-nacimiento.ts
//
// El barrido (`s5d`) puso las 7 propiedades en las tablas que YA existían. Lo que este
// script comprueba es lo otro: que **una tabla nueva nazca con ellas**, que es lo que hace
// que el barrido no haya que repetirlo nunca.
//
// ⚠️ **Y es, a la vez, la verificación del DESPLIEGUE.** `conRobustez` vive en la cara, así
// que si la tabla nace con las siete, el código nuevo está SIRVIENDO. La regla de la casa:
// «desplegado» no es «sirviendo lo desplegado» — y eso no lo contesta el `Ready` de Vercel,
// lo contesta el runtime.
//
// ⚠️ **ESCRIBE**: crea una tabla `v_robustez_*`. El editor no tiene `TABLE_DROP`, así que
// se queda. Se nombra para poder barrerla.
// ═══════════════════════════════════════════════════════════════════

import { runQuery } from '../../lib/compute/junction';
import { ROBUSTEZ_DE_TABLA, robustezPendiente } from '@/lib/governance/table-robustness';
import { upstreamBase, upstreamToken } from '@/lib/governance/catalog-upstream';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const USER = process.env.E3_USER ?? '00000000-0000-0000-0000-000000000000';
const TABLA = `v_robustez_${Date.now().toString(36)}`;
const NIVEL = '\x1F';

async function main(): Promise<void> {
  console.log(`\n⭐⭐ ¿nace \`${TABLA}\` con sus 7 propiedades de robustez?\n`);

  await runQuery(`CREATE TABLE ${TABLA} (id BIGINT, nombre STRING)`,
    { userId: USER, workspaceId: WS }, { maxRows: 5 });
  console.log('   ✅ creada por el camino del producto');

  const { data } = await supabaseAdmin
    .from('datasets').select('id, iceberg_namespace')
    .eq('workspace_id', WS).eq('name', TABLA).maybeSingle();
  if (!data?.id) { console.log('\n⛔ no aparece en Index\n'); process.exit(1); }

  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());
  const ns = encodeURIComponent(String(data.iceberg_namespace).split('.').join(NIVEL));
  const url = `${upstreamBase()}/v1/${cat}/namespaces/${ns}/tables/ds_${String(data.id).replace(/-/g, '').toLowerCase()}`;
  const meta = JSON.parse(await (await fetch(url, { headers: { authorization: `Bearer ${await upstreamToken()}` } })).text());
  const props = (meta?.metadata?.properties ?? {}) as Record<string, string>;

  const faltan = robustezPendiente(props);
  for (const k of Object.keys(ROBUSTEZ_DE_TABLA)) {
    console.log(`   ${props[k] === ROBUSTEZ_DE_TABLA[k] ? '✅' : '⛔'} ${k} = ${props[k] ?? '(ausente)'}`);
  }

  console.log('\n── VEREDICTO');
  console.log(Object.keys(faltan).length === 0
    ? '\n⭐⭐ NACE CON LAS SIETE ⇒ y, de paso, el despliegue está SIRVIENDO el código nuevo.\n'
    : `\n⛔ faltan ${Object.keys(faltan).length}: ${Object.keys(faltan).join(', ')}\n`
      + '   ⇒ o no se desplegó, o el alias no se movió (`vercel promote`).\n');
  console.log(`⚠️ Queda la tabla \`${TABLA}\`.\n`);
  process.exit(Object.keys(faltan).length === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', (e as Error).message); process.exit(3); });
