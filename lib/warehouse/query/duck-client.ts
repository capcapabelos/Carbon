// lib/warehouse/query/duck-client.ts
//
// Cliente Node de duck-server (el motor DuckDB del Warehouse). Firma un JWT de
// workspace (HS256, DUCK_JWT_SECRET) por request, POSTea el SQL YA CUALIFICADO
// (ver fqn.ts) a `/query`, y adapta el JSON tipado al envelope del SQL Editor.
//
// Tipos: duck-server devuelve columns:[{name,type,nullable}] con el tipo lógico
// derivado del schema Arrow, y BIGINT/DECIMAL/binary serializados como string
// (precisión). El OVERLAY semántico de los 12 JSON_ENCODED (Object/Map/Array/…)
// se aplica aquí, contra `datasets.schema`, reusando iceberg-decode.ts — el
// MISMO decodificador que read-client usa para NDJSON (no duplicar semántica).

import jwt from 'jsonwebtoken';

import { decodeIcebergRow, type SchemaColumn } from '../../types/iceberg-decode';

export interface DuckColumn {
  name: string;
  /** Tipo lógico BASE_TYPE (Long/String/Double/Timestamp/…). */
  type: string;
  nullable: boolean;
}

export interface DuckQueryResult {
  columns: DuckColumn[];
  rows: Record<string, unknown>[];
  rowCount: number;
  totalRows: number;
  truncated: boolean;
  /** F4.1 — filas afectadas de un WRITE (allowWrites). null si el DDL no reporta
   *  count; undefined en lecturas. */
  rowsAffected?: number | null;
}

export interface DuckErrorInfo {
  status: number;
  message: string;
  errorType?: string;
  line?: number | null;
  detail?: string;
}

/** Falla estructurada de duck-server (para el marker Monaco del editor). */
export class DuckQueryError extends Error {
  constructor(public readonly info: DuckErrorInfo) {
    super(info.message);
    this.name = 'DuckQueryError';
  }
}

const duckUrl = (): string => (process.env.DUCK_SERVER_URL ?? '').replace(/\/$/, '');
const jwtSecret = (): string => process.env.DUCK_JWT_SECRET ?? '';
const JWT_TTL_SECONDS = 120;

/** Firma el JWT de workspace que duck-server valida (require_principal). Vacío
 *  si no hay secreto (dev/red privada abierta). */
export function signWorkspaceToken(workspaceId: string, subject?: string): string {
  const secret = jwtSecret();
  if (!secret) return '';
  return jwt.sign(
    { workspace_id: workspaceId, sub: subject ?? '' },
    secret,
    { algorithm: 'HS256', expiresIn: JWT_TTL_SECONDS },
  );
}

export interface DuckQueryOpts {
  /** SQL YA CUALIFICADO (FROM lake.<ns>.ds_<id>). El caller pre-cualifica. */
  sql: string;
  workspaceId: string;
  subject?: string;
  /** ⭐ P2 — el warehouse Lakekeeper del inquilino. Ausente = el compartido (el que
   *  duck-server lleva fijo por env), que es el comportamiento de siempre.
   *
   *  Lo resuelve el CALLER, no este cliente, y a propósito: los harnesses de
   *  `scripts/duckdb/` pasan workspaceIds sintéticos («probe», «f3-harness») que no
   *  son uuids, y resolver aquí les metería una consulta a `tenant_warehouses` que
   *  falla en el parseo del uuid. El único caller gobernado —el adaptador de
   *  Junction— sí tiene un workspace real y validado. */
  warehouse?: string;
  maxRows?: number;
  /** `datasets.schema` para decodificar los 12 tipos complejos (JSON→objeto). */
  overlaySchema?: SchemaColumn[];
  /** Abre DML (F4). Default false → duck-server rechaza no-lectura. */
  allowWrites?: boolean;
  /** M2c — la REBANADA AUTORIZADA: `{nombre lógico: 'catalogo.esquema.ds_<uuid>'}`.
   *  Si va, el motor resuelve los nombres por su AST en vez de fiarse de la
   *  pre-cualificación por texto, y lo que no esté aquí **se delata**. En sombra por
   *  defecto: compara y LOGuea sin alterar lo que se ejecuta. */
  catalogSlice?: Record<string, string>;
  /** 'shadow' (default) mide · 'enforce' hace que mande el AST. */
  resolveMode?: 'shadow' | 'enforce';
  /** M2c — el SQL con nombres LÓGICOS, para que la sombra compare resolución
   *  contra resolución y no un no-op contra sí mismo. */
  logicalSql?: string;
  /** F4.1 — namespace destino a asegurar (parent-first) antes de un CTAS. Solo se
   *  honra con allowWrites=true. */
  ensureNamespace?: string;
  /** F4.2 — destino de escritura AUTORIZADO fuera-de-banda (FQN físico). duck-server
   *  rechaza (403) si el DML escribe otra tabla (deny-by-default de tenencia). */
  writeTarget?: string;
  /** Read-shadow (F1.1): si va, duck-server LOGuea el diff PG↔DuckDB en Railway
   *  (donde los logs se leen mejor que en Vercel). No altera la respuesta. */
  shadow?: { pgRows: number; pgCols: string[]; label?: string };
  signal?: AbortSignal;
}

/** Ejecuta una query en duck-server y devuelve filas tipadas + decodificadas. */
export async function duckQuery(opts: DuckQueryOpts): Promise<DuckQueryResult> {
  const url = duckUrl();
  if (!url) throw new Error('DUCK_SERVER_URL no configurada');

  const token = signWorkspaceToken(opts.workspaceId, opts.subject);
  const res = await fetch(`${url}/query`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      sql: opts.sql,
      format: 'json',
      max_rows: opts.maxRows,
      allow_writes: opts.allowWrites ?? false,
      ...(opts.warehouse ? { warehouse: opts.warehouse } : {}),
      ...(opts.ensureNamespace ? { ensure_namespace: opts.ensureNamespace } : {}),
      ...(opts.writeTarget ? { write_target: opts.writeTarget } : {}),
      ...(opts.catalogSlice && Object.keys(opts.catalogSlice).length
        ? {
            catalog_slice: opts.catalogSlice,
            resolve_mode: opts.resolveMode ?? 'shadow',
            ...(opts.logicalSql ? { logical_sql: opts.logicalSql } : {}),
          }
        : {}),
      ...(opts.shadow
        ? { shadow: { pg_rows: opts.shadow.pgRows, pg_cols: opts.shadow.pgCols, label: opts.shadow.label } }
        : {}),
    }),
    signal: opts.signal,
  });

  if (!res.ok) {
    let detail: unknown;
    try {
      detail = ((await res.json()) as { detail?: unknown }).detail;
    } catch {
      /* respuesta no-JSON */
    }
    throw new DuckQueryError(toErrorInfo(detail, res.status));
  }

  const body = (await res.json()) as {
    columns?: DuckColumn[];
    rows?: Record<string, unknown>[];
    row_count?: number;
    total_rows?: number;
    truncated?: boolean;
    write?: boolean;
    rows_affected?: number | null;
  };

  // F4.1 — envelope de ESCRITURA (allowWrites): no trae filas, solo rows_affected.
  if (body.write) {
    return {
      columns: [],
      rows: [],
      rowCount: 0,
      totalRows: 0,
      truncated: false,
      rowsAffected: body.rows_affected ?? null,
    };
  }

  let rows = body.rows ?? [];
  if (opts.overlaySchema && opts.overlaySchema.length > 0) {
    const schema = opts.overlaySchema;
    rows = rows.map((r) => decodeIcebergRow(r, schema));
  }

  return {
    columns: body.columns ?? [],
    rows,
    rowCount: body.row_count ?? rows.length,
    totalRows: body.total_rows ?? rows.length,
    truncated: body.truncated ?? false,
  };
}

function toErrorInfo(detail: unknown, status: number): DuckErrorInfo {
  if (detail && typeof detail === 'object') {
    const d = detail as Record<string, unknown>;
    return {
      status,
      message: typeof d.message === 'string' ? d.message : `duck-server ${status}`,
      errorType: typeof d.error_type === 'string' ? d.error_type : undefined,
      line: typeof d.line === 'number' ? d.line : null,
      detail: typeof d.detail === 'string' ? d.detail : undefined,
    };
  }
  return { status, message: typeof detail === 'string' ? detail : `duck-server ${status}` };
}
