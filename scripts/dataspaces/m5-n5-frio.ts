/**
 * M5 · N5 · LA SONDA EN FRÍO — la que el despliegue todavía no deja verificar en vivo.
 *
 * El gate de N5 sale 4/5 contra producción. El que falta —cruzar `information_schema`
 * con una tabla REAL— da 403 porque el duck-server DESPLEGADO resuelve `logical_sql`
 * (el SQL que tecleó el usuario), donde `information_schema.tables` aparece por su
 * nombre y nunca está en la rebanada. Eso es **exactamente el defecto que arregla N4**
 * (`entrada = sql` en enforce), y su arreglo aún no está desplegado.
 *
 * Así que esto vuelca el SQL y la rebanada EXACTOS de esa consulta, para poder pasarlos
 * por el resolutor del repo en frío (`C:/tmp/m5-n5-*.json`) y comprobar que **con el
 * código actual resuelve**. Es la misma técnica que destapó el defecto.
 *
 * SÓLO LECTURA.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/m5-n5-frio.ts
 *   python C:/tmp/m5-n5-frio.py
 */
import { writeFileSync } from 'node:fs';
import supabaseAdmin from '../../lib/db/client';
import { leerWarehouse, catalogoDesde } from '../../lib/warehouse/catalog-sql/relations';
import { relacionesInline } from '../../lib/warehouse/catalog-sql/inline-relation';
import { buildDuckReadPlan } from '../../lib/warehouse/query/duck-plan';

const SQL = `SELECT t.table_name, count(*) AS n
   FROM information_schema.tables t
   JOIN bronze_orders o ON true
  WHERE t.table_name = 'bronze_orders'
  GROUP BY t.table_name`;

(async () => {
  const { data } = await supabaseAdmin.from('datasets').select('created_by, workspace_id').limit(1).single();
  const principal = { userId: (data as any).created_by, workspaceId: (data as any).workspace_id };

  const catalogo = catalogoDesde(await leerWarehouse(principal));
  for (const rel of await relacionesInline(SQL, principal, 'spark')) {
    catalogo.set(rel.token.toLowerCase(), {
      id: `inline:${rel.token}`, name: rel.token, display_name: rel.token,
      schema: [], inlineSql: rel.inlineSql,
    } as any);
  }

  const plan = buildDuckReadPlan(SQL, catalogo as any);
  if (!plan.ok) { console.log('plan KO:', plan.error); process.exit(1); }

  const rebanada: Record<string, string> = {};
  for (const b of plan.plan.baseTables) rebanada[b.token.toLowerCase()] = b.fqn;

  writeFileSync('C:/tmp/m5-n5-plan.sql', plan.plan.sql, 'utf-8');
  writeFileSync('C:/tmp/m5-n5-slice.json', JSON.stringify(rebanada, null, 2), 'utf-8');
  writeFileSync('C:/tmp/m5-n5-frio.py', `# generado por m5-n5-frio.ts
import sys, json, pathlib
sys.path.insert(0, r'C:\\\\storelyAI\\\\services\\\\duck-server')
import duckdb
from app.duck import DuckEngine

sql = pathlib.Path(r'C:\\\\tmp\\\\m5-n5-plan.sql').read_text(encoding='utf-8')
rebanada = json.loads(pathlib.Path(r'C:\\\\tmp\\\\m5-n5-slice.json').read_text(encoding='utf-8'))
motor = DuckEngine(duckdb.connect(), 'lake')
resuelto, sin = motor.resolver(sql, rebanada)
print('rebanada    :', list(rebanada))
print('sin resolver:', sin if sin else '(ninguna)')
print('veredicto   :', 'RESUELVE -> en enforce daria 200' if not sin else 'daria 403')
`, 'utf-8');

  console.log(`baseTables : ${plan.plan.baseTables.map((b: any) => b.token).join(', ') || '(ninguna)'}`);
  console.log(`SQL        : ${plan.plan.sql.length} chars → C:/tmp/m5-n5-plan.sql`);
  console.log('sonda      : python C:/tmp/m5-n5-frio.py');
})();
