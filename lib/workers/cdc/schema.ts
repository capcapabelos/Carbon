// lib/workers/cdc/schema.ts
// Translate the persisted CDC stream config (cdc_syncs.schema_columns +
// primary_keys) into the output dataset's schema, and coerce raw Postgres
// values into JSON-safe shapes for dataset_rows. The schema_columns already
// carry the three CDC system columns (__is_deleted/__timestamp/__lsn) prepended
// by NewCDCSyncView, so the output dataset is the source columns plus the
// changelog metadata — exactly the "change stream" shape.

/** One element of cdc_syncs.schema_columns (as persisted by NewCDCSyncView). */
export interface CdcSchemaCol {
  name: string;
  type: string;            // canonical base type ('Integer','String','Decimal','Boolean','Long', …)
  precision?: number | null;
  scale?: number | null;
  system?: boolean;        // a CDC system column (locked)
}

/** datasets.schema element shape. */
export interface DatasetSchemaCol {
  name: string;
  type: string;
  nullable: boolean;
  isPrimaryKey?: boolean;
}

export const SYSTEM_COL_NAMES = ['__is_deleted', '__timestamp', '__lsn'] as const;
export type SystemColName = (typeof SYSTEM_COL_NAMES)[number];

/** Build the output dataset's schema from the persisted CDC config. System
 *  columns are NOT NULL; the primary-key flag is stamped onto the configured
 *  replication-identity columns (the editable PK subset). */
export function buildCdcDatasetSchema(schemaColumns: CdcSchemaCol[], primaryKeys: string[]): DatasetSchemaCol[] {
  const pk = new Set(primaryKeys ?? []);
  return (schemaColumns ?? [])
    .filter((c) => c && c.name)
    .map((c) => ({
      name: c.name,
      type: c.type || 'String',
      nullable: !c.system,
      isPrimaryKey: pk.has(c.name),
    }));
}

/** The real (non-system) source columns of the stream, in order. */
export function realColumns(schemaColumns: CdcSchemaCol[]): CdcSchemaCol[] {
  return (schemaColumns ?? []).filter((c) => c && c.name && !c.system);
}

/** Make a raw value from a pg snapshot row / WAL tuple safe to JSON.stringify
 *  into a dataset_rows.data jsonb. Dates → ISO, Buffers → base64, bigint →
 *  string. Recurses into arrays/objects (e.g. int8[], range/composite types
 *  whose pg parsers yield nested bigint/Date) so JSON.stringify never throws on
 *  a buried bigint. */
export function coerceForJson(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return value.toString('base64');
  if (value instanceof Uint8Array) return Buffer.from(value).toString('base64');
  if (Array.isArray(value)) return value.map(coerceForJson);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = coerceForJson(v);
    return out;
  }
  return value;
}

/** Double-quote a Postgres identifier (schema / table / column), escaping any
 *  embedded quotes — mirrors pgQuoteIdent in the table-export writer. */
export function quoteIdent(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`;
}

/** schema.table → "schema"."table" (schema optional). */
export function quoteRelation(schema: string | null | undefined, table: string): string {
  return schema ? `${quoteIdent(schema)}.${quoteIdent(table)}` : quoteIdent(table);
}

/** Convert a Postgres LSN ("0/16B6240") into a monotonic numeric value for the
 *  __lsn ordering column. Fits in a JS number for the foreseeable WAL lifetime
 *  (2^53 bytes ≈ 9 PB of total WAL); the high 32 bits are the segment. */
export function lsnToNumber(lsn: string | null | undefined): number {
  if (!lsn) return 0;
  const [hi, lo] = String(lsn).split('/');
  if (lo === undefined) return Number.parseInt(hi, 16) || 0;
  const v = (BigInt(`0x${hi}`) << BigInt(32)) | BigInt(`0x${lo}`);
  return Number(v);
}

/** Convert a MySQL binlog position (file + offset) into a monotonic __lsn
 *  number. The file index dominates ordering (it increments on every rotate),
 *  the offset is the within-file tiebreaker: fileIndex·2^32 + offset. */
export function mysqlPosToNumber(file: string | null | undefined, pos: number): number {
  const m = /(\d+)\s*$/.exec(file || '');
  const fileIdx = m ? Number(m[1]) : 0;
  return fileIdx * 4_294_967_296 + (Number(pos) || 0);
}

/** Parse a MySQL cursor "mysql-bin.000042:512345" → { filename, position }. */
export function parseMysqlCursor(cursor: string | null | undefined): { filename: string; position: number } | null {
  if (!cursor) return null;
  const i = cursor.lastIndexOf(':');
  if (i < 0) return null;
  const filename = cursor.slice(0, i);
  const position = Number(cursor.slice(i + 1));
  if (!filename || !Number.isFinite(position)) return null;
  return { filename, position };
}

/** Convert a SQL Server change-table LSN hex string ("0x0000003B000001A0…",
 *  a binary(10) = 20 hex chars) into a monotonic __lsn number. The high bytes
 *  dominate ordering, so the top 7 bytes (56 bits < 2^53) preserve order;
 *  within a transaction the row_index is the finer tiebreaker. */
export function lsnHexToNumber(hex: string | null | undefined): number {
  if (!hex) return 0;
  const clean = (hex.startsWith('0x') || hex.startsWith('0X')) ? hex.slice(2) : hex;
  const top = clean.slice(0, 14) || clean;
  const v = parseInt(top, 16);
  return Number.isFinite(v) ? v : 0;
}
