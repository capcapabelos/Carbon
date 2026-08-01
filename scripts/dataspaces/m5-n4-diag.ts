/** M5 · N4 · diagnóstico: por qué la ÚNICA vista del sistema no se lee por la puerta.
 *  Vuelca el SQL exacto del plan para reproducir el resolutor EN FRÍO. */
import { writeFileSync } from 'node:fs';
import supabaseAdmin from '../../lib/db/client';
import { runQuery } from '../../lib/compute/junction';
import { leerWarehouse, catalogoDesde } from '../../lib/warehouse/catalog-sql/relations';
import { buildDuckReadPlan } from '../../lib/warehouse/query/duck-plan';

const SALIDA = process.argv[2] ?? 'C:/tmp/m5-n4-plan.sql';

(async () => {
  const { data } = await supabaseAdmin
    .from('datasets')
    .select('id, name, created_by, workspace_id, view_definition, view_bindings, iceberg_namespace')
    .not('view_definition', 'is', null)
    .limit(1)
    .single();
  const v = data as any;
  const p = { userId: v.created_by, workspaceId: v.workspace_id };

  const catalogo = catalogoDesde(await leerWarehouse(p));
  const plan = buildDuckReadPlan(`SELECT * FROM ${v.name} LIMIT 0`, catalogo as any);
  if (!plan.ok) { console.log('plan KO:', plan.error); return; }

  console.log('baseTables :', plan.plan.baseTables.map((b: any) => b.token).join(', '));
  console.log('rebanada   :', plan.plan.baseTables.map((b: any) => `${b.token} → ${b.fqn}`).join('\n             '));
  writeFileSync(SALIDA, plan.plan.sql, 'utf-8');
  console.log(`\nSQL volcado a ${SALIDA} (${plan.plan.sql.length} chars)`);

  try {
    const r = await runQuery(`SELECT * FROM ${v.name} LIMIT 0`, p, { maxRows: 1 });
    console.log('la puerta: OK ·', (r.columns ?? []).length, 'columnas');
  } catch (e: any) {
    console.log('la puerta: KO ·', e.message);
  }
})();
