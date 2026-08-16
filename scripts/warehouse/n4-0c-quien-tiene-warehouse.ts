// scripts/warehouse/n4-0c-quien-tiene-warehouse.ts
//
// ⭐ ¿El inquilino es ya el WAREHOUSE upstream, o sólo para algunos?
//
// Es la pregunta que decide el régimen. Si cada inquilino tiene warehouse propio
// (`w_<hex>`), entonces el `w_<tenant>` DENTRO del namespace repite lo que el
// prefijo ya dice — y el estándar (Polaris, Unity, Lakekeeper, y el propio `prefix`
// de la spec Iceberg REST) pone la multi-tenencia justo ahí, en el warehouse.

import supabaseAdmin from '../../lib/db/client';
import { upstreamPrefix } from '../../lib/governance/catalog-upstream';
import { tenantUpstreamPrefix } from '../../lib/storage/tenant-warehouse';

async function main() {
  const { data, error } = await supabaseAdmin
    .from('datasets').select('workspace_id, iceberg_namespace').limit(5000);
  if (error) { console.error(error.message); process.exit(2); }

  const porWs = new Map<string, Set<string>>();
  for (const d of data ?? []) {
    const ws = String((d as Record<string, unknown>).workspace_id);
    const ns = ((d as Record<string, unknown>).iceberg_namespace as string | null) ?? '(null)';
    if (!porWs.has(ws)) porWs.set(ws, new Set());
    porWs.get(ws)!.add(ns);
  }

  const compartido = await upstreamPrefix();
  console.log(`warehouse COMPARTIDO: «${compartido}»\n`);
  console.log('workspace'.padEnd(38) + 'warehouse propio'.padEnd(38) + 'regímenes');
  let propios = 0;
  for (const [ws, nss] of porWs) {
    const propio = await tenantUpstreamPrefix(ws).catch(() => null);
    if (propio) propios++;
    console.log(ws.padEnd(38) + (propio ?? '— (usa el compartido)').padEnd(38) + [...nss].join(' · '));
  }
  console.log(`\n${propios} de ${porWs.size} workspaces tienen warehouse PROPIO upstream.`);
}

main().catch(e => { console.error(e); process.exit(2); });
