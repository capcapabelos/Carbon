// lib/compute/runquery-write.test.ts
//
// F4b — la escritura por la puerta (DuckDB como 4º data-plane).
//
// Lo que se fija aquí son los CERROJOS y el control-plane, no el SQL:
//
//   · un DML sin `writeTarget` declarado no llega al motor;
//   · un destino fuera del catálogo del principal no existe para él;
//   · un destino de otro workspace se rechaza (el motor se autentica con UN
//     token de workspace: escribir en otro sería usar credencial ajena);
//   · mientras el sink de `sql-editor.dml` resuelva a `pg`, la escritura está
//     APAGADA — el interruptor es el canary del puerto, no un flag nuevo;
//   · y cuando escribe, deja UNA txn de ledger + la fila de sync_log sin la que
//     el oráculo de frescura nunca reporta caught_up.
//
// El `row_count` se comprueba aparte porque es donde una implementación ingenua
// corrompe datos: un DML devuelve un DELTA, y escribir el delta como total sería
// una mentira silenciosa en las stats.

import { describe, it, expect, vi, beforeEach } from 'vitest';

let sinkMode: 'pg' | 'iceberg' = 'iceberg';
vi.mock('../lakehouse/write-router', () => ({
  resolveDatasetRowSink: async (writerId: string, datasetId: string) => ({
    writerId, datasetId, sink: sinkMode, engine: 'duckdb',
    mode: sinkMode === 'pg' ? 'pg' : 'iceberg_native',
    requestedMode: 'pg', clamped: false, reason: 'test',
    run: async (ex: any) => (sinkMode === 'pg' ? ex.postgres() : ex.iceberg({})),
  }),
}));
vi.mock('../lakehouse/read-router', () => ({ resolveDatasetRowSource: async () => ({}) }));
vi.mock('../lakehouse/freshness', () => ({ icebergIdentityReady: async () => false }));
vi.mock('../lakehouse/iceberg-native-write', () => ({
  writeIcebergNativeSnapshot: vi.fn(), writeIcebergNativeFromParquet: vi.fn(),
}));
vi.mock('@/lib/workers/polling/dataset-writer', () => ({ writeDatasetRowsPg: vi.fn() }));

const catalogo = new Map<string, any>([
  ['ventas', { id: 'ds-ventas', display_name: 'ventas', workspace_id: 'ws-1', iceberg_namespace: 'main.test' }],
  ['ajena', { id: 'ds-ajena', display_name: 'ajena', workspace_id: 'ws-OTRO', iceberg_namespace: 'main.test' }],
]);
vi.mock('@/lib/warehouse/query/catalog', () => ({
  buildWarehouseCatalog: async () => catalogo,
  resolveCatalogRef: (c: Map<string, any>, ref: string) => c.get(ref.toLowerCase()) ?? null,
}));

// N·2c-bis · el catálogo se pregunta ANTES que el escaneo. Por defecto lanza (es
// lo que hacía el entorno de test hasta ahora, y por eso el escaneo seguía
// cubierto); los tests que ejercen el camino nuevo lo sustituyen.
const tableStatusMock = vi.fn(async (): Promise<any> => { throw new Error('sin catálogo en test'); });
vi.mock('@/lib/lakehouse/table-status-client', () => ({
  getTableStatus: (...a: unknown[]) => (tableStatusMock as any)(...a),
}));

const engineCalls: any[] = [];
const runQueryMock = vi.fn();
vi.mock('./engines', () => ({
  getSqlEngine: () => ({
    engine: 'duckdb',
    capabilities: () => ({ substrate: 'iceberg', sql: true, read: true, write: true, available: true }),
    runQuery: (req: any, o: any) => { engineCalls.push(req); return runQueryMock(req, o); },
  }),
  // ⚠️ `getEngineAdapter` lo consume la traza de observabilidad de `runQuery` (qué
  // motor sirvió y por qué). Un mock que no cubre toda la superficie que el módulo
  // usa no falla en el código: falla con «No X export is defined on the mock», que
  // señala al test y no a lo que cambió. Cuando `junction` empiece a usar otra cosa
  // de `./engines`, hay que añadirla aquí también.
  getEngineAdapter: () => ({
    engine: 'spark',
    capabilities: () => ({
      substrate: 'iceberg',
      sql: false,
      read: false,
      write: false,
      available: false,
      unavailableReason: 'mock',
      features: [],
    }),
  }),
}));

const inserts: any[] = [];
const updates: any[] = [];
vi.mock('@/lib/db/client', () => {
  const from = (table: string) => {
    const chain: any = {
      select() { return chain; },
      eq() { return chain; },
      insert(payload: any) {
        inserts.push({ table, payload });
        const p: any = Promise.resolve({ data: { id: 'txn-dml' }, error: null });
        p.select = () => p;
        p.single = async () => ({ data: { id: 'txn-dml' }, error: null });
        return p;
      },
      update(payload: any) {
        updates.push({ table, payload });
        const p: any = Promise.resolve({ data: null, error: null });
        p.eq = () => p;
        return p;
      },
      maybeSingle: async () => ({ data: null, error: null }),
    };
    return chain;
  };
  const client = { from };
  return { default: client, supabaseAdmin: client };
});

const { runQuery } = await import('./junction');
// M5·N2 — el principal lleva su WORKSPACE: la tenencia del catálogo dejó de ser el
// dueño. Sin él, `runQuery` falla ruidosamente (fijado abajo).
const principal = { userId: 'u-1', workspaceId: 'ws-1' } as any;

beforeEach(() => {
  sinkMode = 'iceberg';
  engineCalls.length = 0;
  inserts.length = 0;
  updates.length = 0;
  runQueryMock.mockReset();
  runQueryMock.mockImplementation(async (req: any) => {
    if (req.op === 'write') return { columns: [], rows: [], totalRows: 0, engine: 'duckdb', commit: { sink: 'iceberg', rows: 3 } };
    return { columns: [{ name: 'n' }], rows: [{ n: 42 }], totalRows: 1, engine: 'duckdb' };
  });
});

describe('cerrojos', () => {
  // ── M5 · N2 · el sujeto ────────────────────────────────────────────────────
  it('sin workspace en el principal, la puerta NO adivina: falla ruidosamente', async () => {
    // Degradar aquí —resolver el workspace a partir del usuario— reconstruiría por
    // dentro el agujero que N2 cierra: si la superficie no sabe en qué workspace está,
    // no está autorizada a preguntar.
    await expect(
      runQuery('SELECT 1 FROM ventas', { userId: 'u-1' } as any),
    ).rejects.toThrow(/workspaceId/);
    expect(engineCalls).toHaveLength(0);
  });

  it('si las tablas resueltas no son del workspace del principal, se rechaza', async () => {
    // Tras N2 esto no debería poder pasar (el catálogo ya viene filtrado), y por eso
    // mismo se comprueba: «no debería poder pasar» es lo que este pilar ha aprendido a
    // no dar por bueno. Con el catálogo INYECTADO se fuerza el caso.
    await expect(
      runQuery('SELECT 1 FROM ventas', { userId: 'u-1', workspaceId: 'ws-AJENO' } as any),
    ).rejects.toThrow(/workspace/);
    expect(engineCalls).toHaveLength(0);
  });

  it('sin `writeTarget` declarado, el DML no llega al motor', async () => {
    await expect(runQuery('DELETE FROM ventas', principal)).rejects.toThrow(/writeTarget/);
    expect(engineCalls).toHaveLength(0);
  });

  it('un destino fuera del catálogo del principal no existe para él', async () => {
    await expect(
      runQuery('DELETE FROM ventas', principal, { writeTarget: 'no_existe' }),
    ).rejects.toThrow(/no existe en tu Warehouse/);
    expect(engineCalls).toHaveLength(0);
  });

  it('un destino de OTRO workspace se rechaza — por la MISMA regla que las lecturas', async () => {
    // Al entrar el destino en `entries`, lo cubre la validación de tenencia por
    // tabla que ya existía: no hace falta una regla aparte para escrituras.
    await expect(
      runQuery('INSERT INTO ajena SELECT * FROM ventas', principal, { writeTarget: 'ajena' }),
    ).rejects.toThrow(/workspaces distintos/);
    expect(engineCalls).toHaveLength(0);
  });

  it('con el sink del puerto en `pg` la escritura está APAGADA', async () => {
    sinkMode = 'pg';
    await expect(
      runQuery('DELETE FROM ventas', principal, { writeTarget: 'ventas' }),
    ).rejects.toThrow(/no está habilitado/);
    expect(engineCalls).toHaveLength(0);
  });
});

describe('el control-plane', () => {
  it('deja UNA txn de ledger, declarada NO atribuible', async () => {
    await runQuery('DELETE FROM ventas WHERE id = 1', principal, { writeTarget: 'ventas' });

    const txns = inserts.filter((i) => i.table === 'dataset_transactions');
    expect(txns).toHaveLength(1);
    expect(txns[0].payload).toMatchObject({ dataset_id: 'ds-ventas', type: 'DELETE', status: 'open' });
    // DuckDB no puede estampar `carbon.operation-id` en el snapshot ⇒ `ratify`
    // la tratará como unverifiable, NUNCA como aborted.
    expect(txns[0].payload.metadata).toMatchObject({ attributable: false, engine: 'duckdb' });
  });

  it('escribe la fila de sync_log sin la que el oráculo nunca reporta caught_up', async () => {
    await runQuery('DELETE FROM ventas', principal, { writeTarget: 'ventas' });

    const log = inserts.filter((i) => i.table === 'iceberg_sync_log');
    expect(log).toHaveLength(1);
    expect(log[0].payload).toMatchObject({
      dataset_id: 'ds-ventas', pg_transaction_id: 'txn-dml', status: 'succeeded',
    });
    // Aquí el doble del catálogo LANZA (el default de este fichero), así que el
    // snapshot no se pudo observar → `null`. Ya NO es null por definición: cuando
    // el catálogo contesta se registra el observado (ver los tests de N·2c-bis).
    expect(log[0].payload.iceberg_snapshot_id).toBeNull();
  });

  // D·2 (2026-07-29) restringió los verbos que la puerta admite a DELETE y MERGE,
  // así que INSERT/UPDATE/CREATE ya no son alcanzables por aquí. La intención de
  // este test —que el tipo de ledger lo decide el VERBO, no el llamante— se
  // conserva sobre los verbos que sí llegan. El mapeo de los otros sigue en
  // `ledgerTypeForSql` para el día que la lista se amplíe.
  it('el tipo de ledger sigue al verbo', async () => {
    const casos: Array<[string, string]> = [
      ['DELETE FROM ventas', 'DELETE'],
      ['MERGE INTO ventas USING otra ON 1=1 WHEN MATCHED THEN DELETE', 'UPDATE'],
    ];
    for (const [sql, tipo] of casos) {
      inserts.length = 0;
      await runQuery(sql, principal, { writeTarget: 'ventas' });
      const txn = inserts.find((i) => i.table === 'dataset_transactions');
      expect(txn.payload.type, sql).toBe(tipo);
    }
  });
});

describe('row_count — donde una implementación ingenua corrompe', () => {
  it('persiste el TOTAL preguntado al motor, no el delta del DML', async () => {
    const res = await runQuery('DELETE FROM ventas WHERE id = 1', principal, { writeTarget: 'ventas' });

    // El motor reportó 3 filas AFECTADAS y un total de 42.
    expect(res.totalRows).toBe(3);
    const stats = updates.filter((u) => u.table === 'datasets');
    expect(stats).toHaveLength(1);
    expect(stats[0].payload.row_count).toBe(42);
  });

  it('si el total no se puede obtener, NO se inventa: se deja como estaba', async () => {
    runQueryMock.mockImplementation(async (req: any) => {
      if (req.op === 'write') return { columns: [], rows: [], totalRows: 0, engine: 'duckdb', commit: { sink: 'iceberg', rows: 2 } };
      throw new Error('count falló');
    });

    await runQuery('DELETE FROM ventas', principal, { writeTarget: 'ventas' });

    expect(updates.filter((u) => u.table === 'datasets')).toHaveLength(0);
    // Pero la escritura SÍ ocurrió y quedó registrada.
    expect(inserts.filter((i) => i.table === 'iceberg_sync_log')).toHaveLength(1);
  });
});

describe('el destino se cualifica a FQN física', () => {
  // (Antes usaba INSERT; D·2 lo restringió en la puerta. Lo que este test fija —la
  // cualificación del DESTINO a FQN física— es idéntico con un DELETE.)
  it('un DML llega al motor con la tabla física, no con el nombre lógico', async () => {
    await runQuery('DELETE FROM ventas WHERE id = 1', principal, { writeTarget: 'ventas' });

    const write = engineCalls.find((r) => r.op === 'write');
    expect(write.sql).toContain('lake."main.test"."ds_dsventas"'.replace('dsventas', 'dsventas'));
    expect(write.session.writeTarget).toContain('lake."main.test"');
  });
});

// ═══════════════════════════════════════════════════════════════════
// D·2 → M6 · La restricción de verbos vive en la PUERTA, no en el motor.
//
// ⚠️ LA PREMISA DE ESTE BLOQUE CAMBIÓ, y por eso los tests se MUDARON en vez de
// debilitarse. Decía: «sobre una tabla nativa DuckDB sólo puede DELETE y MERGE — INSERT
// y UPDATE los rehúsa la extensión por el SortOrder sobre __row_index». Esa identidad de
// fila sintética ya no existe, y la matriz RE-MEDIDA el 2026-08-01 en los DOS PLANOS
// (motor y puerta) lo dice: el motor ejecuta los cuatro.
//
// Lo que se fija ahora no es «qué rehúsa DuckDB» —eso lo mide el harness, no un unit—
// sino **qué admite el contrato del Warehouse y con qué motivo**:
//   · DELETE/MERGE/UPDATE  → pasan: tienen destino, no lo destruyen y no leen otro
//   · INSERT               → NO, y no por el verbo: su `SELECT … FROM …` no se resuelve
//                            (el write-path cualifica el destino, no lo que lee)
//   · CREATE (CTAS)        → no: nacer es un acto de Index, y sobre algo que ya existe
//                            sería un replace destructivo
//   · ALTER                → no: es evolución de ESQUEMA, y debe pasar por el contrato
//                            de esquema o el catálogo deriva
// ═══════════════════════════════════════════════════════════════════

describe('runQuery · D·2 · verbos admitidos', () => {
  it.each([
    'CREATE OR REPLACE TABLE ventas AS SELECT 1',
    'ALTER TABLE ventas ADD COLUMN x INT',
    'INSERT INTO ventas SELECT * FROM ventas WHERE 1 = 0',
  ])(
    'rechaza %s con motivo tipado, antes del canary',
    async (sql) => {
      await expect(
        runQuery(sql, principal, { writeTarget: 'ventas', workspaceId: 'ws-1' }),
      ).rejects.toMatchObject({ reason: 'verb-not-allowed' });
    },
  );

  it.each([
    'DELETE FROM ventas WHERE id = 1',
    'MERGE INTO ventas USING otra ON 1=1 WHEN MATCHED THEN DELETE',
    'UPDATE ventas SET a = 1 WHERE id = 2',
  ])(
    'deja pasar el verbo admitido: %s',
    async (sql) => {
      await expect(
        runQuery(sql, principal, { writeTarget: 'ventas', workspaceId: 'ws-1' }),
      ).resolves.toBeDefined();
    },
  );

  it('el rechazo ocurre ANTES del canary — es contrato, no estado del dataset', async () => {
    inserts.length = 0;
    await expect(
      runQuery('CREATE OR REPLACE TABLE ventas AS SELECT 1', principal, { writeTarget: 'ventas' }),
    ).rejects.toMatchObject({ reason: 'verb-not-allowed' });
    // Ni siquiera se abrió una txn de ledger.
    expect(inserts.find((i) => i.table === 'dataset_transactions')).toBeUndefined();
  });
});


// ═══════════════════════════════════════════════════════════════════
// N·2c-bis · el total se PREGUNTA AL CATÁLOGO, y el `count(*)` pasa a ser
// el fallback de CORRECCIÓN — no el camino normal.
//
// El `count(*)` es un ESCANEO COMPLETO después de cada DML. El summary del
// snapshot da el mismo número leyendo metadata... salvo bajo merge-on-read,
// donde `total-records` deja de ser el conteo visible — y el DML de DuckDB
// (DELETE/MERGE) produce delete files exactamente. De ahí que la decisión se
// tome con `hasDeleteFiles` en vez de adivinarse.
// ═══════════════════════════════════════════════════════════════════

describe('runQuery · N·2c-bis · de dónde sale el total tras un DML', () => {
  const status = (extra: Record<string, unknown> = {}) => ({
    tableExists: true, currentSnapshotId: 9, totalRecords: 42, hasDeleteFiles: false,
    identifier: 'lake."ns"."ds_x"', namespace: 'ns', timestampMs: 1, snapshotCount: 1,
    totalFilesSize: 1, columns: ['a'], columnCount: 1, ...extra,
  });

  it('SIN delete files: usa el catálogo y NO escanea', async () => {
    tableStatusMock.mockResolvedValueOnce(status() as any).mockResolvedValueOnce(status() as any);
    await runQuery('DELETE FROM ventas WHERE id = 1', principal, { writeTarget: 'ventas' });
    const scans = engineCalls.filter((c) => /count\(\*\)/i.test(String(c.sql)));
    expect(scans).toHaveLength(0);
    const upd = updates.find((u: any) => u.table === 'datasets');
    expect(upd?.payload?.row_count).toBe(42);
  });

  it('CON delete files: cae al escaneo — la corrección manda sobre el ahorro', async () => {
    tableStatusMock
      .mockResolvedValueOnce(status() as any)
      .mockResolvedValueOnce(status({ hasDeleteFiles: true }) as any);
    await runQuery('DELETE FROM ventas WHERE id = 1', principal, { writeTarget: 'ventas' });
    const scans = engineCalls.filter((c) => /count\(\*\)/i.test(String(c.sql)));
    expect(scans).toHaveLength(1);
  });

  it('un solo snapshot entre las dos lecturas ⇒ atribución `exclusive`', async () => {
    tableStatusMock
      .mockResolvedValueOnce(status({ snapshotCount: 4 }) as any)   // ANTES
      .mockResolvedValueOnce(status({ snapshotCount: 5 }) as any);  // DESPUÉS
    await runQuery('DELETE FROM ventas WHERE id = 1', principal, { writeTarget: 'ventas' });
    const upd = updates.find((u: any) => u.table === 'dataset_transactions');
    expect(upd.payload.metadata.snapshot_attribution).toBe('exclusive');
    // ⚠️ Y sigue SIN ser atribuible: observar no es marcar.
    expect(upd.payload.metadata.attributable).toBe(false);
  });

  it('varios snapshots ⇒ `ambiguous` — alguien se interleavó', async () => {
    tableStatusMock
      .mockResolvedValueOnce(status({ snapshotCount: 4 }) as any)
      .mockResolvedValueOnce(status({ snapshotCount: 7 }) as any);
    await runQuery('DELETE FROM ventas WHERE id = 1', principal, { writeTarget: 'ventas' });
    const upd = updates.find((u: any) => u.table === 'dataset_transactions');
    expect(upd.payload.metadata.snapshot_attribution).toBe('ambiguous');
  });

  it('sin lectura previa ⇒ `unknown`, no se asume exclusividad', async () => {
    tableStatusMock
      .mockRejectedValueOnce(new Error('catálogo caído'))            // ANTES falla
      .mockResolvedValueOnce(status({ snapshotCount: 5 }) as any);   // DESPUÉS ok
    await runQuery('DELETE FROM ventas WHERE id = 1', principal, { writeTarget: 'ventas' });
    const upd = updates.find((u: any) => u.table === 'dataset_transactions');
    expect(upd.payload.metadata.snapshot_attribution).toBe('unknown');
  });

  it('el commit del ledger CONSERVA la metadata original (sink, engine, writer)', async () => {
    tableStatusMock
      .mockResolvedValueOnce(status({ snapshotCount: 1 }) as any)
      .mockResolvedValueOnce(status({ snapshotCount: 2 }) as any);
    await runQuery('DELETE FROM ventas WHERE id = 1', principal, { writeTarget: 'ventas' });
    const upd = updates.find((u: any) => u.table === 'dataset_transactions');
    // `sink` es lo que impide que el mirror republique y oblitere el snapshot.
    expect(upd.payload.metadata).toMatchObject({
      sink: 'iceberg_native', engine: 'duckdb', writer: 'sql-editor.dml',
    });
  });

  it('registra el SNAPSHOT observado — ya no lo inventa', async () => {
    tableStatusMock
      .mockResolvedValueOnce(status() as any)
      .mockResolvedValueOnce(status({ currentSnapshotId: 777, columns: ['ciudad'] }) as any);
    await runQuery('DELETE FROM ventas WHERE id = 1', principal, { writeTarget: 'ventas' });
    const log = inserts.find((i: any) => i.table === 'iceberg_sync_log');
    expect(log.payload.iceberg_snapshot_id).toBe(777);   // antes: null POR DEFINICIÓN
  });

  // D-4 - Aqui se comprobaba `has_identity` mirando si la tabla llevaba
  // __row_index/__row_id. Las columnas de identidad se retiraron, asi que la respuesta
  // honesta es SIEMPRE false: ninguna tabla las lleva. El campo sobrevive en el ledger
  // hasta que se le haga sitio (o se suelte) en un paso posterior.
  it('ninguna tabla declara ya identidad sintetica', async () => {
    tableStatusMock
      .mockResolvedValueOnce(status() as any)
      .mockResolvedValueOnce(status({ currentSnapshotId: 5, columns: ['ciudad', 'importe'] }) as any);
    await runQuery('DELETE FROM ventas WHERE id = 1', principal, { writeTarget: 'ventas' });
    const log = inserts.find((i: any) => i.table === 'iceberg_sync_log');
    expect(log.payload.has_identity).toBe(false);
  });

  it('si el catálogo no contesta NO se inventa el snapshot: va null', async () => {
    tableStatusMock.mockRejectedValueOnce(new Error('catálogo caído'));
    await runQuery('DELETE FROM ventas WHERE id = 1', principal, { writeTarget: 'ventas' });
    const log = inserts.find((i: any) => i.table === 'iceberg_sync_log');
    expect(log.payload.iceberg_snapshot_id).toBeNull();
  });

  it('si el catálogo no contesta, tampoco se queda sin total: escanea', async () => {
    tableStatusMock.mockRejectedValueOnce(new Error('catálogo caído'));
    await runQuery('DELETE FROM ventas WHERE id = 1', principal, { writeTarget: 'ventas' });
    expect(engineCalls.filter((c) => /count\(\*\)/i.test(String(c.sql)))).toHaveLength(1);
  });
});
