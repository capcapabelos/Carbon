// lib/compute/engines/duckdb.ts
//
// Adaptador del motor DuckDB — el motor INTERACTIVO del Warehouse (cómputo + DML
// sobre Iceberg, decisión 2026-07-09). Envuelve `duck-client` (que ya hace query
// tipado + JWT de workspace + `write_target` + el envelope de escritura de F4.1) y
// lo presenta como un `SqlEngineAdapter` detrás de la puerta.
//
// Cero motor nuevo: esto es la JUNTA que convierte "duck-server es un servicio que
// llamo a pelo desde el sql-editor" en "DuckDB es un motor intercambiable detrás de
// Junction". El adaptador NO resuelve nombres lógicos ni política: recibe el SQL ya
// cualificado a FQN física y el `GovernanceContext` cerrado.

import { duckQuery, DuckQueryError } from '@/lib/warehouse/query/duck-client';
import { tenantWarehouseNameForWorkspace } from '@/lib/storage/tenant-warehouse';
import type { SchemaColumn } from '@/lib/types/iceberg-decode';
import type { QueryRequest, QueryResult, ItemSchemaColumn } from '../contract';
import {
  bindingOverlaySchema,
  EngineCapabilityError,
  EngineUnavailableError,
  type EngineCapabilities,
  type SqlEngineAdapter,
} from '../engine-adapter';

/** Namespace destino a asegurar (parent-first) antes de un CTAS. Se DERIVA del
 *  `writeTarget` autorizado (`lake."<ns>"."ds_x"`) en vez de pedirlo aparte: el
 *  destino ya está autorizado fuera-de-banda, así que su namespace no es un dato
 *  nuevo que el caller pueda contradecir. */
/**
 * M2c · La rebanada autorizada, en la forma que espera el motor:
 * `{ nombre lógico en minúsculas → identidad física }`.
 *
 * No construye nada nuevo: `entries` es lo que la puerta ACABA de autorizar tabla por
 * tabla. Lo que cambia es a quién se le da. Hasta ahora Node sustituía los nombres con
 * expresiones regulares y mandaba el SQL ya cualificado; con la rebanada, el motor
 * resuelve sobre su propio AST y **lo que no esté aquí se delata** en vez de colarse.
 */
/**
 * ⭐ P2 · ¿Se enruta cada query al warehouse de su inquilino?
 *
 * Palanca, no constante, porque el gate no es de código: es que las tablas ya
 * vivan en el espacio del inquilino (P5). Mientras no sea así, encenderlo es una
 * caída, no una mejora — ver el comentario largo en `runQuery`.
 */
export function enrutadoPorInquilinoActivo(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.DUCK_TENANT_WAREHOUSE_ROUTING ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'on';
}

export function sliceDeCatalogo(
  entries: ReadonlyArray<{ token: string; fqn: string }>,
): Record<string, string> {
  const slice: Record<string, string> = {};
  for (const e of entries) {
    if (e.token && e.fqn) slice[e.token.toLowerCase()] = e.fqn;
  }
  return slice;
}

export function namespaceOfFqn(fqn: string): string | undefined {
  // `lake."main.default"."ds_x"` → main.default   |   `lake.datasets.ds_x` → datasets
  const quoted = fqn.match(/^[^.]+\."([^"]+)"\./);
  if (quoted) return quoted[1];
  const bare = fqn.match(/^[^.]+\.([^."]+)\./);
  return bare ? bare[1] : undefined;
}

function toItemColumns(cols: Array<{ name: string; type: string; nullable: boolean }>): ItemSchemaColumn[] {
  return cols.map((c) => ({ name: c.name, type: c.type, nullable: c.nullable }));
}

/**
 * Whitelist de features SQL — **DERIVADA DE UNA EJECUCIÓN REAL, no escrita a mano.**
 *
 *   Fuente:   scripts/duckdb/f3-equivalence-harness.ts (eje B, 25 sondas)
 *   Contra:   duck-production-ef4a.up.railway.app (duck-server / DuckDB 1.5.x)
 *   Fecha:    2026-07-28 · Resultado: 25/25 soportadas, 0 divergencias
 *
 * Cada entrada significa: el motor ejecutó la sonda **y devolvió el resultado
 * correcto** — no solo que parseó. Incluye las tres que junction.md §10 marcaba como
 * frágiles en el roundtrip de Substrait (`cte-recursive`, `exists-predicate`,
 * `grouping-sets`): DuckDB las cubre, lo que refuerza mantener la ruta SQL-texto y
 * diferir el IR portable.
 *
 * ⚠️ SESGO CONOCIDO DEL CORPUS: las sondas están escritas en dialecto **DuckDB**
 * (`QUALIFY`, `DISTINCT ON`, `json_extract_string`, `len()`, `{'a':1}.a`). Por eso un
 * 25/25 mide *"esta build de DuckDB cubre X"*, NO *"X es portable entre motores"*.
 * Cuando Karma entre, su whitelist necesita el corpus traducido a su dialecto —
 * reutilizar estos resultados sería exactamente el declarar-por-fe que F3 evita.
 *
 * NO editar a mano: re-derivar corriendo el harness.
 */
const DUCKDB_FEATURES: readonly string[] = [
  'cte', 'cte-recursive', 'union-all', 'except-intersect',
  'window-function', 'window-frame', 'qualify', 'grouping-sets', 'aggregate-filter',
  'lateral-join', 'full-outer-join', 'distinct-on',
  'case-expression', 'subquery-scalar', 'exists-predicate',
  'string-functions', 'regex', 'json-access', 'array-functions', 'struct-access',
  'timestamp-arithmetic', 'timezone-cast', 'decimal-precision',
  'order-by-expression', 'limit-offset',
];

const CAPABILITIES = (): EngineCapabilities => {
  const url = process.env.DUCK_SERVER_URL ?? '';
  return {
    substrate: 'iceberg',
    sql: true,
    read: true,
    write: true,
    dialect: 'duckdb',
    available: Boolean(url),
    unavailableReason: url ? undefined : 'DUCK_SERVER_URL no configurada',
    features: DUCKDB_FEATURES,
  };
};

export const duckdbEngine: SqlEngineAdapter = {
  engine: 'duckdb',

  capabilities: CAPABILITIES,

  async runQuery(req: QueryRequest, opts): Promise<QueryResult> {
    const caps = CAPABILITIES();
    if (!caps.available) {
      throw new EngineUnavailableError('duckdb', caps.unavailableReason ?? 'sin configurar');
    }
    // DuckDB opera el substrato iceberg. Un binding `pg` (JSONB en dataset_rows) no
    // es suyo — fallar aquí es la frontera, no un fallback silencioso.
    if (req.catalog.substrate !== 'iceberg') {
      throw new EngineCapabilityError('duckdb', `el substrato "${req.catalog.substrate}"`);
    }

    const workspaceId = req.session.principal.workspaceId;
    if (!workspaceId) {
      // El JWT de duck-server es de WORKSPACE: sin él no hay tenencia que enforcear.
      throw new EngineCapabilityError('duckdb', 'una query sin workspace (tenencia indeterminable)');
    }

    // ── ⭐ P2 · El espacio de la organización viaja EN LA PETICIÓN ─────────────
    //
    // Espeja lo que `ingest-client.ts` y `read-client.ts` llevan haciendo con
    // ml-runner desde P3: el inquilino lo resuelve Carbon —que es quien lo sabe— y
    // no el motor, porque hacerlo allí exigiría una variable de entorno por
    // organización, o sea un duck-server desplegado por cliente.
    //
    // 🔴 **APAGADO POR DEFECTO, y el motivo está MEDIDO (2026-08-05):** los ocho
    // warehouses de inquilino existen y están `active`… y **vacíos**. P1 los creó;
    // P5 —mover las tablas que ya existen— nunca ocurrió, y la cabecera de
    // `tenant-warehouse.ts` lo dice desde el primer día. Medido contra Lakekeeper:
    // el warehouse compartido tiene las tablas y `carbon-test-w-7b50…` —el del
    // único workspace con datos, 112 datasets— tiene **cero namespaces**.
    //
    // Enrutar hoy no aislaría a nadie: dejaría al único inquilino con datos
    // mirando un espacio vacío, o sea «tabla no encontrada» en todas. Por eso el
    // camino se construye entero y se enciende con `DUCK_TENANT_WAREHOUSE_ROUTING`
    // cuando P5 haya movido las tablas — no antes.
    const warehouse = enrutadoPorInquilinoActivo()
      ? await tenantWarehouseNameForWorkspace(workspaceId)
      : null;

    const isWrite = req.op === 'write';
    const writeTarget = req.session.writeTarget;
    if (isWrite && !writeTarget) {
      // Deny-by-default de tenencia (F4.2): un DML sin destino autorizado fuera-de-
      // banda no se manda al motor. duck-server lo rechazaría igual (403); cortarlo
      // aquí hace el fallo legible y ahorra el round-trip.
      throw new EngineCapabilityError('duckdb', 'un write sin `writeTarget` autorizado');
    }

    const result = await duckQuery({
      sql: req.sql,
      workspaceId,
      ...(warehouse ? { warehouse } : {}),
      subject: req.session.principal.userId ?? undefined,
      maxRows: req.maxRows,
      overlaySchema: bindingOverlaySchema(req.catalog.entries) as SchemaColumn[],
      allowWrites: isWrite,
      // M2c · la REBANADA AUTORIZADA. Ya la tenemos montada: `entries` es
      // token lógico → identidad física, y es lo que la puerta acaba de autorizar
      // tabla por tabla. Enviándola, el motor resuelve por su AST —descubre TODAS
      // las tablas, no sólo las que casan un patrón tras FROM/JOIN— y lo que no
      // esté en ella se delata. En SOMBRA: compara y LOGuea, no altera nada.
      ...(isWrite
        ? {}
        : {
            catalogSlice: sliceDeCatalogo(req.catalog.entries),
            // M2c · ENFORCE (2026-07-31). El motor resuelve sobre su AST y lo que no
            // esté en la rebanada es un 403. Gate: el diferencial en frío —35 formas,
            // 34 idénticas, `sin_resolver` 0, `sin_ast` 0— y la 35ª a FAVOR del AST
            // (la sustitución por texto corrompía literales; ver duck-plan.ts §M2c).
            resolveMode: 'enforce' as const,
            ...(req.logicalSql ? { logicalSql: req.logicalSql } : {}),
          }),
      ...(writeTarget ? { writeTarget, ensureNamespace: namespaceOfFqn(writeTarget) } : {}),
      signal: opts?.signal,
    });

    if (isWrite) {
      const rows = result.rowsAffected ?? 0;
      // ⚠️⚠️ HUECO CONOCIDO — PREREQUISITO DURO DE F4, NO LO ASUMAS RESUELTO ⚠️⚠️
      //
      // Este `CommitResult` refleja lo que el MOTOR commiteó en el catálogo (el CAS
      // de Lakekeeper sobre metadata.json). NO toca el CONTROL-PLANE: no registra
      // `dataset_transactions`, no actualiza `datasets.row_count` ni el sync log.
      //
      // Consecuencia REAL (corregido 2026-07-28 tras leer el oráculo: la versión
      // anterior de este comentario razonaba mal la dirección del fallo).
      // `iceberg_freshness` (20261225_lakehouse_read_router.sql) calcula
      //   caught_up = ∃ iceberg_sync_log(succeeded).pg_transaction_id = última txn
      //               committed de dataset_transactions_all
      // Un write de DuckDB NO toca ninguna de las dos tablas ⇒ **el veredicto no
      // cambia**. De ahí salen tres modos de fallo, y el peor no es el obvio:
      //   (a) si estaba caught_up=true: los STRICT siguen sirviendo Iceberg (que sí
      //       avanzó) — los datos se ven, pero `datasets.row_count`/`last_sync_at`
      //       quedan MINTIENDO a la UI y a todo consumidor de stats.
      //   (b) si estaba false: la escritura es invisible para el oráculo.
      //   (c) ⚠️ EL PEOR: un `sync.full` posterior es un replace, y replace es
      //       `drop_table` + create (ml-runner/app/lakehouse/writer.py:468-471) →
      //       **OBLITERA el write de DuckDB en silencio**, sin que nada lo registre.
      //
      // Por qué no se resuelve aquí: la primitiva que SÍ lo hace bien es
      // `withNativeControlPlane` (lib/lakehouse/iceberg-native-write.ts:156) — y
      // **no está exportada**, porque su contrato hoy es "un control-plane, N
      // data-planes" con el data-plane pasado como closure. Cablear DuckDB como 4º
      // data-plane es trabajo de F4/F5 (ver f4-governed-dml-approach.md §2.3), no
      // algo que un adaptador deba improvisar por su cuenta.
      //
      // F2 es inerte, así que hoy esto no lo ejecuta nadie. Se documenta AQUÍ, en
      // el punto exacto, para que F4 no lo descubra en producción.
      return {
        columns: [],
        rows: [],
        totalRows: 0,
        // duck-server reporta filas afectadas, no el snapshot id: el snapshot lo
        // posee el catálogo, no el motor.
        commit: { sink: 'iceberg', rows },
        engine: 'duckdb',
      };
    }

    return {
      columns: toItemColumns(result.columns),
      rows: result.rows,
      totalRows: result.totalRows,
      engine: 'duckdb',
    };
  },
};

export { DuckQueryError };
