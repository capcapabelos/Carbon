// lib/ml/runner/python/column-types.ts
//
// Coerces an arbitrary dataset column type label to one of the five
// types the Python service understands. Used by materializeViaPython
// and trainViaPython to translate DB-stored column types into the
// strict wire enum.
//
// The DB stores user-provided / inferred type labels which are loose
// (e.g. "INTEGER", "double precision", "VARCHAR(255)", "timestamp without time zone").
// The runner only accepts: integer | number | string | boolean | timestamp.

import type { SupportedColumnType } from './types';

const SUPPORTED: ReadonlySet<SupportedColumnType> = new Set([
  'integer',
  'number',
  'string',
  'boolean',
  'timestamp',
]);

export function normalizeColumnType(raw: string): SupportedColumnType {
  const lower = raw.trim().toLowerCase();
  if (SUPPORTED.has(lower as SupportedColumnType)) {
    return lower as SupportedColumnType;
  }
  if (/(^|\W)(int|bigint|smallint|serial)\b/.test(lower)) return 'integer';
  if (/(^|\W)(float|double|real|numeric|decimal)\b/.test(lower)) return 'number';
  if (/(^|\W)(bool)\b/.test(lower)) return 'boolean';
  if (/(timestamp|date|time)/.test(lower)) return 'timestamp';
  return 'string';
}
