/**
 * E2E smoke de la facade `loadItemForConsumption` (Fase 2) contra infra VIVA
 * (ml-runner + R2 + Lakekeeper + Supabase). Ejerce la amplitud del composer:
 *
 *   crear dataset throwaway → facade.write() NATIVO (rows→snapshot Iceberg) →
 *   facade.read()/aggregate()/schemaOnly() + hidratación de gobernanza →
 *   mergeUpstreamProvenance() (propagación) → limpieza.
 *
 * Correr:
 *   npx dotenv -e .env.local -- tsx scripts/dataspaces/facade-smoke.ts
 */
import supabaseAdmin from '../../lib/db/client';
import { workerDb } from '../../lib/db/worker-pool';
import { createDatasetArtifact } from '../../lib/workers/pipelines/dataset-output-materialiser';
import { loadItemForConsumption, mergeUpstreamProvenance } from '../../lib/compute/junction';

const ok = (m: string) => console.log(`\x1b[32m  ✓ ${m}\x1b[0m`);
const step = (m: string) => console.log(`\n\x1b[36m== ${m}\x1b[0m`);
const assert = (c: any, m: string) => { if (!c) throw new Error(`ASSERT FALLÓ: ${m}`); ok(m); };

const SCHEMA = [
  { name: 'id', type: 'Integer', nullable: false, isPrimaryKey: true },
  { name: 'name', type: 'String', nullable: false },
  { name: 'score', type: 'Float', nullable: true },
];
const DATA = [
  { id: 1, name: 'alice', score: 1.5 },
  { id: 2, name: 'bob', score: 2.5 },
  { id: 3, name: 'alice', score: 3.5 },
];
async function* rowGen() { for (const r of DATA) yield r as Record<string, unknown>; }

async function main() {
  console.log('ML_RUNNER_URL:', process.env.ML_RUNNER_URL, '· namespace:', process.env.LAKEHOUSE_NAMESPACE ?? 'datasets');

  const { data: ws } = await supabaseAdmin.from('workspaces').select('id').limit(1).single();
  if (!ws) throw new Error('sin workspace');
  const { data: proj } = await supabaseAdmin.from('user_projects').select('id').eq('workspace_id', ws.id).limit(1).maybeSingle();
  if (!proj) throw new Error('sin proyecto en el workspace');
  console.log(`workspace=${ws.id} · project=${proj.id}`);

  let datasetId = ''; let fileId: string | null = '';
  try {
    step('1. Crear dataset throwaway (gobernanza en project_files.metadata)');
    const created = await workerDb.withClient((client) =>
      createDatasetArtifact(client, {
        workspaceId: ws.id, projectId: proj.id, createdBy: 'facade-smoke', parentId: null,
        name: `__facade_smoke_${Date.now()}`, service: 'facade_smoke', schema: SCHEMA as any,
        // ⚠️ Este smoke daba VERDE EN FALSO: escribía el carrier PLANO y en camelCase,
        // que es la única forma que producción NO usa. Ahora ejerce las dos formas
        // reales a la vez — el bloque ANIDADO (lo que escriben los chokepoints de
        // derivación) con las claves SNAKE (lo que escribía el aterrizaje EDC).
        metadata: {
          source: 'facade_smoke',
          provenance: { counterparty: 'demo-partner', edc_transfer_id: 'smoke-tx-1', edc_agreement_id: 'smoke-ag-1' },
        },
      }));
    datasetId = created.datasetId; fileId = created.fileId;
    ok(`dataset=${datasetId} file=${fileId}`);

    step('2. facade.write() NATIVO (intent=write, writerId=sync.full)');
    const wHandle = await loadItemForConsumption({ datasetId }, 'write', { writerId: 'sync.full', workspaceId: ws.id });
    const commit = await wHandle.write({ kind: 'rows', columns: SCHEMA, rows: rowGen(), writeMode: 'replace' });
    console.log('  CommitResult:', commit);
    assert(commit.sink === 'iceberg', `write fue a sink iceberg (fue ${commit.sink})`);
    assert(commit.rows === 3, `escribió 3 filas (fue ${commit.rows})`);
    assert(commit.snapshotId != null, `snapshotId presente (${commit.snapshotId})`);

    step('3. facade.read()/aggregate()/schemaOnly() + gobernanza (intent=read, readerId=export.stream)');
    const rHandle = await loadItemForConsumption({ datasetId }, 'read', { readerId: 'export.stream', workspaceId: ws.id });
    console.log('  freshness:', rHandle.freshness);
    console.log('  governance:', JSON.stringify(rHandle.governance));
    assert(rHandle.governance.service === 'facade_smoke', 'governance.service hidratada');
    assert(rHandle.governance.provenance?.counterparty === 'demo-partner', 'governance.provenance.counterparty hidratada de project_files.metadata');
    // Las dos fugas del carrier, afirmadas de extremo a extremo (no sólo en unit test):
    assert(rHandle.governance.provenance?.edcTransferId === 'smoke-tx-1', 'edcTransferId hidratado del bloque ANIDADO con clave SNAKE');
    assert(rHandle.governance.provenance?.agreementId === 'smoke-ag-1', 'agreementId hidratado (el slot que NADIE poblaba)');
    assert(rHandle.freshness.source === 'iceberg', `read resolvió a Iceberg (fue ${rHandle.freshness.source} · ${rHandle.freshness.reason})`);

    const page = await rHandle.read({ limit: 10 });
    console.log('  read page:', JSON.stringify(page.rows));
    assert(page.rows.length === 3, `read() devolvió 3 filas (fueron ${page.rows.length})`);
    assert(page.rows.some((r) => r.name === 'alice' && Number(r.score) === 1.5), 'una fila real {name:alice, score:1.5}');

    const agg = await rHandle.aggregate({ column: 'name' });
    console.log('  aggregate(name):', JSON.stringify(agg));
    const alice = agg.find((v) => v.value === 'alice');
    assert(alice?.count === 2, `aggregate: alice x2 (fue ${alice?.count})`);

    // v1.1 — paginación posicional (offset). Las filas se escribieron en orden
    // id=1(alice), 2(bob), 3(alice) → row_index 0,1,2. offset=1 salta la 1ª → bob.
    // Sobre Iceberg ejerce la EMULACIÓN de offset (leer offset+limit + descartar prefijo).
    const off = await rHandle.read({ offset: 1, limit: 1 });
    console.log('  read({offset:1,limit:1}):', JSON.stringify(off.rows));
    assert(off.rows.length === 1, `offset paginó a 1 fila (fueron ${off.rows.length})`);
    assert(off.rows[0]?.name === 'bob', `offset=1 saltó la 1ª fila → bob (fue ${off.rows[0]?.name})`);
    // rowCount + branchId auto-descritos en el handle (v1.1). El valor exacto del
    // stat depende del write control-plane; aquí basta con que el campo esté cableado.
    console.log('  descriptor.rowCount:', rHandle.rowCount, '· branchId:', rHandle.branchId);
    assert(rHandle.branchId === null, `sin branch → descriptor.branchId null (fue ${rHandle.branchId})`);

    const desc = rHandle.schemaOnly();
    assert(desc.schema.length === 3 && desc.schema.find((c) => c.name === 'id')?.isPrimaryKey === true, 'schemaOnly() con PK intrínseca');

    step('4. Propagación de gobernanza (mergeUpstreamProvenance)');
    const merged = await mergeUpstreamProvenance([{ datasetId }]);
    console.log('  merged provenance:', JSON.stringify(merged));
    assert(merged?.sourceDatasetIds?.includes(datasetId), 'sourceDatasetIds incluye el origen');
    assert(merged?.counterparty === 'demo-partner', 'counterparty PROPAGADO del origen al derivado');

    console.log('\n\x1b[32m========== FACADE E2E ✓ (write nativo → read/aggregate/schema Iceberg + gobernanza hidratada + propagada) ==========\x1b[0m');
  } finally {
    step('5. Limpieza');
    if (fileId) await supabaseAdmin.from('project_files').delete().eq('id', fileId);
    if (datasetId) await supabaseAdmin.from('datasets').delete().eq('id', datasetId);
    ok('filas Supabase borradas');
    if (datasetId) console.log(`  (footnote) tabla Iceberg huérfana: datasets.ds_${datasetId.replace(/-/g, '')} — purgar manualmente si molesta`);
  }
}
main().then(() => process.exit(0)).catch((e) => { console.error('\x1b[31mFACADE SMOKE FALLÓ:\x1b[0m', e?.message ?? e); process.exit(1); });
