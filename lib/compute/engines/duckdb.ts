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
    // Se puebla con el harness diferencial (F3), no por fe — junction.md §6.
    features: [],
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
      subject: req.session.principal.userId ?? undefined,
      maxRows: req.maxRows,
      overlaySchema: bindingOverlaySchema(req.catalog.entries) as SchemaColumn[],
      allowWrites: isWrite,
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
      // Consecuencia si F4 enruta escrituras por aquí tal cual: el oráculo de
      // frescura (`icebergFreshness` → RPC `iceberg_freshness`, que lee justo esas
      // tablas) seguirá diciendo "no caught up" DESPUÉS de una escritura exitosa →
      // los lectores STRICT caerán a PG indefinidamente y PG quedará como una
      // proyección desfasada de un Iceberg que sí avanzó. Split-brain silencioso.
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
