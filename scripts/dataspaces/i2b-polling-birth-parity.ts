/**
 * I·2b · CANARIO del sink del polling — ¿la puerta escribe LO MISMO?
 *
 * Por qué éste sí lleva canario y los ocho nacimientos anteriores no: por aquí
 * pasa cada sincronización. Un cambio de comportamiento no se manifiesta como un
 * error, sino como datasets que nacen sutilmente distintos — y eso se descubre
 * semanas después, cuando algo aguas abajo no cuadra.
 *
 * MÉTODO. No se razona la equivalencia: se ESCRIBE por las dos rutas y se
 * comparan las filas columna a columna. La única diferencia admitida es la que se
 * declara abajo en `VOLATILES` (ids y marcas de tiempo, que por definición
 * difieren). Cualquier otra es un fallo.
 *
 * Es la misma forma que `f1-differential-parity` y `door-write-parity`: la puerta
 * no se acepta porque el diff de código convenza, sino porque los DATOS coinciden.
 *
 * ⚠️ ESCRIBE. Crea dos datasets de usar y tirar en el workspace que se le pase y
 * los BORRA al final (incluido su satélite). No toca nada existente.
 *
 * Correr:
 *   npx dotenv -e .env.local -- npx tsx scripts/dataspaces/i2b-polling-birth-parity.ts
 */
import supabaseAdmin from '../../lib/db/client';
import { workerDb } from '../../lib/db/worker-pool';
import { createDatasetArtifact } from '../../lib/workers/pipelines/dataset-output-materialiser';

/** Difieren por construcción — compararlas sería comparar relojes. */
const VOLATILES = new Set([
  'id', 'file_id', 'name', 'display_name', 'created_at', 'updated_at',
]);

const STAMP = Date.now().toString(36);
const SCHEMA = [{ name: 'id', type: 'Integer', nullable: false, isPrimaryKey: true },
                { name: 'nombre', type: 'String', nullable: true }];

interface Ctx { workspaceId: string; projectId: string; userId: string }

async function resolveCtx(): Promise<Ctx> {
  const { data: proj } = await supabaseAdmin
    .from('user_projects').select('id, workspace_id, created_by')
    .order('created_at', { ascending: true }).limit(1).maybeSingle();
  if (!proj) throw new Error('no hay ningún proyecto donde anclar la prueba');
  return {
    workspaceId: (proj as any).workspace_id,
    projectId: (proj as any).id,
    userId: (proj as any).created_by ?? 'i2b-parity',
  };
}

/**
 * El carrier del satélite, IDÉNTICO en las dos rutas — así lo que se compara es la
 * PUERTA, no el payload.
 *
 * ⚠️ `dataset_name` es constante A PROPÓSITO, y la primera versión no lo era: las
 * dos filas necesitan nombres distintos (la coordenada `(workspace, schema_id,
 * name)` es única), y como el carrier real embebe el nombre, el diff salió en rojo
 * por una diferencia que había metido el harness. El canario funcionó —cazó algo—
 * y lo que cazó era suyo. Vale la pena dejarlo escrito: un comparador que compara
 * dos payloads distintos no mide la puerta, mide su propio ruido.
 */
const carrier = () => ({
  service: 'parity_probe', credential_id: null, sync_file_id: null,
  auto_created: true, content_type: 'table', dataset_name: `__parity_probe_${STAMP}`,
});

/** Ruta LEGACY: dos INSERT por PostgREST, como hacía el sink hasta hoy. */
async function bornLegacy(ctx: Ctx, name: string): Promise<{ id: string; fileId: string }> {
  const { data: file, error: fErr } = await supabaseAdmin.from('project_files').insert({
    project_id: ctx.projectId, workspace_id: ctx.workspaceId, created_by: ctx.userId,
    parent_id: null, name, type: 'dataset', source_id: '', metadata: carrier(),
  }).select('id').single();
  if (fErr || !file) throw new Error(`legacy file: ${fErr?.message}`);

  const { data: ds, error: dErr } = await supabaseAdmin.from('datasets').insert({
    workspace_id: ctx.workspaceId, created_by: ctx.userId, project_id: ctx.projectId,
    file_id: file.id, credential_id: null, sync_file_id: null, service: 'parity_probe',
    name, display_name: name, schema: SCHEMA, column_count: SCHEMA.length,
    content_type: 'table', storage_backend: 'postgres', schema_id: null,
  }).select('id').single();
  if (dErr || !ds) throw new Error(`legacy dataset: ${dErr?.message}`);
  return { id: ds.id, fileId: file.id };
}

/** Ruta PUERTA: `createDatasetArtifact`, en una transacción. */
async function bornDoor(ctx: Ctx, name: string): Promise<{ id: string; fileId: string }> {
  return workerDb.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      const res = await createDatasetArtifact(client, {
        workspaceId: ctx.workspaceId, projectId: ctx.projectId, createdBy: ctx.userId,
        parentId: null, name, satelliteType: 'dataset', satelliteSourceId: '',
        metadata: carrier(), displayName: name, service: 'parity_probe',
        credentialId: null, syncFileId: null, contentType: 'table',
        storageBackend: 'postgres', schema: SCHEMA as any, schemaId: null,
      });
      await client.query('COMMIT');
      return { id: res.datasetId, fileId: res.fileId as string };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    }
  });
}

async function rowOf(table: string, id: string): Promise<Record<string, unknown>> {
  const { data, error } = await supabaseAdmin.from(table).select('*').eq('id', id).single();
  if (error || !data) throw new Error(`no se pudo releer ${table}/${id}: ${error?.message}`);
  return data as Record<string, unknown>;
}

function diff(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (VOLATILES.has(k)) continue;
    const x = JSON.stringify(a[k] ?? null);
    const y = JSON.stringify(b[k] ?? null);
    if (x !== y) out.push(`    ✗ ${k}
        legacy = ${x}
        puerta = ${y}`);
  }
  return out;
}

async function cleanup(ids: Array<{ id: string; fileId: string }>): Promise<void> {
  for (const r of ids) {
    await supabaseAdmin.from('datasets').delete().eq('id', r.id);
    await supabaseAdmin.from('project_files').delete().eq('id', r.fileId);
  }
}

async function main(): Promise<void> {
  console.log('═══ I·2b · canario del sink del polling — legacy vs puerta ═══\n');
  const ctx = await resolveCtx();
  console.log(`  workspace=${ctx.workspaceId.slice(0, 8)} project=${ctx.projectId.slice(0, 8)}\n`);

  const born: Array<{ id: string; fileId: string }> = [];
  let fallos = 0;
  try {
    const legacy = await bornLegacy(ctx, `__parity_legacy_${STAMP}`);
    born.push(legacy);
    console.log(`  · legacy  ds=${legacy.id.slice(0, 8)} file=${legacy.fileId.slice(0, 8)}`);

    const door = await bornDoor(ctx, `__parity_puerta_${STAMP}`);
    born.push(door);
    console.log(`  · puerta  ds=${door.id.slice(0, 8)} file=${door.fileId.slice(0, 8)}\n`);

    const dsDiff = diff(await rowOf('datasets', legacy.id), await rowOf('datasets', door.id));
    console.log(`── datasets (${dsDiff.length} diferencias) ──`);
    if (dsDiff.length) { console.log(dsDiff.join('\n')); fallos += dsDiff.length; }
    else console.log('    ✓ idénticas en todas las columnas no volátiles');

    const pfDiff = diff(await rowOf('project_files', legacy.fileId), await rowOf('project_files', door.fileId));
    console.log(`\n── project_files (${pfDiff.length} diferencias) ──`);
    if (pfDiff.length) { console.log(pfDiff.join('\n')); fallos += pfDiff.length; }
    else console.log('    ✓ idénticas en todas las columnas no volátiles');
  } finally {
    await cleanup(born);
    console.log(`\n  (limpieza: ${born.length} datasets + satélites borrados)`);
  }

  if (fallos) {
    console.error(`\n✗ ${fallos} divergencia(s). La puerta NO escribe lo mismo — no flipear.\n`);
    process.exit(1);
  }
  console.log('\n✓ paridad total. `INDEX_BIRTH_DOOR_POLLING=true` es seguro de encender.\n');
}

main().catch((e) => { console.error('\n✗', e?.message ?? e, '\n'); process.exit(1); });
