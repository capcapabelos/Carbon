/**
 * Canary 2d.2 — el PRIMER write NATIVO de `pipeline.output` (Apply-path replace-puro)
 * end-to-end contra infra VIVA (ml-runner + R2 + Lakekeeper), AISLADO en `main.test`.
 *
 * Distinto de `facade-smoke.ts`: aquél escribe con `sync.full` (defaultMode ya
 * iceberg_native → resuelve a Iceberg sin flag). ESTE ejerce `pipeline.output`
 * (defaultMode=pg, maxMode=iceberg_native), el writer del materialise de pipelines,
 * que sólo llega a Iceberg con el FLIP opt-in por-dataset (lakehouse_write_flags), y
 * corre el brazo real del Apply-path: `writeOutputToTrident` (compute en PG → snapshot
 * nativo al tridente vía facade.write()).
 *
 * Prueba, en orden:
 *   0. DEFAULT-SAFE   — pipeline.output SIN flag → PG-sink → el throw del Paso-6 protege.
 *   1. FLIP opt-in    — un pin dataset-scoped (iceberg_native) en lakehouse_write_flags.
 *   2. WRITE nativo   — writeOutputToTrident corre el compute (PG) y escribe el snapshot
 *                       al tridente → main.test; dataset_rows del output queda en 0.
 *   3. CONTROL PLANE  — ledger committed + iceberg_sync_log succeeded + row_count + oráculo caught-up.
 *   4. PARIDAD PG↔Ice — el mismo compute en PG (esperado) == la lectura del output por la facade (Iceberg).
 *
 * Correr:
 *   npx dotenv -e .env.local -- tsx scripts/dataspaces/pipeline-output-canary.ts
 */
import supabaseAdmin from '../../lib/db/client';
import { workerDb } from '../../lib/db/worker-pool';
import { createDatasetArtifact } from '../../lib/workers/pipelines/dataset-output-materialiser';
import { writeOutputToTrident, buildAppendNewFilter, writeRowsToTrident } from '../../lib/pipelines/native-output-write';
import { deltaPredicate } from '../../lib/pipelines/incremental';
import { SOURCE_ROW_KEY } from '../../lib/ml/inference/predictionOutput';
import { loadItemForConsumption } from '../../lib/compute/junction';
import { resolveDatasetRowSink } from '../../lib/lakehouse/write-router';
import { icebergFreshness } from '../../lib/lakehouse/freshness';
import type { ItemSchemaColumn } from '../../lib/compute/contract';

const ok = (m: string) => console.log(`\x1b[32m  ✓ ${m}\x1b[0m`);
const step = (m: string) => console.log(`\n\x1b[36m== ${m}\x1b[0m`);
const info = (m: string) => console.log(`    ${m}`);
const assert = (c: any, m: string) => { if (!c) throw new Error(`ASSERT FALLÓ: ${m}`); ok(m); };

// El namespace de PRUEBAS del catálogo (INFRA.md): mismo Lakekeeper, aislado de los
// 78 datasets de prod en main.default. NUNCA escribir el canary en main.default.
const TEST_NAMESPACE = 'main.test';

// Esquema del OUTPUT (id PK / name / score) — el shape que el materialise produce.
const OUT_SCHEMA: ItemSchemaColumn[] = [
  { name: 'id', type: 'Integer', nullable: false, isPrimaryKey: true },
  { name: 'name', type: 'String', nullable: false },
  { name: 'score', type: 'Float', nullable: true },
];

// Filas FUENTE (viven en PG dataset_rows; las lee el compute).
const SOURCE_ROWS = [
  { id: 1, name: 'alice', score: 1.5 },
  { id: 2, name: 'bob', score: 2.5 },
  { id: 3, name: 'carol', score: 3.5 },
  { id: 4, name: 'dave', score: 4.5 },
  { id: 5, name: 'eve', score: 5.5 },
];

// El COMPUTE del Apply-path (replace-puro): filtra score>=2.5 y pasa name a MAYÚSCULAS.
// Produce UNA columna `data jsonb` por fila de negocio — el contrato de writeOutputToTrident.
// El esperado de paridad = correr ESTE MISMO SQL en PG.
const computeSql = (srcParam: string) => `
  SELECT jsonb_build_object(
    'id',    (data->>'id')::int,
    'name',  upper(data->>'name'),
    'score', (data->>'score')::float
  ) AS data
  FROM dataset_rows
  WHERE dataset_id = ${srcParam} AND (data->>'score')::float >= 2.5
  ORDER BY (data->>'id')::int
`;

/** JSON canónico (claves ordenadas) para comparar multisets de filas sin depender del orden de claves. */
function canon(o: Record<string, unknown>): string {
  return JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));
}
function multiset(rows: Array<Record<string, unknown>>): string[] {
  return rows.map(canon).sort();
}
function eqMultiset(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

async function main() {
  console.log('ML_RUNNER_URL:', process.env.ML_RUNNER_URL, '· canary namespace:', TEST_NAMESPACE);

  const { data: ws } = await supabaseAdmin.from('workspaces').select('id').limit(1).single();
  if (!ws) throw new Error('sin workspace');
  const { data: proj } = await supabaseAdmin
    .from('user_projects').select('id').eq('workspace_id', ws.id).limit(1).maybeSingle();
  if (!proj) throw new Error('sin proyecto en el workspace');
  console.log(`workspace=${ws.id} · project=${proj.id}`);

  const stamp = Date.now();
  let sourceId = ''; let sourceFile: string | null = '';
  let outId = ''; let outFile: string | null = '';       // el output PINNED (canary → Iceberg)
  let ctrlId = ''; let ctrlFile: string | null = '';     // el output CONTROL (sin flag → PG-sink → throw)
  let deltaOutId = ''; let deltaFile: string | null = ''; // el output de DELTA (B4)
  let modelOutId = ''; let modelFile: string | null = ''; // el output de MODEL-NODE (B5)

  try {
    // ── SETUP ───────────────────────────────────────────────────────────────────
    step('Setup · crear source (PG) + output pinned + output control');
    const src = await workerDb.withClient((c) =>
      createDatasetArtifact(c, {
        workspaceId: ws.id, projectId: proj.id, createdBy: 'po-canary', parentId: null,
        name: `__po_canary_src_${stamp}`, service: 'po_canary', schema: OUT_SCHEMA as any,
        metadata: { source: 'po_canary', counterparty: 'canary-partner', edcTransferId: `po-tx-${stamp}` },
      }));
    sourceId = src.datasetId; sourceFile = src.fileId;

    // Sembrar las filas fuente en PG dataset_rows (lo que lee el compute). dataset_rows
    // exige transaction_id NOT NULL → abrimos una txn committed para el source primero.
    const { data: srcTxn, error: srcTxnErr } = await supabaseAdmin
      .from('dataset_transactions')
      .insert({ dataset_id: sourceId, type: 'SNAPSHOT', status: 'committed', row_count: SOURCE_ROWS.length, committed_at: new Date().toISOString() })
      .select('id').single();
    if (srcTxnErr || !srcTxn) throw new Error(`source txn: ${srcTxnErr?.message ?? 'no row'}`);
    await workerDb.withClient(async (c) => {
      for (let i = 0; i < SOURCE_ROWS.length; i++) {
        await c.query(
          `INSERT INTO dataset_rows (dataset_id, transaction_id, row_index, data) VALUES ($1, $2, $3, $4)`,
          [sourceId, srcTxn.id, i, JSON.stringify(SOURCE_ROWS[i])],
        );
      }
    });
    ok(`source=${sourceId} sembrado con ${SOURCE_ROWS.length} filas en PG (txn ${srcTxn.id})`);

    const out = await workerDb.withClient((c) =>
      createDatasetArtifact(c, {
        workspaceId: ws.id, projectId: proj.id, createdBy: 'po-canary', parentId: null,
        name: `__po_canary_out_${stamp}`, service: 'po_canary', schema: OUT_SCHEMA as any,
        metadata: { source: 'po_canary_output' },
      }));
    outId = out.datasetId; outFile = out.fileId;
    // Pin FÍSICO del namespace de pruebas — resolveWriteNamespace lo respeta (≠ default
    // 'datasets') y NO deriva de schema_id (evita caer en main.default de prod).
    await supabaseAdmin.from('datasets').update({ iceberg_namespace: TEST_NAMESPACE }).eq('id', outId);
    ok(`output pinned=${outId} (iceberg_namespace=${TEST_NAMESPACE})`);

    const ctrl = await workerDb.withClient((c) =>
      createDatasetArtifact(c, {
        workspaceId: ws.id, projectId: proj.id, createdBy: 'po-canary', parentId: null,
        name: `__po_canary_ctrl_${stamp}`, service: 'po_canary', schema: OUT_SCHEMA as any,
        metadata: { source: 'po_canary_control' },
      }));
    ctrlId = ctrl.datasetId; ctrlFile = ctrl.fileId;
    ok(`output control=${ctrlId} (sin flag)`);

    // FLIP opt-in: el pin dataset-scoped SÓLO para el output canary.
    step('1. FLIP opt-in · lakehouse_write_flags(pipeline.output, dataset=out) = iceberg_native');
    const { error: flagErr } = await supabaseAdmin.from('lakehouse_write_flags').insert({
      writer_id: 'pipeline.output', mode: 'iceberg_native',
      scope_workspace_id: null, scope_dataset_id: outId,
      note: `2d.2 canary ${stamp}`, updated_by: 'po-canary',
    });
    if (flagErr) throw new Error(`insert flag: ${flagErr.message}`);
    ok('pin insertado');

    // ── 0. DEFAULT-SAFE ─────────────────────────────────────────────────────────
    // El writer se resuelve con la MISMA caché de flags (un solo load incluye el pin).
    // El output CONTROL no está pinneado → pickPortMode no matchea → default pg.
    step('0. DEFAULT-SAFE · pipeline.output sin pin → PG-sink → throw del Paso-6');
    const ctrlSink = await resolveDatasetRowSink('pipeline.output', ctrlId, { workspaceId: ws.id });
    assert(ctrlSink.sink === 'pg' && ctrlSink.mode === 'pg',
      `un dataset sin pin resuelve a PG (sink=${ctrlSink.sink}, mode=${ctrlSink.mode})`);
    let threw = false;
    try {
      await workerDb.withClient((c) => writeOutputToTrident(c, {
        datasetId: ctrlId, workspaceId: ws.id, columns: OUT_SCHEMA, writeMode: 'replace',
        computeSql: computeSql('$1'), params: [sourceId],
      }));
    } catch (e: any) {
      threw = true;
      assert(/Paso 6|PG-sink|iceberg_native/i.test(e?.message ?? ''),
        `el write PG lanzó el throw-guía del Paso 6 (msg: ${(e?.message ?? '').slice(0, 90)}…)`);
    }
    assert(threw, 'el output sin pin NO escribió (la frontera del Paso 6 lo bloqueó)');
    const { count: ctrlRows } = await supabaseAdmin
      .from('dataset_rows').select('*', { count: 'exact', head: true }).eq('dataset_id', ctrlId);
    assert((ctrlRows ?? 0) === 0, `el output control quedó SIN filas en PG (fue ${ctrlRows})`);

    // ── 2. WRITE nativo ─────────────────────────────────────────────────────────
    step('2. WRITE nativo · writeOutputToTrident(out) → snapshot al tridente (main.test)');
    const outSink = await resolveDatasetRowSink('pipeline.output', outId, { workspaceId: ws.id });
    assert(outSink.sink === 'iceberg' && outSink.mode === 'iceberg_native',
      `el output pinneado resuelve a Iceberg (sink=${outSink.sink}, mode=${outSink.mode})`);
    const writtenRows = await workerDb.withClient((c) => writeOutputToTrident(c, {
      datasetId: outId, workspaceId: ws.id, columns: OUT_SCHEMA, writeMode: 'replace',
      computeSql: computeSql('$1'), params: [sourceId],
      sourceRefs: [{ datasetId: sourceId }],
    }));
    info(`CommitResult.rows = ${writtenRows}`);
    assert(writtenRows === 4, `escribió 4 filas (score>=2.5) al tridente (fue ${writtenRows})`);

    // ── 3. CONTROL PLANE ────────────────────────────────────────────────────────
    step('3. CONTROL PLANE · ledger + iceberg_sync_log + row_count + oráculo');
    const { data: txn } = await supabaseAdmin
      .from('dataset_transactions')
      .select('status, type, row_count, metadata')
      .eq('dataset_id', outId).order('committed_at', { ascending: false }).limit(1).maybeSingle();
    assert(txn?.status === 'committed', `ledger txn committed (fue ${txn?.status})`);
    assert(txn?.type === 'SNAPSHOT', `type=SNAPSHOT (replace) (fue ${txn?.type})`);
    assert((txn?.metadata as any)?.sink === 'iceberg_native', 'metadata.sink=iceberg_native');

    const { data: syncLog } = await supabaseAdmin
      .from('iceberg_sync_log')
      .select('status, has_identity, rows, iceberg_snapshot_id')
      .eq('dataset_id', outId).order('finished_at', { ascending: false }).limit(1).maybeSingle();
    assert(syncLog?.status === 'succeeded', `sync_log succeeded (fue ${syncLog?.status})`);
    // D-4 - Antes se afirmaba que la tabla nativa LLEVABA identidad sintetica. Se
    // retiro, asi que la afirmacion honesta es la contraria.
    assert(syncLog?.has_identity === false, 'sync_log has_identity=false (sin identidad sintetica)');
    assert(syncLog?.rows === 4, `sync_log rows=4 (fue ${syncLog?.rows})`);

    const { data: dsStat } = await supabaseAdmin
      .from('datasets').select('row_count, iceberg_namespace').eq('id', outId).maybeSingle();
    assert(dsStat?.row_count === 4, `datasets.row_count=4 (fue ${dsStat?.row_count})`);
    assert(dsStat?.iceberg_namespace === TEST_NAMESPACE, `namespace persistido = ${TEST_NAMESPACE} (fue ${dsStat?.iceberg_namespace})`);

    // Schema versioning (Phase 2) — el native write emite v1 en dataset_schema_versions vía
    // record_dataset_schema_version. Regresión guard: el RPC fallaba SILENCIOSO ("column
    // reference version_number is ambiguous") por shadowing del OUT param, dejando el paso 5
    // de withNativeControlPlane sin emitir versión (best-effort, no rollback). Verificamos el
    // efecto de control-plane aquí porque el output se borra en la limpieza.
    const { data: dsPtr } = await supabaseAdmin
      .from('datasets').select('current_schema_version_id').eq('id', outId).maybeSingle();
    assert(!!dsPtr?.current_schema_version_id,
      'datasets.current_schema_version_id apunta a una versión (schema versioning corrió)');
    const { data: schemaVer } = await supabaseAdmin
      .from('dataset_schema_versions')
      .select('version_number, origin, superseded_at')
      .eq('id', dsPtr!.current_schema_version_id!).maybeSingle();
    assert(schemaVer?.version_number === 1,
      `dataset_schema_versions v1 emitida para el output (fue v${schemaVer?.version_number})`);
    assert(schemaVer?.origin === 'sync', `la versión tiene origin=sync (fue ${schemaVer?.origin})`);
    assert(schemaVer?.superseded_at === null, 'la v1 es el head vivo (superseded_at NULL)');

    // La invariante clave del nativo: el output vive SÓLO en Iceberg — 0 filas en PG.
    const { count: outPgRows } = await supabaseAdmin
      .from('dataset_rows').select('*', { count: 'exact', head: true }).eq('dataset_id', outId);
    assert((outPgRows ?? 0) === 0, `el output NO tocó dataset_rows (fue ${outPgRows}) — vive sólo en Iceberg`);

    const fresh = await icebergFreshness(outId);
    info(`freshness: hasSnapshot=${fresh.hasSucceededSnapshot} caughtUp=${fresh.caughtUp} snap=${fresh.latestSucceededSnapshotId}`);
    assert(fresh.hasSucceededSnapshot, 'el oráculo ve un snapshot succeeded');
    assert(fresh.caughtUp, 'el oráculo reporta caught-up (el snapshot cubre la txn committed)');

    // ── 4. PARIDAD PG↔Iceberg ────────────────────────────────────────────────────
    step('4. PARIDAD · compute en PG (esperado) == lectura del output por la facade (Iceberg)');
    const expected = await workerDb.withClient(async (c) => {
      const res = await c.query<{ data: Record<string, unknown> }>(computeSql('$1'), [sourceId]);
      return res.rows.map((r) => r.data);
    });
    const rHandle = await loadItemForConsumption(
      { datasetId: outId }, 'read', { readerId: 'dataspace.preview', workspaceId: ws.id },
    );
    info(`read-back freshness.source = ${rHandle.freshness.source} (${rHandle.freshness.reason})`);
    assert(rHandle.freshness.source === 'iceberg',
      `la lectura del output resolvió a Iceberg (fue ${rHandle.freshness.source})`);
    const page = await rHandle.read({ limit: 100 });
    info(`esperado (PG compute)=${expected.length} · actual (facade Iceberg)=${page.rows.length}`);
    console.log('    esperado:', JSON.stringify(expected));
    console.log('    actual  :', JSON.stringify(page.rows));
    assert(eqMultiset(multiset(expected), multiset(page.rows)),
      'PARIDAD OK — el multiset del compute PG == el read-back Iceberg (round-trip íntegro)');
    // Propagación de gobernanza: write() mergea la procedencia de sourceRefs y la estampa
    // en el LEDGER (dataset_transactions.metadata), NO en project_files.metadata (de donde
    // el read-side hidrata `governance`). Por eso NO se ve en el read-back — la verificamos
    // donde realmente vive: el metadata de la txn committed del output.
    const prov = (txn?.metadata as any)?.provenance;
    assert(Array.isArray(prov?.sourceDatasetIds) && prov.sourceDatasetIds.includes(sourceId),
      'gobernanza propagada al ledger — metadata.provenance.sourceDatasetIds incluye el source');

    // ── 5. TIER B (2d.3) — RE-DEPLOY nativo: upsert (merge por PK) + append (acumular) ──
    // El output ya tiene un snapshot nativo (el replace de §2 = 4 filas, ids 2..5).
    // Ejerce los dos write-modes que el materialiser despacha en re-deploy (§ gate por
    // oráculo de frescura): snapshot_replace→upsert, append_always→append. ml-runner
    // mergea server-side (sin target-read en Node) — misma ruta que sync.incremental/append.
    step('5. TIER B · re-deploy nativo — upsert (merge por PK) + append (acumular)');

    // 5a · UPSERT: actualiza id=2 (BOB→BOBBY/9.5) + inserta id=6 (FRANK/6.25); 3/4/5 preservados.
    // NB: scores float32-EXACTOS (n.5/n.25) — 'Float' se materializa a Iceberg float32, así
    // que un valor no representable (p.ej. 9.9→9.8999996) divergiría del double de PG. Ese es
    // un matiz de fidelidad de tipo (Float=32-bit honra el tipo), no de la semántica de merge.
    const upsertSql = `SELECT jsonb_build_object('id', v.id, 'name', v.name, 'score', v.score) AS data
      FROM (VALUES (2::int,'BOBBY',9.5::float8),(6::int,'FRANK',6.25::float8)) AS v(id, name, score)`;
    const upsertRows = await workerDb.withClient((c) => writeOutputToTrident(c, {
      datasetId: outId, workspaceId: ws.id, columns: OUT_SCHEMA, writeMode: 'upsert',
      computeSql: upsertSql, params: [],
    }));
    info(`upsert CommitResult.rows = ${upsertRows}`);
    const upH = await loadItemForConsumption({ datasetId: outId }, 'read', { readerId: 'dataspace.preview', workspaceId: ws.id });
    const afterUpsert = await upH.read({ limit: 100 });
    const expectedUpsert = [
      { id: 2, name: 'BOBBY', score: 9.5 }, { id: 3, name: 'CAROL', score: 3.5 },
      { id: 4, name: 'DAVE', score: 4.5 }, { id: 5, name: 'EVE', score: 5.5 }, { id: 6, name: 'FRANK', score: 6.25 },
    ];
    console.log('    tras upsert:', JSON.stringify(afterUpsert.rows));
    assert(eqMultiset(multiset(expectedUpsert), multiset(afterUpsert.rows)),
      'UPSERT OK — merge por PK: id=2 actualizado + id=6 insertado + 3/4/5 preservados (5 filas)');
    const { data: dsUp } = await supabaseAdmin.from('datasets').select('row_count').eq('id', outId).maybeSingle();
    assert(dsUp?.row_count === 5, `datasets.row_count=5 tras upsert — ml-runner devuelve el TOTAL post-merge (fue ${dsUp?.row_count})`);

    // 5b · APPEND: acumula id=7 (GRACE) + id=8 (HANK) sin dedup → 7 filas.
    const appendSql = `SELECT jsonb_build_object('id', v.id, 'name', v.name, 'score', v.score) AS data
      FROM (VALUES (7::int,'GRACE',7.5::float8),(8::int,'HANK',8.5::float8)) AS v(id, name, score)`;
    const appendRows = await workerDb.withClient((c) => writeOutputToTrident(c, {
      datasetId: outId, workspaceId: ws.id, columns: OUT_SCHEMA, writeMode: 'append',
      computeSql: appendSql, params: [],
    }));
    info(`append CommitResult.rows = ${appendRows}`);
    const apH = await loadItemForConsumption({ datasetId: outId }, 'read', { readerId: 'dataspace.preview', workspaceId: ws.id });
    const afterAppend = await apH.read({ limit: 100 });
    console.log('    tras append (ids):', JSON.stringify(afterAppend.rows.map((r) => r.id).sort()));
    assert(afterAppend.rows.length === 7, `APPEND OK — acumuló 2 sobre 5 → 7 filas (fue ${afterAppend.rows.length})`);
    assert(afterAppend.rows.some((r) => r.name === 'GRACE') && afterAppend.rows.some((r) => r.name === 'HANK'),
      'append: las 2 filas nuevas (GRACE/HANK) presentes');
    const { data: dsAp } = await supabaseAdmin.from('datasets').select('row_count').eq('id', outId).maybeSingle();
    assert(dsAp?.row_count === 7, `datasets.row_count=7 tras append (fue ${dsAp?.row_count})`);

    // 5c · APPEND_NEW (B3, anti-join POR LA FACADE): lee los PKs existentes del target
    // nativo por la puerta (buildAppendNewFilter) y appendea solo los nuevos. Target =
    // ids {2..8}; batch {6,8,9,10} → 6/8 existen (skip), 9/10 nuevos (append) → 9 filas.
    const antiJoin = await buildAppendNewFilter(outId, ['id'], ws.id);
    const appendNewSql = `SELECT jsonb_build_object('id', v.id, 'name', v.name, 'score', v.score) AS data
      FROM (VALUES (6::int,'FRANK2',6.25::float8),(8::int,'HANK2',8.5::float8),(9::int,'IVAN',9.5::float8),(10::int,'JUDY',10.5::float8)) AS v(id, name, score)`;
    const newRows = await workerDb.withClient((c) => writeOutputToTrident(c, {
      datasetId: outId, workspaceId: ws.id, columns: OUT_SCHEMA, writeMode: 'append',
      computeSql: appendNewSql, params: [], rowFilter: antiJoin,
    }));
    info(`append_new CommitResult.rows = ${newRows}`);
    const anH = await loadItemForConsumption({ datasetId: outId }, 'read', { readerId: 'dataspace.preview', workspaceId: ws.id });
    const afterNew = await anH.read({ limit: 100 });
    const ids = afterNew.rows.map((r) => Number(r.id)).sort((a, b) => a - b);
    console.log('    tras append_new (ids):', JSON.stringify(ids));
    assert(afterNew.rows.length === 9, `APPEND_NEW OK — 6/8 existentes saltados + 9/10 añadidos → 9 filas (fue ${afterNew.rows.length})`);
    assert(ids.filter((x) => x === 6).length === 1 && ids.filter((x) => x === 8).length === 1,
      'append_new: los PKs existentes (6,8) NO se duplicaron (anti-join correcto)');
    assert(afterNew.rows.some((r) => r.name === 'IVAN') && afterNew.rows.some((r) => r.name === 'JUDY'),
      'append_new: las filas nuevas (IVAN, JUDY) presentes');

    // ── 5d. B4 · DELTA nativo (opción A): la ventana `(low,high]` del ledger PG narra el
    // compute → solo las filas de la 2ª txn del source entran al output nativo. ──
    step('5d. B4 · delta nativo — la ventana del ledger PG narra el compute');
    // 2ª txn en el source (committed_at posterior) con 2 filas nuevas (ids 11,12).
    const { data: srcTxn1 } = await supabaseAdmin
      .from('dataset_transactions').select('committed_at').eq('id', srcTxn.id).maybeSingle();
    const low = srcTxn1!.committed_at as string;
    const high = new Date(Date.now() + 60_000).toISOString();
    const { data: srcTxn2 } = await supabaseAdmin
      .from('dataset_transactions')
      .insert({ dataset_id: sourceId, type: 'APPEND', status: 'committed', row_count: 2, committed_at: high })
      .select('id').single();
    await workerDb.withClient(async (c) => {
      const deltaRows = [{ id: 11, name: 'ken', score: 11.5 }, { id: 12, name: 'liz', score: 12.5 }];
      for (let i = 0; i < deltaRows.length; i++) {
        await c.query(`INSERT INTO dataset_rows (dataset_id, transaction_id, row_index, data) VALUES ($1, $2, $3, $4)`,
          [sourceId, srcTxn2!.id, SOURCE_ROWS.length + i, JSON.stringify(deltaRows[i])]);
      }
    });
    // Output de delta: fresco, pinneado a iceberg_native en main.test.
    const dOut = await workerDb.withClient((c) => createDatasetArtifact(c, {
      workspaceId: ws.id, projectId: proj.id, createdBy: 'po-canary', parentId: null,
      name: `__po_canary_delta_${stamp}`, service: 'po_canary', schema: OUT_SCHEMA as any,
      metadata: { source: 'po_canary_delta' },
    }));
    deltaOutId = dOut.datasetId; deltaFile = dOut.fileId;
    await supabaseAdmin.from('datasets').update({ iceberg_namespace: TEST_NAMESPACE }).eq('id', deltaOutId);
    await supabaseAdmin.from('lakehouse_write_flags').insert({
      writer_id: 'pipeline.output', mode: 'iceberg_native', scope_workspace_id: null,
      scope_dataset_id: deltaOutId, note: `2d.3 B4 canary ${stamp}`, updated_by: 'po-canary',
    });
    // Compute delta: proyección + el `deltaPredicate` del ledger (bounds $2/$3) → SOLO la
    // ventana (srcTxn2 = ids 11,12), no las 5 de srcTxn1. Es lo que hace computeReplaceSql
    // delta-aware con sourceDelta (aquí a mano para ejercer la ventana E2E).
    const deltaSql = `SELECT jsonb_build_object('id',(data->>'id')::int,'name',upper(data->>'name'),'score',(data->>'score')::float8) AS data
      FROM dataset_rows WHERE dataset_id = $1 AND ${deltaPredicate('$1', '$2', '$3')}`;
    const deltaWritten = await workerDb.withClient((c) => writeOutputToTrident(c, {
      datasetId: deltaOutId, workspaceId: ws.id, columns: OUT_SCHEMA, writeMode: 'replace',
      computeSql: deltaSql, params: [sourceId, low, high], sourceRefs: [{ datasetId: sourceId }],
    }));
    info(`delta CommitResult.rows = ${deltaWritten}`);
    const dH = await loadItemForConsumption({ datasetId: deltaOutId }, 'read', { readerId: 'dataspace.preview', workspaceId: ws.id });
    const afterDelta = await dH.read({ limit: 100 });
    const dIds = afterDelta.rows.map((r) => Number(r.id)).sort((a, b) => a - b);
    console.log('    output delta (ids):', JSON.stringify(dIds));
    assert(afterDelta.rows.length === 2, `DELTA OK — solo la ventana (srcTxn2) entró → 2 filas (fue ${afterDelta.rows.length})`);
    assert(dIds.join(',') === '11,12', `delta: exactamente {11,12}; las 5 de srcTxn1 NO entraron (fue {${dIds.join(',')}})`);
    assert(afterDelta.rows.some((r) => r.name === 'KEN') && afterDelta.rows.some((r) => r.name === 'LIZ'),
      'delta: filas de la ventana (KEN, LIZ) presentes y uppercased');

    // ── 5e. B5 · model-node nativo: CORRELACIÓN (__source_row_index__ como columna, porque
    // ml-runner posee row_index) + ACUMULACIÓN (2 ventanas → UN solo replace). Simula el
    // loop de predicciones del model-node con writeRowsToTrident (filas en memoria). ──
    step('5e. B5 · model-node nativo — correlación por columna + acumulación por ventanas');
    const dModel = await workerDb.withClient((c) => createDatasetArtifact(c, {
      workspaceId: ws.id, projectId: proj.id, createdBy: 'po-canary', parentId: null,
      name: `__po_canary_model_${stamp}`, service: 'po_canary',
      schema: [{ name: 'prediction', type: 'Double', nullable: true }, { name: SOURCE_ROW_KEY, type: 'Integer', nullable: false }] as any,
      metadata: { source: 'po_canary_model' },
    }));
    modelOutId = dModel.datasetId; modelFile = dModel.fileId;
    await supabaseAdmin.from('datasets').update({ iceberg_namespace: TEST_NAMESPACE }).eq('id', modelOutId);
    await supabaseAdmin.from('lakehouse_write_flags').insert({
      writer_id: 'pipeline.output', mode: 'iceberg_native', scope_workspace_id: null,
      scope_dataset_id: modelOutId, note: `2d.3 B5 canary ${stamp}`, updated_by: 'po-canary',
    });
    // 2 ventanas con srcKeys NO contiguos (10,20,30 | 40,50) → un replace per-window dejaría
    // solo {40,50}; el buffer+single-replace deja las 5, y la correlación va en la columna.
    const MODEL_SCHEMA = [
      { name: 'prediction', type: 'Double', nullable: true },
      { name: SOURCE_ROW_KEY, type: 'Integer', nullable: false },
    ];
    const win1 = [10, 20, 30].map((k) => ({ prediction: k / 100, [SOURCE_ROW_KEY]: k }));
    const win2 = [40, 50].map((k) => ({ prediction: k / 100, [SOURCE_ROW_KEY]: k }));
    const modelWritten = await writeRowsToTrident({
      datasetId: modelOutId, workspaceId: ws.id, columns: MODEL_SCHEMA,
      rows: [...win1, ...win2], writeMode: 'replace', sourceRefs: [{ datasetId: sourceId }],
    });
    info(`model CommitResult.rows = ${modelWritten}`);
    const mH = await loadItemForConsumption({ datasetId: modelOutId }, 'read', { readerId: 'dataspace.preview', workspaceId: ws.id });
    const afterModel = await mH.read({ limit: 100 });
    const mKeys = afterModel.rows.map((r) => Number(r[SOURCE_ROW_KEY])).sort((a, b) => a - b);
    console.log('    model output (__source_row_index__):', JSON.stringify(mKeys));
    assert(afterModel.rows.length === 5, `B5 ACUMULACIÓN — las 2 ventanas en un snapshot → 5 filas (fue ${afterModel.rows.length})`);
    assert(mKeys.join(',') === '10,20,30,40,50', `B5 CORRELACIÓN — __source_row_index__ preservado {10..50} tras el round-trip nativo (fue {${mKeys.join(',')}})`);
    assert(afterModel.rows.every((r) => r.prediction != null), 'B5: cada fila lleva su predicción');

    console.log('\n\x1b[32m========== CANARY 2d.2+2d.3 ✓ — pipeline.output NATIVO E2E (default-safe + flip + replace + control-plane + paridad + TIER B upsert/append/append_new/delta/model) ==========\x1b[0m');
  } finally {
    // ── LIMPIEZA ─────────────────────────────────────────────────────────────────
    step('Limpieza');
    const flagIds = [outId, deltaOutId, modelOutId].filter(Boolean);
    if (flagIds.length) await supabaseAdmin.from('lakehouse_write_flags').delete().in('scope_dataset_id', flagIds).eq('writer_id', 'pipeline.output');
    for (const id of [sourceId, outId, ctrlId, deltaOutId, modelOutId]) {
      if (!id) continue;
      await supabaseAdmin.from('dataset_rows').delete().eq('dataset_id', id);
      await supabaseAdmin.from('iceberg_sync_log').delete().eq('dataset_id', id);
      await supabaseAdmin.from('dataset_transactions').delete().eq('dataset_id', id);
    }
    for (const [id, file] of [[sourceId, sourceFile], [outId, outFile], [ctrlId, ctrlFile], [deltaOutId, deltaFile], [modelOutId, modelFile]] as const) {
      if (id) await supabaseAdmin.from('datasets').delete().eq('id', id);
      if (file) await supabaseAdmin.from('project_files').delete().eq('id', file);
    }
    ok('flag + filas + datasets + project_files borrados');
    if (outId) console.log(`  (footnote) tabla Iceberg huérfana en ${TEST_NAMESPACE}: ds_${outId.replace(/-/g, '')} — purgar si molesta`);
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error('\x1b[31mCANARY 2d.2 FALLÓ:\x1b[0m', e?.message ?? e); process.exit(1); });
