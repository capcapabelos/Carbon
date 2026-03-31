// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/datasets/ImportDropZone.tsx
// ═══════════════════════════════════════════════════════════════════
// Drop zone for importing CSV/Excel files into an empty dataset.
// Parses client-side with PapaParse / SheetJS, then sends rows
// to /api/datasets/ingest (upsert_rows) to populate the dataset.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useRef } from 'react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import s from './importDropZone.module.css';

// ── Supported extensions ──
const CSV_EXTENSIONS = new Set(['csv', 'tsv', 'txt']);
const EXCEL_EXTENSIONS = new Set(['xlsx', 'xls', 'xlsm']);
const ALL_ACCEPT = [...CSV_EXTENSIONS, ...EXCEL_EXTENSIONS].map(e => `.${e}`).join(',');

function getExtension(name: string): string {
  return (name.split('.').pop() || '').toLowerCase();
}

// ── Schema detection (mirrors server logic) ──
function detectSchema(rows: Record<string, any>[]): { name: string; type: string; nullable: boolean }[] {
  if (rows.length === 0) return [];
  const cols = Object.keys(rows[0]);
  const sample = rows.slice(0, 200);

  return cols.map(name => {
    let nullable = false;
    const types: string[] = [];

    for (const row of sample) {
      const v = row[name];
      if (v == null || v === '') { nullable = true; continue; }
      const str = String(v).trim();
      if (/^(true|false)$/i.test(str)) { types.push('boolean'); continue; }
      if (/^-?\d+$/.test(str) && str.length < 15) { types.push('integer'); continue; }
      if (/^-?\d+(\.\d+)?$/.test(str) && str.length < 20) { types.push('decimal'); continue; }
      if (/^\d{4}-\d{2}-\d{2}/.test(str)) { types.push('datetime'); continue; }
      types.push('string');
    }

    // Pick dominant type with priority: boolean > integer > decimal > datetime > string
    const freq: Record<string, number> = {};
    for (const t of types) freq[t] = (freq[t] || 0) + 1;
    const dominant = Object.entries(freq).sort((a, b) => b[1] - a[1])[0]?.[0] || 'string';

    return { name, type: dominant, nullable };
  });
}

// ── Parse helpers ──
function parseCsv(text: string, ext: string): Record<string, any>[] {
  const delimiter = ext === 'tsv' ? '\t' : undefined;
  const result = Papa.parse(text, { header: true, skipEmptyLines: true, delimiter });
  return (result.data as Record<string, any>[]).slice(0, 50_000);
}

function parseExcel(buffer: ArrayBuffer): Record<string, any>[] {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) return [];
  const rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: null });
  return rows.slice(0, 50_000);
}

// ── Props ──
interface Props {
  datasetId: string;
  datasetName: string;
  projectId: string;
  userId: string;
  onImported: () => void;
}

export default function ImportDropZone({ datasetId, datasetName, projectId, userId, onImported }: Props) {
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const dragCounter = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const processFile = useCallback(async (file: File) => {
    const ext = getExtension(file.name);
    if (!CSV_EXTENSIONS.has(ext) && !EXCEL_EXTENSIONS.has(ext)) {
      setError(`Unsupported file type: .${ext}. Use CSV, TSV, XLSX, or XLS.`);
      return;
    }

    setImporting(true);
    setError('');
    setProgress('Parsing file…');

    try {
      // 1. Parse client-side
      let rows: Record<string, any>[];
      if (CSV_EXTENSIONS.has(ext)) {
        const text = await file.text();
        rows = parseCsv(text, ext);
      } else {
        const buffer = await file.arrayBuffer();
        rows = parseExcel(buffer);
      }

      if (rows.length === 0) {
        setError('File is empty or could not be parsed.');
        setImporting(false);
        return;
      }

      // 2. Detect schema
      setProgress(`Detected ${rows.length} rows, ${Object.keys(rows[0]).length} columns. Importing…`);
      const schema = detectSchema(rows);

      // 3. Send to ingest API
      const resp = await fetch('/api/datasets/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert_rows',
          userId,
          datasetId,
          datasetName,
          projectId,
          service: 'postgres',
          schema,
          rows,
          metadata: {
            source: 'file_import',
            file_name: file.name,
            extension: ext,
          },
        }),
      });

      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error || `Import failed (${resp.status})`);
      }

      setProgress('');
      onImported();
    } catch (err: any) {
      setError(err.message || 'Import failed');
    } finally {
      setImporting(false);
    }
  }, [datasetId, datasetName, projectId, userId, onImported]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current = 0;
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  }, [processFile]);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current++;
    if (e.dataTransfer.types.includes('Files')) setDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current--;
    if (dragCounter.current === 0) setDragging(false);
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleFileInput = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processFile(file);
    if (inputRef.current) inputRef.current.value = '';
  }, [processFile]);

  return (
    <div
      className={`${s.zone} ${dragging ? s.zoneDragging : ''} ${importing ? s.zoneImporting : ''}`}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <div className={s.icon}>{renderDatasetIcon(28)}</div>

      {importing ? (
        <div className={s.text}>{progress}</div>
      ) : error ? (
        <>
          <div className={s.error}>{error}</div>
          <button className={s.link} onClick={() => { setError(''); inputRef.current?.click(); }}>Try again</button>
        </>
      ) : (
        <>
          <div className={s.text}>
            Datatset is empty, drop a file here or{' '}
            <button className={s.link} onClick={() => inputRef.current?.click()}>browse</button>
          </div>
          <div className={s.hint}>CSV, TSV, Excel (.xlsx, .xls)</div>
        </>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={ALL_ACCEPT}
        onChange={handleFileInput}
        className={s.input}
      />
    </div>
  );
}
