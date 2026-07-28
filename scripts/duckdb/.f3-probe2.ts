import supabaseAdmin from '../../lib/db/client';
import { duckQuery } from '../../lib/warehouse/query/duck-client';
import { datasetFqn } from '../../lib/warehouse/query/fqn';
import { readDatasetPage } from '../../lib/lakehouse/read-client';

async function main() {
  const { data } = await supabaseAdmin.from('datasets')
    .select('id,name,row_count,iceberg_namespace,schema').eq('name','logs_sistema').maybeSingle();
  const d = data as any;
  console.log(`control-plane: row_count=${d.row_count} ns=${d.iceberg_namespace} id=${d.id}`);
  const fqn = datasetFqn('lake', d.iceberg_namespace, d.id);
  const cnt = await duckQuery({ sql: `SELECT count(*) AS n FROM ${fqn}`, workspaceId: 'probe' });
  console.log('duckdb count(*) =', JSON.stringify(cnt.rows));
  const pg = await supabaseAdmin.from('dataset_rows').select('*',{count:'exact',head:true}).eq('dataset_id', d.id);
  console.log('pg dataset_rows count =', pg.count);
  const page = await readDatasetPage(d.id, { schema: d.schema, namespace: d.iceberg_namespace, limit: 3 });
  console.log('mlrunner filas devueltas =', page.rows.length);
  const smp = await duckQuery({ sql: `SELECT * FROM ${fqn} LIMIT 2`, workspaceId: 'probe' });
  console.log('duckdb sample cols =', smp.columns.map(c=>`${c.name}:${c.type}`).join(', '));
}
main().catch(e => { console.error(e); process.exit(1); });
