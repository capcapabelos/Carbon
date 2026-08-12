// components/workspace-carbon/queryhistory/shared.ts
// Tipos y helpers compartidos entre QueryHistoryView (la tabla) y
// QueryDetailPanel (el panel lateral) — separados en su propio modulo para
// que ninguno de los dos tenga que importar del otro (import circular).

import { CheckmarkFilled, ErrorFilled, CircleDash } from '@carbon/icons-react';

export type QueryHistoryStatus = 'success' | 'error' | 'running';
export type QueryEngine = 'duckdb' | 'spark' | 'trino';
export type StatementType = 'select' | 'insert' | 'update' | 'delete' | 'ddl' | 'other';

export interface QueryHistoryEntry {
  id: string;
  query: string;
  status: QueryHistoryStatus;
  errorMessage?: string | null;
  /** ISO fija — igual que las fechas fijas de SAMPLE_ENTRIES en FilesTab. */
  startedAt: string;
  durationMs: number;
  rows: number | null;
  engine: QueryEngine;
  statementType: StatementType;
  user: { email: string };
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatAbsolute(iso: string): string {
  const d = new Date(iso);
  const hour24 = d.getUTCHours();
  const hour12 = String(hour24 % 12 || 12).padStart(2, '0');
  const minute = String(d.getUTCMinutes()).padStart(2, '0');
  const ampm = hour24 >= 12 ? 'PM' : 'AM';
  return `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, '0')}, ${d.getUTCFullYear()}, ${hour12}:${minute} ${ampm} UTC`;
}

export function formatRelative(iso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 1000));
  if (diffSec < 45) return 'just now';
  if (diffSec < 3600) return `${Math.round(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.round(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 7) return `${Math.round(diffSec / 86400)}d ago`;
  const d = new Date(iso);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

export function formatDuration(ms: number): string {
  if (ms <= 0) return '–';
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return `${s.toFixed(s >= 10 ? 1 : 2)} s`;
}

/** "1 s 237 ms" — mismo desglose que el panel de detalle de la referencia Databricks. */
export function formatDurationLong(ms: number): string {
  if (ms <= 0) return '–';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const seconds = Math.floor(ms / 1000);
  const rem = Math.round(ms % 1000);
  return rem > 0 ? `${seconds} s ${rem} ms` : `${seconds} s`;
}

export function formatCompactNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 bytes';
  if (bytes < 1024) return `${bytes} bytes`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i += 1; }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[i]}`;
}

export const numberFormatter = new Intl.NumberFormat('en-US');

export function initialsOf(email: string): string {
  const local = email.split('@')[0] || email;
  const parts = local.split(/[._-]/).filter(Boolean);
  const chars = parts.length >= 2 ? [parts[0][0], parts[1][0]] : [local[0], local[1] ?? ''];
  return chars.join('').toUpperCase();
}

export function truncateEmail(email: string): string {
  return email.length > 26 ? `${email.slice(0, 24)}…` : email;
}

export const STATUS_META: Record<QueryHistoryStatus, { label: string; Icon: typeof CheckmarkFilled; colorVar: string }> = {
  success: { label: 'Succeeded', Icon: CheckmarkFilled, colorVar: 'var(--cds-support-success)' },
  error: { label: 'Failed', Icon: ErrorFilled, colorVar: 'var(--cds-support-error)' },
  running: { label: 'Running', Icon: CircleDash, colorVar: 'var(--cds-support-info)' },
};

export const ENGINE_LABEL: Record<QueryEngine, string> = {
  duckdb: 'DuckDB',
  spark: 'Spark',
  trino: 'Trino',
};

export const ENGINE_TAG_TYPE: Record<QueryEngine, 'blue' | 'purple' | 'teal'> = {
  duckdb: 'blue',
  spark: 'purple',
  trino: 'teal',
};

// ============================================================================
// PRNG determinista por id — el detalle de una query (bytes/filas/tareas) no
// viene de ningun backend todavia (ver comentario de cabecera de
// QueryHistoryView), asi que se DERIVA de la propia fila de forma estable:
// mismo id -> mismos numeros en cada apertura del panel, sin persistir nada
// ni inflar SAMPLE_ENTRIES con ~15 campos inventados por fila.
// ============================================================================

function xmur3(str: string) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rngFor(id: string): () => number {
  return mulberry32(xmur3(id)());
}

/** UUID-ish con forma 8-4-4-4-12, estable por id — solo para mostrar en el panel. */
export function fakeQueryId(id: string): string {
  const rand = rngFor(`${id}:uuid`);
  const hex = (len: number) => Array.from({ length: len }, () => Math.floor(rand() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`;
}
