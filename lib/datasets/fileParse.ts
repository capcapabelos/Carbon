// lib/datasets/fileParse.ts
// ═══════════════════════════════════════════════════════════════════
// Shared file → tabular parsing + schema inference. Extracted from the
// /api/datasets/parse route so the unstructured-dataset "Apply a schema"
// action (and any future tabularization) infers columns identically.
//
// CSV/TSV via PapaParse, Excel via SheetJS, JSON/JSONL natively. Types are
// sampled from the data (boolean → integer → decimal → date → timestamp →
// string). Values are kept as strings; we detect types ourselves.
// ═══════════════════════════════════════════════════════════════════

import Papa from 'papaparse';
import * as XLSX from 'xlsx';

/** Max rows to parse and store (safety limit). */
export const MAX_ROWS = 50_000;

export const CSV_EXTENSIONS = new Set(['csv', 'tsv', 'txt']);
export const EXCEL_EXTENSIONS = new Set(['xlsx', 'xls', 'xlsm']);
export const JSON_EXTENSIONS = new Set(['json', 'jsonl', 'ndjson']);

/** Every extension this module can turn into a tabular schema. */
export const TABULARIZABLE_EXTENSIONS = new Set<string>([
  ...CSV_EXTENSIONS, ...EXCEL_EXTENSIONS, ...JSON_EXTENSIONS,
]);

// Subset of the canonical types in lib/types/base-types.ts that sample-based
// detection produces.
export type ColumnType = 'Integer' | 'Decimal' | 'Boolean' | 'Date' | 'Timestamp' | 'String';

export interface DetectedColumn {
  name: string;
  type: ColumnType;
  nullable: boolean;
}

/** Detect a column's type by sampling values. Checks in order:
 *  boolean → integer → decimal → date → timestamp → string. */
export function detectColumnType(values: any[]): { type: ColumnType; nullable: boolean } {
  let hasNull = false;
  let couldBeBoolean = true;
  let couldBeInteger = true;
  let couldBeDecimal = true;
  let couldBeDate = true;       // strict YYYY-MM-DD only
  let couldBeTimestamp = true;  // any parseable date+time
  let sampledCount = 0;

  for (const val of values) {
    if (val === null || val === undefined || val === '') {
      hasNull = true;
      continue;
    }

    sampledCount++;
    const str = String(val).trim();

    if (couldBeBoolean && !['true', 'false', '1', '0', 'yes', 'no', 't', 'f'].includes(str.toLowerCase())) {
      couldBeBoolean = false;
    }
    if (couldBeInteger && !/^-?\d+$/.test(str)) {
      couldBeInteger = false;
    }
    if (couldBeDecimal && !/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(str)) {
      couldBeDecimal = false;
    }
    if (couldBeDate && !/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      couldBeDate = false;
    }
    if (couldBeTimestamp) {
      const d = new Date(str);
      if (isNaN(d.getTime()) || str.length < 6) {
        couldBeTimestamp = false;
      }
    }
  }

  if (sampledCount === 0) return { type: 'String', nullable: true };

  // Priority: boolean > integer > decimal > date > timestamp > string.
  if (couldBeBoolean && sampledCount >= 1) return { type: 'Boolean', nullable: hasNull };
  if (couldBeInteger) return { type: 'Integer', nullable: hasNull };
  if (couldBeDecimal) return { type: 'Decimal', nullable: hasNull };
  if (couldBeDate) return { type: 'Date', nullable: hasNull };
  if (couldBeTimestamp && sampledCount >= 2) return { type: 'Timestamp', nullable: hasNull };

  return { type: 'String', nullable: hasNull };
}

/** Detect a schema from parsed rows. Samples up to 200 rows for types. */
export function detectSchema(rows: Record<string, any>[]): DetectedColumn[] {
  if (rows.length === 0) return [];

  const columnNames: string[] = [];
  const columnSet = new Set<string>();
  for (const row of rows.slice(0, 10)) {
    for (const key of Object.keys(row)) {
      if (!columnSet.has(key)) {
        columnSet.add(key);
        columnNames.push(key);
      }
    }
  }

  const sampleSize = Math.min(rows.length, 200);
  const sampleRows = rows.slice(0, sampleSize);

  return columnNames.map((name) => {
    const values = sampleRows.map((r) => r[name]);
    const { type, nullable } = detectColumnType(values);
    return { name, type, nullable };
  });
}

/** Parse CSV/TSV content via PapaParse. */
export function parseCsv(content: string, extension: string): Record<string, any>[] {
  const result = Papa.parse(content, {
    header: true,
    skipEmptyLines: 'greedy',
    dynamicTyping: false, // keep as strings — we detect types ourselves
    delimiter: extension === 'tsv' ? '\t' : undefined,
    transformHeader: (header: string) => header.trim(),
  });
  if (result.errors.length > 0) {
    console.warn('[fileParse] CSV warnings:', result.errors.slice(0, 5));
  }
  return (result.data as Record<string, any>[]).slice(0, MAX_ROWS);
}

/** Parse an Excel workbook (first sheet) via SheetJS. */
export function parseExcel(buffer: ArrayBuffer): Record<string, any>[] {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) return [];
  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: null, raw: false });
  return rows.slice(0, MAX_ROWS);
}

/** Parse JSON (an array of objects) or JSONL/NDJSON (one object per line). */
export function parseJson(content: string, extension: string): Record<string, any>[] {
  const out: Record<string, any>[] = [];
  if (extension === 'jsonl' || extension === 'ndjson') {
    for (const line of content.split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      try { const o = JSON.parse(t); if (o && typeof o === 'object') out.push(o); } catch { /* skip */ }
      if (out.length >= MAX_ROWS) break;
    }
    return out;
  }
  try {
    const parsed = JSON.parse(content);
    const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.data) ? parsed.data : [parsed]);
    for (const o of arr) {
      if (o && typeof o === 'object' && !Array.isArray(o)) out.push(o);
      if (out.length >= MAX_ROWS) break;
    }
  } catch { /* leave empty */ }
  return out;
}

/** Parse a downloaded blob by extension into tabular rows, or [] if the
 *  extension isn't tabularizable / nothing parsed. */
export async function parseBlobToRows(blob: Blob, extension: string): Promise<Record<string, any>[]> {
  const ext = extension.toLowerCase();
  if (CSV_EXTENSIONS.has(ext)) return parseCsv(await blob.text(), ext);
  if (EXCEL_EXTENSIONS.has(ext)) return parseExcel(await blob.arrayBuffer());
  if (JSON_EXTENSIONS.has(ext)) return parseJson(await blob.text(), ext);
  return [];
}
