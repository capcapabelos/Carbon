/**
 * M5 · N3 · EL «ANTES» — qué recibe hoy quien lee un objeto que se VE y no se puede LEER.
 *
 * Los 14 que encontró `m5-n3-discriminadores.ts` salen en `SHOW TABLES` y no tienen
 * coordenada física, así que el plan les construye un FQN con el namespace por defecto
 * y el motor busca una tabla que no existe. Esto lo MIDE en vivo, para que el «después»
 * de N3 se compare contra un mensaje real y no contra uno recordado.
 *
 * SÓLO LECTURA (`count(*)`).
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/m5-n3-antes.ts
 */
import supabaseAdmin from '../../lib/db/client';
import { runQuery } from '../../lib/compute/junction';

(async () => {
  const { data } = await supabaseAdmin
    .from('datasets')
    .select('name, created_by, workspace_id, iceberg_namespace, view_definition')
    .is('iceberg_namespace', null)
    .is('view_definition', null)
    .limit(1)
    .single();
  const d = data as any;
  if (!d) { console.log('no hay ningún objeto sin coordenada física'); return; }

  const principal = { userId: d.created_by, workspaceId: d.workspace_id };
  console.log(`objeto SIN coordenada física: "${d.name}"\n`);
  try {
    const r = await runQuery(`SELECT count(*) AS n FROM "${d.name}"`, principal, { maxRows: 1 });
    console.log('resultado:', JSON.stringify(r.rows));
  } catch (e: any) {
    console.log('HOY el usuario recibe:');
    console.log(`  reason  = ${e.reason ?? '(sin reason tipado)'}`);
    console.log(`  mensaje = ${String(e.message).slice(0, 400)}`);
  }
})();
