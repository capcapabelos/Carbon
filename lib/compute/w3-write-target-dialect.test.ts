// lib/compute/w3-write-target-dialect.test.ts
//
// ⭐⭐ W3·a·0 — LA COORDENADA DEL DESTINO ES DEL MOTOR QUE ESCRIBE.
// Spec: docs/architecture/w3-ledger-idempotencia.md §2·bis
//
// ── QUÉ FIJA, Y POR QUÉ NINGÚN TEST EXISTENTE LO CUBRÍA ─────────────────────
//
// `runquery-write.test.ts` fija los CERROJOS y el control-plane, y lo dice en su
// cabecera: *«lo que se fija aquí no es el SQL»*. Su motor mockeado es siempre
// DuckDB. Por eso W2 pudo mover la escritura a Spark con la suite entera en verde
// mientras **2 de los 3 verbos del editor lanzaban `PARSE_SYNTAX_ERROR` en vivo**:
// el destino se seguía cualificando a `lake."<ns>"."ds_<id>"`, que es el catálogo
// adjunto de duck-server.
//
// ⇒ Aquí SÍ se mira el SQL, porque el SQL es lo que se rompió. Se captura lo que
// llega al adaptador y se comprueba la coordenada.
//
// ── LOS DOS CASOS QUE IMPORTAN, Y SON DISTINTOS ─────────────────────────────
//
//   · `UPDATE`/`MERGE` — no tienen `FROM`, así que el plan de lectura NO los toca y
//     el destino depende enteramente de `qualifyWriteTarget`. Es donde se veía el
//     error, porque era ruidoso.
//   · `DELETE` — su destino va tras `FROM`, y el plan de Spark le antepone un **CTE
//     homónimo**. En SQL el CTE entra en el ámbito de visibilidad de nombres (MySQL
//     registró como bug lo contrario), así que un destino sin cualificar lo captura
//     el CTE y el DML opera sobre una copia efímera **devolviendo éxito**. Era el
//     silencioso, y es el que este fichero existe para que no vuelva.

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../lakehouse/write-router', () => ({
  resolveDatasetRowSink: async (writerId: string, datasetId: string) => ({
    writerId, datasetId, sink: 'iceberg', engine: 'spark', mode: 'iceberg_native',
    requestedMode: 'iceberg_native', clamped: false, reason: 'test',
    run: async (ex: any) => ex.iceberg({}),
  }),
}));
vi.mock('../lakehouse/read-router', () => ({ resolveDatasetRowSource: async () => ({}) }));
vi.mock('../lakehouse/freshness', () => ({ icebergIdentityReady: async () => false }));
vi.mock('../lakehouse/iceberg-native-write', () => ({
  writeIcebergNativeSnapshot: vi.fn(), writeIcebergNativeFromParquet: vi.fn(),
}));
vi.mock('@/lib/workers/polling/dataset-writer', () => ({ writeDatasetRowsPg: vi.fn() }));

const entradaVentas = { id: 'ds-ventas', display_name: 'ventas', workspace_id: 'ws-1', iceberg_namespace: 'main.test' };
const catalogo = new Map<string, any>([
  ['ventas', entradaVentas],
  // ⚠️ El catálogo real indexa también por el nombre CUALIFICADO — que es como
  // escribe un usuario (`UPDATE main.test.ventas …`). El mock no lo hacía, y por eso
  // ningún test veía la forma que rompió en producción.
  ['main.test.ventas', entradaVentas],
  ['test.ventas', entradaVentas],
  ['otras', { id: 'ds-otras', display_name: 'otras', workspace_id: 'ws-1', iceberg_namespace: 'main.test' }],
]);
vi.mock('@/lib/warehouse/query/catalog', () => ({
  buildWarehouseCatalog: async () => catalogo,
  resolveCatalogRef: (c: Map<string, any>, ref: string) => c.get(ref.toLowerCase()) ?? null,
}));
vi.mock('@/lib/lakehouse/table-status-client', () => ({
  getTableStatus: async () => { throw new Error('sin catálogo en test'); },
}));

/** El motor que la puerta elegirá. Se cambia por test para cubrir los dos dialectos. */
let motorActivo: 'spark' | 'duckdb' = 'spark';
const engineCalls: any[] = [];
vi.mock('./engines', () => ({
  getSqlEngine: () => ({
    get engine() { return motorActivo; },
    capabilities: () => ({ substrate: 'iceberg', sql: true, read: true, write: true, available: true }),
    runQuery: async (req: any) => {
      engineCalls.push(req);
      return req.op === 'write'
        ? { columns: [], rows: [], totalRows: 0, engine: motorActivo, commit: { sink: 'iceberg', rows: 1 } }
        : { columns: [{ name: 'n' }], rows: [{ n: 1 }], totalRows: 1, engine: motorActivo };
    },
  }),
  getEngineAdapter: () => ({
    engine: 'spark',
    capabilities: () => ({
      substrate: 'iceberg', sql: true, read: true, write: true, available: true, features: [],
    }),
  }),
}));

/** Lo que se escribió en el ledger — el objeto del segundo describe. */
const asientos: Array<{ table: string; op: 'insert' | 'update'; payload: any }> = [];
vi.mock('@/lib/db/client', () => {
  const from = (table: string) => {
    const chain: any = {
      select() { return chain; },
      eq() { return chain; },
      insert(payload: any) {
        asientos.push({ table, op: 'insert', payload });
        const p: any = Promise.resolve({ data: { id: 'txn-w3' }, error: null });
        p.select = () => p;
        p.single = async () => ({ data: { id: 'txn-w3' }, error: null });
        return p;
      },
      update(payload: any) {
        asientos.push({ table, op: 'update', payload });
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
const principal = { userId: 'u-1', workspaceId: 'ws-1' } as any;

/** El SQL que de verdad recibió el motor — el objeto de este fichero. */
async function sqlAlMotor(sql: string, writeTarget: string): Promise<string> {
  engineCalls.length = 0;
  await runQuery(sql, principal, { writeTarget });
  const escritura = engineCalls.find((c) => c.op === 'write');
  if (!escritura) throw new Error('el DML no llegó al motor');
  return escritura.sql as string;
}

beforeEach(() => {
  motorActivo = 'spark';
  engineCalls.length = 0;
  asientos.length = 0;
});

/** El metadata con el que se ABRIÓ la transacción de ledger. */
function metadataDelLedger(): any {
  const abre = asientos.find((a) => a.table === 'dataset_transactions' && a.op === 'insert');
  if (!abre) throw new Error('no se abrió transacción de ledger');
  return abre.payload.metadata;
}

describe('W3·a·0 · el destino se cualifica al dialecto del MOTOR', () => {
  it('⭐ UPDATE por Spark lleva la COORDENADA LÓGICA, no la FQN de DuckDB', async () => {
    const sql = await sqlAlMotor('UPDATE ventas SET a = 1 WHERE b = 2', 'ventas');
    expect(sql).toContain('main.test.`ventas`');
    // ⛔ La regresión concreta: `lake` es el catálogo adjunto de duck-server y Spark
    // contesta PARSE_SYNTAX_ERROR. Medido en vivo el 2026-08-10.
    expect(sql).not.toContain('lake.');
    // ⭐ Y NO se cualifica al nombre FÍSICO: quien traduce lógico → físico es la CARA
    // (patrón Unity Catalog). Meterlo aquí sería la SEGUNDA traducción que esa
    // decisión vino a quitar.
    expect(sql).not.toContain('ds_');
  });

  it('⭐ MERGE por Spark, igual — es el otro verbo sin `FROM`', async () => {
    const sql = await sqlAlMotor('MERGE INTO ventas USING otras ON 1=1', 'ventas');
    expect(sql).toContain('main.test.`ventas`');
    expect(sql).not.toContain('lake.');
  });

  it('⭐⭐ DELETE por Spark queda cualificado AUNQUE el plan anteponga un CTE homónimo', async () => {
    // El silencioso. El plan de Spark emite `WITH \`ventas\` AS (SELECT * FROM
    // main.test.\`ventas\`)`, y si el destino se queda como `ventas` a secas lo
    // captura ese CTE: el DELETE opera sobre una copia y devuelve SUCCEEDED.
    const sql = await sqlAlMotor('DELETE FROM ventas WHERE id = 1', 'ventas');
    const site = sql.slice(sql.toUpperCase().lastIndexOf('DELETE FROM'));
    expect(site).toContain('main.test.`ventas`');
    // Un CTE no admite namespace, así que una coordenada NO la puede capturar.
    expect(site).not.toMatch(/DELETE\s+FROM\s+`?ventas`?\s/i);
  });

  it('⭐⭐⭐ P·5 · REGRESIÓN · un DELETE con el destino YA CUALIFICADO por el usuario', async () => {
    // ⛔⛔ **La tercera ruta del mismo fallo**, encontrada por el gate de P·6.
    //
    // El test de arriba pasa el destino PELADO (`ventas`). Un usuario lo escribe
    // CUALIFICADO (`DELETE FROM main.test.ventas`) — y ahí `rewriteDottedFromRefs` ya
    // lo ha colapsado a `ventas` en el SQL, porque un `DELETE FROM` **lleva la palabra
    // FROM**. El token declarado seguía diciendo `main.test.ventas`, no casaba, y
    // `qualifyWriteTarget` **devolvía el SQL intacto EN SILENCIO**.
    //
    // Resultado medido en vivo (`p6-b-diag-rodeo.ts`): destino PELADO **junto a la CTE
    // homónima** — la única combinación que hace FALLAR el `AND col IS NOT NULL`, o
    // sea que **hacía imposible el único rodeo seguro del corruptor de C3**.
    //
    // Es §12·19 por tercera vez: *un gate que mide con el nombre que le viene bien no
    // mide el sistema*. El de arriba medía el pelado.
    const sql = await sqlAlMotor('DELETE FROM main.test.ventas WHERE id = 1', 'main.test.ventas');
    const site = sql.slice(sql.toUpperCase().lastIndexOf('DELETE FROM'));
    expect(site).toContain('main.test.`ventas`');
    expect(site).not.toMatch(/DELETE\s+FROM\s+`?ventas`?\s/i);
  });

  it('⛔ el NEGATIVO · por DuckDB se sigue cualificando a `lake."<ns>"."ds_<id>"`', async () => {
    // Sin esto el test anterior aprobaría un sistema que rompió el otro motor. DuckDB
    // no ha cambiado: su catálogo adjunto se llama `lake` y sus tablas son físicas.
    motorActivo = 'duckdb';
    const sql = await sqlAlMotor('UPDATE ventas SET a = 1', 'ventas');
    // `datasetTableName` quita los guiones del uuid: `ds-ventas` → `ds_dsventas`.
    expect(sql).toContain('lake."main.test"."ds_dsventas"');
  });

  it('un destino YA cualificado no se toca dos veces', async () => {
    const sql = await sqlAlMotor('UPDATE main.test.`ventas` SET a = 1', 'ventas');
    expect(sql).not.toContain('main.test.`main.test`');
  });

  // ═════════════════════════════════════════════════════════════════
  // ⛔⛔ LA REGRESIÓN QUE SE ESCAPÓ A PRODUCCIÓN (2026-08-10)
  //
  // La primera escritura real de un usuario fue `UPDATE main.default.diets SET …` y
  // Spark contestó:
  //     UnresolvedRelation [main, default, main.default.diets]
  //
  // El destino se cualificó DOS VECES. `extractDmlTarget` devuelve el token TAL COMO
  // LO ESCRIBIÓ EL USUARIO, así que trae el namespace siempre que él lo escriba — y
  // la puerta le anteponía el namespace otra vez.
  //
  // ⚠️ Ningún gate lo vio porque TODOS pasaban el nombre pelado (`ds.name`): medían
  // una forma que ningún usuario escribe. §12·2 — la sonda tiene que medir el mismo
  // vocabulario que el sistema real.
  // ═════════════════════════════════════════════════════════════════
  it('⛔⛔ REGRESIÓN · un token CUALIFICADO no se cualifica dos veces', async () => {
    const sql = await sqlAlMotor('UPDATE main.test.ventas SET a = 1', 'main.test.ventas');
    expect(sql).toContain('main.test.`ventas`');
    expect(sql).not.toContain('main.test.`main.test.ventas`');
    expect(sql).not.toMatch(/main\.test\.`?main\.test/);
  });

  it('⛔ REGRESIÓN · cualificado A MEDIAS (`schema.tabla`) tampoco', async () => {
    // Es como cualifica mucha gente: el schema pero no el catálogo.
    const sql = await sqlAlMotor('UPDATE test.ventas SET a = 1', 'test.ventas');
    expect(sql).toContain('main.test.`ventas`');
    expect(sql).not.toContain('`test.ventas`');
  });

  it('un nombre lógico CON PUNTO que no es el namespace se deja intacto', async () => {
    // Medido: 6 de 89 datasets llevan punto en el nombre. Recortar por el último
    // punto —el atajo obvio— se los comería.
    const sql = await sqlAlMotor('UPDATE ventas SET a = 1', 'ventas');
    expect(sql).toContain('main.test.`ventas`');
  });
});

// ═══════════════════════════════════════════════════════════════════
// W3·a · LA VERDAD EN EL LEDGER (D8)
//
// El ledger declaraba `engine:'duckdb'` y `attributable:false` con LITERALES —
// ciertos hasta W2, falsos desde entonces. El primero es la columna con la que se
// responde «¿qué motor produjo este dato?» en una auditoría; el segundo decide si
// `ratify` puede reconciliar la transacción o no lo hará nunca.
// ═══════════════════════════════════════════════════════════════════
describe('W3·a · el ledger declara lo que PASÓ, no literales', () => {
  it('⭐ el `engine` del asiento es el motor que escribió', async () => {
    await sqlAlMotor('UPDATE ventas SET a = 1', 'ventas');
    expect(metadataDelLedger().engine).toBe('spark');
  });

  it('⛔ el NEGATIVO · por DuckDB el asiento dice duckdb', async () => {
    // Sin este par, «pon spark» pasaría por derivación sin serlo.
    motorActivo = 'duckdb';
    await sqlAlMotor('UPDATE ventas SET a = 1', 'ventas');
    expect(metadataDelLedger().engine).toBe('duckdb');
  });

  it('⭐⭐⭐ W3·c · por Spark, `attributable` es TRUE — y es una DECLARACIÓN, no un flag', async () => {
    // ⭐ Este test estaba escrito al revés y se invirtió AQUÍ, a propósito: mientras la
    // cara firmaba con un uuid propio, `true` habría convertido transacciones
    // `unverifiable` (honestas) en `aborted` (falsas). Se invierte sólo cuando el
    // mecanismo que lo hace cierto existe — no antes.
    //
    // Lo que declara: «el commit de esta operación llevará MI id». La otra mitad del
    // contrato está en `lib/governance/write-claim.ts`, que busca EXACTAMENTE este
    // campo entre las txn `open` recientes del dataset. Declarar y buscar son el mismo
    // dato, así que no se pueden desincronizar.
    await sqlAlMotor('UPDATE ventas SET a = 1', 'ventas');
    expect(metadataDelLedger().attributable).toBe(true);
  });

  it('⛔ el NEGATIVO · por DuckDB sigue en FALSE — no pasa por la cara, nadie firma su commit', async () => {
    // Sin este par, `attributable:true` sería un literal nuevo en vez de una
    // derivación. DuckDB commitea sin pasar por la cara (cero eventos en
    // `access_events`), así que declarar que su commit lleva el id sería mentir en la
    // dirección cara: `ratify` preguntaría, no encontraría el snapshot y declararía
    // `aborted` una escritura que sí ocurrió.
    motorActivo = 'duckdb';
    await sqlAlMotor('UPDATE ventas SET a = 1', 'ventas');
    expect(metadataDelLedger().attributable).toBe(false);
  });

  it('⭐ el destino registrado es la coordenada del motor, no la de otro', async () => {
    await sqlAlMotor('UPDATE ventas SET a = 1', 'ventas');
    expect(metadataDelLedger().write_target).toBe('main.test.`ventas`');
  });
});
