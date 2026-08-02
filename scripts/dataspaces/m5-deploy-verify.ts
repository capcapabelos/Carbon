/**
 * M5 · VERIFICACIÓN DEL DESPLIEGUE — la sonda de comportamiento, no de salud.
 *
 * La lección de la demolición del plano PG: *«un health-check dice que el proceso vive;
 * sólo un e2e que ejerza el camino dice que el camino existe»*. Aquí el camino es la
 * lectura de una VISTA, que hasta N4 daba **403 en producción** porque `enforce`
 * resolvía el SQL lógico.
 *
 * Sale 0 sólo cuando la vista SE LEE. Pensada para un bucle de espera del despliegue.
 *
 * SÓLO LECTURA (`LIMIT 0`).
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/m5-deploy-verify.ts
 */
import supabaseAdmin from '../../lib/db/client';
import { runQuery } from '../../lib/compute/junction';

(async () => {
  const { data } = await supabaseAdmin
    .from('datasets')
    .select('name, created_by, workspace_id')
    .not('view_definition', 'is', null)
    .limit(1)
    .single();
  const v = data as any;
  if (!v) { console.log('no hay vistas que probar'); process.exit(0); }

  const principal = { userId: v.created_by, workspaceId: v.workspace_id };
  try {
    const r = await runQuery(`SELECT * FROM ${v.name} LIMIT 0`, principal, { maxRows: 1 });
    console.log(`OK · la vista "${v.name}" se lee por la puerta · ${(r.columns ?? []).length} columnas`);
    process.exit(0);
  } catch (e: any) {
    console.log(`todavía NO · ${String(e.message).slice(0, 90)}`);
    process.exit(1);
  }
})();
