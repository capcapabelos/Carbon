// scripts/warehouse/n4-0b-diag-una-tabla.ts
//
// Diagnóstico de UNA tabla que sabemos viva (`p0_bucket_clientes`, leída por el
// canary E·3). El censo N·4·0 dijo «0 vivas de 131», que es absurdo — así que el
// error está en CÓMO pregunta, no en el catálogo. Esto lo aísla probando las
// variantes de una en una, con el status a la vista.

import supabaseAdmin from '../../lib/db/client';
import { upstreamBase, upstreamToken, upstreamPrefix } from '../../lib/governance/catalog-upstream';
import { tenantUpstreamPrefix } from '../../lib/storage/tenant-warehouse';

const NOMBRE = process.env.N4_TABLA ?? 'p0_bucket_clientes';

async function main() {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, workspace_id, iceberg_namespace, service')
    .eq('name', NOMBRE)
    .limit(5);
  if (error) { console.error(error.message); process.exit(2); }
  if (!data?.length) { console.error(`no hay dataset «${NOMBRE}» en Index`); process.exit(2); }

  const base = upstreamBase()!;
  const token = await upstreamToken();
  const cab = { authorization: `Bearer ${token}` };
  const compartido = await upstreamPrefix();

  for (const d of data) {
    const ns = (d.iceberg_namespace as string | null) ?? '(null)';
    const propio = await tenantUpstreamPrefix(String(d.workspace_id)).catch(() => null);
    console.log(`\n── ${d.name}  id=${d.id}`);
    console.log(`   ns=${JSON.stringify(ns)}  ws=${d.workspace_id}  service=${d.service}`);
    console.log(`   prefijo compartido=«${compartido}»  propio=${propio === null ? 'null' : `«${propio}»`}`);

    const hex = String(d.id).replace(/-/g, '');
    const nsSep = ns.split(/[.␟]/).filter(Boolean);

    // Se cruzan las variantes: prefijo × nombre × codificación del namespace.
    const prefijos = [['compartido', compartido], ...(propio ? [['propio', propio]] : [])] as const;
    const nombres = [['ds_<hex>', `ds_${hex}`], ['nombre lógico', String(d.name)]] as const;
    const nss = [
      ['%1F', nsSep.map(encodeURIComponent).join('%1F')],
      ['punto', nsSep.join('.')],
      ['sólo último', encodeURIComponent(nsSep[nsSep.length - 1] ?? '')],
    ] as const;

    for (const [pn, pv] of prefijos) {
      for (const [nn, nv] of nombres) {
        for (const [sn, sv] of nss) {
          const url = `${base}/v1/${pv}/namespaces/${sv}/tables/${nv}`;
          try {
            const r = await fetch(url, { headers: cab, signal: AbortSignal.timeout(15_000) });
            const marca = r.ok ? '✅' : '  ';
            console.log(`   ${marca} ${r.status}  pref=${pn.padEnd(10)} nom=${nn.padEnd(14)} ns=${sn}`);
          } catch (e) {
            console.log(`   ⚠️      pref=${pn.padEnd(10)} nom=${nn.padEnd(14)} ns=${sn}  ${(e as Error).message}`);
          }
        }
      }
    }
  }
}

main().catch(e => { console.error(e); process.exit(2); });
