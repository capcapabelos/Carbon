// lib/workers/table-export/diagnose.ts
// Cell-level diagnosis of a failed destination write.
//
// When a batched INSERT/UPSERT trips a Postgres constraint, Postgres reports the
// SQLSTATE but rarely the offending row/column/value (a multi-row INSERT just
// says "value too long for type character varying(255)" with no column, no row,
// no value). Here we re-scan the exact batch that failed against the destination
// column metadata to pinpoint the cell — column, the limit, the actual value and
// its length/magnitude, and the dataset row_index — so the Build log reads like
//   Value too long for column "email" (varchar(255)). Row #4821 has 312
//   characters but the column allows 255: "marketing+verylong…".
// instead of a generic "a value is too long". Returns null when it can't localise
// the cause, in which case the caller falls back to the SQLSTATE-only mapper.

import { TableExportError } from './errors';
import type { DestColumn } from './destination';

export interface WriteDiagnostics {
  /** Destination column metadata, aligned positionally to the written columns. */
  meta: Array<DestColumn | undefined>;
  /** Absolute dataset row_index for each row in the batch (same order as rows). */
  rowIndexes: number[];
}

interface DiagCtx {
  columns: string[];
  meta: Array<DestColumn | undefined>;
  rows: unknown[][];
  rowIndexes: number[];
  schema: string;
  table: string;
}

// Character count by code points (Postgres counts characters, not UTF-16 units).
const charLen = (v: unknown): number => [...String(v)].length;

function preview(v: unknown, max = 48): string {
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function typeLabel(m?: DestColumn): string {
  if (!m) return 'the column';
  const udt = (m.udtName || '').toLowerCase();
  if (m.maxLength != null && (udt === 'varchar' || m.type === 'character varying')) return `varchar(${m.maxLength})`;
  if (m.maxLength != null && (udt === 'bpchar' || m.type === 'character')) return `char(${m.maxLength})`;
  if (m.precision != null) return `numeric(${m.precision},${m.scale ?? 0})`;
  return m.type;
}

// Postgres DETAIL on a key violation: `Key (a, b)=(1, 2) already exists.` /
// `Key (a)=(1) is not present in table "x".` Best-effort split on ", ".
function parseKeyDetail(detail?: string): { cols: string[]; vals: string[] } | null {
  if (!detail) return null;
  const m = /Key \((.+?)\)=\((.+?)\)/.exec(detail);
  if (!m) return null;
  return { cols: m[1].split(', ').map(s => s.trim()), vals: m[2].split(', ').map(s => s.trim()) };
}

function findRowByKey(ctx: DiagCtx, cols: string[], vals: string[]): number | null {
  const idx = cols.map(c => ctx.columns.indexOf(c));
  if (idx.some(i => i < 0)) return null; // key column isn't one we wrote → can't locate
  for (let r = 0; r < ctx.rows.length; r += 1) {
    if (idx.every((ci, k) => String(ctx.rows[r][ci]) === vals[k])) return ctx.rowIndexes[r];
  }
  return null;
}

export function diagnoseWriteError(err: unknown, ctx: DiagCtx): TableExportError | null {
  const pg = err as { code?: string; column?: string; constraint?: string; detail?: string };
  switch (pg?.code) {
    case '22001': return diagnoseTooLong(ctx);
    case '22003': return diagnoseNumericRange(ctx);
    case '23502': return diagnoseNotNull(pg, ctx);
    case '23505': return diagnoseUnique(pg, ctx);
    case '23503': return diagnoseFk(pg, ctx);
    default: return null;
  }
}

// 22001 string_data_right_truncation — the flagship case.
function diagnoseTooLong(ctx: DiagCtx): TableExportError | null {
  let first: { col: string; ci: number; limit: number; len: number; row: number; val: unknown } | null = null;
  let overflowing = 0;
  for (let c = 0; c < ctx.columns.length; c += 1) {
    const m = ctx.meta[c];
    if (!m || m.maxLength == null) continue;
    for (let r = 0; r < ctx.rows.length; r += 1) {
      const v = ctx.rows[r][c];
      if (v == null) continue;
      const len = charLen(v);
      if (len > m.maxLength) {
        overflowing += 1;
        if (!first || ctx.rowIndexes[r] < first.row) {
          first = { col: ctx.columns[c], ci: c, limit: m.maxLength, len, row: ctx.rowIndexes[r], val: v };
        }
      }
    }
  }
  if (!first) return null;
  const more = overflowing > 1 ? ` (the first of ${overflowing} values over the limit in this batch)` : '';
  return new TableExportError(
    'value_too_long',
    `Value too long for column "${first.col}" (${typeLabel(ctx.meta[first.ci])}). Row #${first.row} has ${first.len} characters but the column allows ${first.limit}: "${preview(first.val)}". Widen "${first.col}" to at least varchar(${first.len}) in your database, or trim the source data${more}.`,
    [first.col],
  );
}

// 22003 numeric_value_out_of_range — too many digits before the decimal.
function diagnoseNumericRange(ctx: DiagCtx): TableExportError | null {
  let first: { col: string; ci: number; allowed: number; digits: number; row: number; val: unknown } | null = null;
  for (let c = 0; c < ctx.columns.length; c += 1) {
    const m = ctx.meta[c];
    if (!m || m.precision == null) continue;
    const allowed = m.precision - (m.scale ?? 0);
    for (let r = 0; r < ctx.rows.length; r += 1) {
      const v = ctx.rows[r][c];
      if (v == null || v === '') continue;
      const n = typeof v === 'number' ? v : Number(String(v));
      if (!Number.isFinite(n)) continue;
      const digits = Math.floor(Math.abs(n)).toString().length;
      if (digits > allowed) {
        if (!first || ctx.rowIndexes[r] < first.row) {
          first = { col: ctx.columns[c], ci: c, allowed, digits, row: ctx.rowIndexes[r], val: v };
        }
      }
    }
  }
  if (!first) return null;
  return new TableExportError(
    'numeric_out_of_range',
    `Number out of range for column "${first.col}" (${typeLabel(ctx.meta[first.ci])}). Row #${first.row} is ${preview(first.val)} — ${first.digits} digits before the decimal, but the column only allows ${first.allowed}. Increase the column's precision in your database, or scale the source value down.`,
    [first.col],
  );
}

// 23502 not_null_violation — Postgres gives the column; we add the row.
function diagnoseNotNull(pg: { column?: string }, ctx: DiagCtx): TableExportError | null {
  const col = pg.column;
  if (!col) return null;
  const ci = ctx.columns.indexOf(col);
  let row: number | null = null;
  if (ci >= 0) {
    for (let r = 0; r < ctx.rows.length; r += 1) {
      const v = ctx.rows[r][ci];
      if (v == null || v === '') { row = ctx.rowIndexes[r]; break; }
    }
  }
  const at = row != null ? ` Row #${row} is empty.` : '';
  return new TableExportError(
    'not_null_violation',
    `Column "${col}" is NOT NULL, but the export is sending an empty value.${at} Map a non-empty source value to "${col}", or make the column nullable / give it a default in your database.`,
    [col],
  );
}

// 23505 unique_violation — parse the duplicated key, locate the row.
function diagnoseUnique(pg: { constraint?: string; detail?: string }, ctx: DiagCtx): TableExportError {
  const c = pg.constraint ? ` ("${pg.constraint}")` : '';
  const parsed = parseKeyDetail(pg.detail);
  if (!parsed) {
    return new TableExportError(
      'unique_violation',
      `A duplicate value violates a unique constraint${c} on the destination. Use the "Merge" export mode to update existing rows instead of inserting duplicates.`,
    );
  }
  const keyStr = parsed.cols.map((k, i) => `${k}="${parsed.vals[i]}"`).join(', ');
  const row = findRowByKey(ctx, parsed.cols, parsed.vals);
  const at = row != null ? `Row #${row}` : 'A row';
  const kind = parsed.cols.length > 1 ? 'unique key' : 'column';
  return new TableExportError(
    'unique_violation',
    `${at} duplicates an existing destination row on ${kind}${c}: ${keyStr}. Use the "Merge" export mode to update the existing row instead of inserting a duplicate.`,
    parsed.cols,
  );
}

// 23503 foreign_key_violation (on insert) — child references a missing parent.
function diagnoseFk(pg: { constraint?: string; detail?: string }, ctx: DiagCtx): TableExportError {
  const c = pg.constraint ? ` ("${pg.constraint}")` : '';
  const parsed = parseKeyDetail(pg.detail);
  if (!parsed) {
    return new TableExportError(
      'fk_referenced',
      `A value violates a foreign key${c} on the destination. The referenced row must exist in the parent table before this one can be written.`,
    );
  }
  const parent = /is not present in table "([^"]+)"/.exec(pg.detail || '')?.[1] ?? null;
  const keyStr = parsed.cols.map((k, i) => `${k}="${parsed.vals[i]}"`).join(', ');
  const row = findRowByKey(ctx, parsed.cols, parsed.vals);
  const at = row != null ? `Row #${row}` : 'A row';
  return new TableExportError(
    'fk_referenced',
    `${at} references a missing parent on foreign key${c}: ${keyStr}${parent ? ` is not present in "${parent}"` : ''}. Load the parent row first, or remove the reference.`,
    parsed.cols,
  );
}
