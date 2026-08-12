// components/workspace-carbon/queryhistory/QueryHistoryView.tsx
// Vista nueva de "Query History" construida desde cero sobre Carbon Design
// System — franja de insights (tiles + sparkline computados a partir de las
// filas) + filtros + tabla ordenable con fila expandible, siguiendo el mismo
// patron que components/workspace-carbon/files/FilesTab.tsx: seam de datos
// via `entries?: T[]` con SAMPLE_ENTRIES como fallback, sin modo "live"
// todavia — no existe /api/query-history ni tabla query_history. Enchufar un
// backend real mas adelante es sustituir SAMPLE_ENTRIES por un fetch, sin
// tocar esta UI.
'use client';

import { Fragment, useMemo, useState } from 'react';
import {
  Button,
  IconButton,
  OverflowMenu,
  OverflowMenuItem,
  Search,
  Dropdown,
  Tag,
  Pagination,
  DataTable,
  Table,
  TableContainer,
  TableHead,
  TableRow,
  TableHeader,
  TableBody,
  TableCell,
  TableExpandHeader,
  TableExpandRow,
  TableExpandedRow,
} from '@carbon/react';
import {
  Renew,
  CheckmarkFilled,
  ErrorFilled,
  CircleDash,
  Copy,
  Checkmark,
  Launch,
  ArrowUp,
  ArrowDown,
} from '@carbon/icons-react';
import styles from './queryhistory.module.css';

// ============================================================================
// TYPES — forma ya alineada con lo que persistiria un backend real
// (duracion, estado, motor, usuario, filas) para que enchufarlo despues sea
// un cambio de fuente de datos, no de tabla.
// ============================================================================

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

interface QueryHistoryViewProps {
  /** Datos estaticos — cuando se pasa, el componente los usa tal cual (usado
   *  por la preview de QA). Sin esto, cae a SAMPLE_ENTRIES. No hay modo
   *  "live": construir eso es trabajo futuro explicitamente diferido. */
  entries?: QueryHistoryEntry[];
}

// ============================================================================
// SAMPLE DATA — timestamps ISO fijos (no Date.now()), a proposito cercanos a
// "hoy" para que la franja de insights no arranque vacia como el mock de
// referencia (queryhistory.png mostraba "0" / "No Data available").
// ============================================================================

const U = (email: string) => ({ email });
const ME = U('facebookdeveloper98@gmail.com');

export const SAMPLE_ENTRIES: QueryHistoryEntry[] = [
  { id: 'q1', query: 'SELECT COUNT(*) FROM `analytics`.`orders` WHERE `status` = \'paid\'', status: 'running', durationMs: 0, rows: null, engine: 'duckdb', statementType: 'select', user: ME, startedAt: '2026-08-12T13:58:40Z' },
  { id: 'q2', query: 'SELECT `customer_id`, SUM(`amount`) AS `total_spent`\nFROM `analytics`.`orders`\nGROUP BY `customer_id`\nORDER BY `total_spent` DESC\nLIMIT 100', status: 'success', durationMs: 842, rows: 100, engine: 'duckdb', statementType: 'select', user: ME, startedAt: '2026-08-12T13:42:11Z' },
  { id: 'q3', query: 'UPDATE `staging`.`customers` SET `tier` = \'gold\' WHERE `lifetime_value` > 5000', status: 'success', durationMs: 1240, rows: 318, engine: 'spark', statementType: 'update', user: ME, startedAt: '2026-08-12T12:05:03Z' },
  { id: 'q4', query: 'SELECT * FROM `raw`.`events` WHERE `event_type` = \'checkout_error\'', status: 'error', errorMessage: "Column 'event_type' not found in table `raw`.`events`", durationMs: 118, rows: null, engine: 'trino', statementType: 'select', user: ME, startedAt: '2026-08-12T09:21:57Z' },
  { id: 'q5', query: 'CREATE VIEW `analytics`.`active_customers` AS\nSELECT * FROM `analytics`.`customers` WHERE `last_seen_at` > CURRENT_DATE - 30', status: 'success', durationMs: 396, rows: null, engine: 'duckdb', statementType: 'ddl', user: ME, startedAt: '2026-08-12T08:47:02Z' },
  { id: 'q6', query: 'SELECT `sku`, `warehouse`, `qty_on_hand` FROM `raw`.`inventory_snapshot` ORDER BY `qty_on_hand` ASC', status: 'success', durationMs: 5340, rows: 4820, engine: 'spark', statementType: 'select', user: ME, startedAt: '2026-08-11T21:41:17Z' },
  { id: 'q7', query: 'DELETE FROM `staging`.`duplicate_leads` WHERE `dedup_rank` > 1', status: 'success', durationMs: 4670, rows: 212, engine: 'spark', statementType: 'delete', user: ME, startedAt: '2026-08-11T15:59:25Z' },
  { id: 'q8', query: 'SELECT `region`, AVG(`nps_score`) AS `avg_nps` FROM `analytics`.`survey_responses` GROUP BY `region`', status: 'error', errorMessage: 'Query cancelled — execution exceeded 45s bridge timeout', durationMs: 45000, rows: null, engine: 'trino', statementType: 'select', user: ME, startedAt: '2026-08-11T12:33:07Z' },
  { id: 'q9', query: "INSERT INTO `analytics`.`daily_rollup`\nSELECT DATE_TRUNC('day', `created_at`), COUNT(*) FROM `raw`.`orders` GROUP BY 1", status: 'success', durationMs: 2180, rows: 30, engine: 'duckdb', statementType: 'insert', user: ME, startedAt: '2026-08-10T19:14:02Z' },
  { id: 'q10', query: 'SELECT * FROM `analytics`.`sales_source` LIMIT 500', status: 'success', durationMs: 836, rows: 500, engine: 'duckdb', statementType: 'select', user: ME, startedAt: '2026-08-09T19:09:23Z' },
  { id: 'q11', query: 'SELECT * FROM `analytics`.`installations_source` LIMIT 500', status: 'success', durationMs: 1040, rows: 500, engine: 'duckdb', statementType: 'select', user: ME, startedAt: '2026-08-09T19:09:21Z' },
  { id: 'q12', query: "ALTER TABLE `staging`.`products` RENAME COLUMN `qty` TO `quantity`", status: 'success', durationMs: 210, rows: null, engine: 'duckdb', statementType: 'ddl', user: ME, startedAt: '2026-08-09T19:07:19Z' },
  { id: 'q13', query: 'SELECT `migration_id`, `species`, `distance_km` FROM `analytics`.`bird_migration_source` ORDER BY `distance_km` DESC', status: 'success', durationMs: 8950, rows: 6104, engine: 'spark', statementType: 'select', user: ME, startedAt: '2026-08-08T19:06:04Z' },
  { id: 'q14', query: 'SELECT * FROM `raw`.`flujos_migratorios_estorninos` WHERE `year` = 2026', status: 'error', errorMessage: "Table `raw`.`flujos_migratorios_estorninos` not found in catalog", durationMs: 64, rows: null, engine: 'trino', statementType: 'select', user: ME, startedAt: '2026-08-08T17:42:42Z' },
  { id: 'q15', query: 'SELECT `plan`, COUNT(DISTINCT `account_id`) AS `accounts` FROM `analytics`.`subscriptions` WHERE `status` = \'active\' GROUP BY `plan`', status: 'success', durationMs: 431, rows: 6, engine: 'duckdb', statementType: 'select', user: ME, startedAt: '2026-08-07T15:59:25Z' },
  { id: 'q16', query: 'MERGE INTO `analytics`.`customers` AS `t`\nUSING `staging`.`customers_incoming` AS `s`\nON `t`.`id` = `s`.`id`\nWHEN MATCHED THEN UPDATE SET `t`.`email` = `s`.`email`', status: 'success', durationMs: 3120, rows: 89, engine: 'spark', statementType: 'update', user: ME, startedAt: '2026-08-06T11:02:15Z' },
  { id: 'q17', query: 'SELECT * FROM `analytics`.`orders` WHERE `id` = 48213', status: 'success', durationMs: 52, rows: 1, engine: 'duckdb', statementType: 'select', user: ME, startedAt: '2026-08-06T09:44:08Z' },
  { id: 'q18', query: 'DROP VIEW `analytics`.`legacy_churn_v1`', status: 'success', durationMs: 88, rows: null, engine: 'duckdb', statementType: 'ddl', user: ME, startedAt: '2026-08-05T14:12:51Z' },
];

// ============================================================================
// HELPERS
// ============================================================================

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatAbsolute(iso: string): string {
  const d = new Date(iso);
  const hour24 = d.getUTCHours();
  const hour12 = String(hour24 % 12 || 12).padStart(2, '0');
  const minute = String(d.getUTCMinutes()).padStart(2, '0');
  const ampm = hour24 >= 12 ? 'PM' : 'AM';
  return `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, '0')}, ${d.getUTCFullYear()}, ${hour12}:${minute} ${ampm} UTC`;
}

function formatRelative(iso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 1000));
  if (diffSec < 45) return 'just now';
  if (diffSec < 3600) return `${Math.round(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.round(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 7) return `${Math.round(diffSec / 86400)}d ago`;
  const d = new Date(iso);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

function formatDuration(ms: number): string {
  if (ms <= 0) return '–';
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return `${s.toFixed(s >= 10 ? 1 : 2)} s`;
}

function formatCompactNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

const numberFormatter = new Intl.NumberFormat('en-US');

function initialsOf(email: string): string {
  const local = email.split('@')[0] || email;
  const parts = local.split(/[._-]/).filter(Boolean);
  const chars = parts.length >= 2 ? [parts[0][0], parts[1][0]] : [local[0], local[1] ?? ''];
  return chars.join('').toUpperCase();
}

function truncateEmail(email: string): string {
  return email.length > 26 ? `${email.slice(0, 24)}…` : email;
}

const STATUS_META: Record<QueryHistoryStatus, { label: string; Icon: typeof CheckmarkFilled; colorVar: string }> = {
  success: { label: 'Succeeded', Icon: CheckmarkFilled, colorVar: 'var(--cds-support-success)' },
  error: { label: 'Failed', Icon: ErrorFilled, colorVar: 'var(--cds-support-error)' },
  running: { label: 'Running', Icon: CircleDash, colorVar: 'var(--cds-support-info)' },
};

const ENGINE_TAG_TYPE: Record<QueryEngine, 'blue' | 'purple' | 'teal'> = {
  duckdb: 'blue',
  spark: 'purple',
  trino: 'teal',
};

// ============================================================================
// FILTER / PERIOD OPTIONS
// ============================================================================

type FilterItem = { id: string; label: string };

const STATUS_FILTER_ITEMS: FilterItem[] = [
  { id: 'all', label: 'All statuses' },
  { id: 'success', label: 'Succeeded' },
  { id: 'error', label: 'Failed' },
  { id: 'running', label: 'Running' },
];

const STATEMENT_FILTER_ITEMS: FilterItem[] = [
  { id: 'all', label: 'All statements' },
  { id: 'select', label: 'Select' },
  { id: 'insert', label: 'Insert' },
  { id: 'update', label: 'Update' },
  { id: 'delete', label: 'Delete' },
  { id: 'ddl', label: 'DDL' },
  { id: 'other', label: 'Other' },
];

const ENGINE_FILTER_ITEMS: FilterItem[] = [
  { id: 'all', label: 'All engines' },
  { id: 'duckdb', label: 'DuckDB' },
  { id: 'spark', label: 'Spark' },
  { id: 'trino', label: 'Trino' },
];

type PeriodKey = '1h' | '24h' | '7d' | '30d';
const PERIODS: Record<PeriodKey, { label: string; ms: number }> = {
  '1h': { label: 'Last hour', ms: 3_600_000 },
  '24h': { label: 'Last 24 hours', ms: 86_400_000 },
  '7d': { label: 'Last 7 days', ms: 7 * 86_400_000 },
  '30d': { label: 'Last 30 days', ms: 30 * 86_400_000 },
};
const PERIOD_ITEMS: FilterItem[] = (Object.keys(PERIODS) as PeriodKey[]).map((id) => ({ id, label: PERIODS[id].label }));

const PAGE_SIZE_ITEMS = [10, 25, 50];

// ============================================================================
// SPARKLINE — trazo unico, de-enfasis + punto de cierre en el acento del
// tile (ver skill dataviz: stat tile trend = 12pt sparkline, de-emphasis hue,
// current period en el acento; 2px de linea, ring de superficie en el punto).
// ============================================================================

function Sparkline({ points, accent }: { points: number[]; accent: string }) {
  const width = 100;
  const height = 28;
  const max = Math.max(1, ...points);
  const min = Math.min(0, ...points);
  const range = Math.max(1, max - min);
  const stepX = width / Math.max(1, points.length - 1);
  const coords = points.map((v, i) => {
    const x = i * stepX;
    const y = height - ((v - min) / range) * (height - 6) - 3;
    return [x, y] as const;
  });
  const path = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const [lastX, lastY] = coords[coords.length - 1] ?? [0, height / 2];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={styles.sparkline} preserveAspectRatio="none" aria-hidden="true">
      <path d={path} fill="none" stroke="var(--cds-border-strong-01)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lastX} cy={lastY} r={4} fill={accent} stroke="var(--cds-layer-01)" strokeWidth={2} />
    </svg>
  );
}

function StatTile({
  label, value, delta, deltaGoodDirection, points, accent,
}: {
  label: string;
  value: string;
  delta: number | null;
  /** 'up' significa que subir es bueno (ej. volumen); 'down' que bajar lo es (ej. errores). */
  deltaGoodDirection: 'up' | 'down';
  points: number[];
  accent: string;
}) {
  const isUp = (delta ?? 0) >= 0;
  const isGood = delta == null ? null : (deltaGoodDirection === 'up' ? isUp : !isUp);
  return (
    <div className={styles.statTile}>
      <div className={styles.statTileHead}>
        <span className={styles.statLabel}>{label}</span>
        {delta != null && (
          <span className={`${styles.statDelta} ${isGood ? styles.statDeltaGood : styles.statDeltaBad}`}>
            {isUp ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
            {Math.abs(delta).toFixed(0)}%
          </span>
        )}
      </div>
      <div className={styles.statValue}>{value}</div>
      <Sparkline points={points} accent={accent} />
    </div>
  );
}

// ============================================================================
// TABLE HEADERS
// ============================================================================

const HEADERS = [
  { key: 'status', header: '' },
  { key: 'query', header: 'Query', isSortable: true },
  { key: 'startedAt', header: 'Started at', isSortable: true },
  { key: 'durationMs', header: 'Duration', isSortable: true },
  { key: 'rows', header: 'Rows', isSortable: true },
  { key: 'engine', header: 'Engine', isSortable: true },
  { key: 'user', header: 'User', isSortable: true },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function QueryHistoryView({ entries: entriesProp }: QueryHistoryViewProps) {
  const entries = entriesProp ?? SAMPLE_ENTRIES;
  const now = useMemo(() => Date.now(), []);

  // ── Insights period (arriba a la derecha de la franja de tiles) ──
  const [period, setPeriod] = useState<FilterItem>(PERIOD_ITEMS[1]); // '24h' por defecto

  // ── Filtros de la tabla ──
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState(STATUS_FILTER_ITEMS[0]);
  const [statementFilter, setStatementFilter] = useState(STATEMENT_FILTER_ITEMS[0]);
  const [engineFilter, setEngineFilter] = useState(ENGINE_FILTER_ITEMS[0]);

  // ── Refresh visual (mismo criterio que `justSaved`/`copied` en CarbonSqlEditor: feedback con timeout, sin backend real) ──
  const [isRefreshing, setIsRefreshing] = useState(false);
  const handleRefresh = () => {
    setIsRefreshing(true);
    window.setTimeout(() => setIsRefreshing(false), 700);
  };

  // ── Paginacion ──
  const [pageSize, setPageSize] = useState(PAGE_SIZE_ITEMS[1]);
  const [page, setPage] = useState(1);

  // ── Insights: tiles + sparkline computados a partir de las filas y el periodo seleccionado ──
  const insights = useMemo(() => {
    const windowMs = PERIODS[period.id as PeriodKey].ms;
    const inWindow = (e: QueryHistoryEntry, from: number, to: number) => {
      const t = new Date(e.startedAt).getTime();
      return t <= to && t > from;
    };
    const current = entries.filter((e) => inWindow(e, now - windowMs, now));
    const previous = entries.filter((e) => inWindow(e, now - 2 * windowMs, now - windowMs));

    const pctDelta = (curr: number, prev: number): number | null => {
      if (prev === 0) return curr === 0 ? null : 100;
      return ((curr - prev) / prev) * 100;
    };

    const durations = current.filter((e) => e.status !== 'running').map((e) => e.durationMs);
    const avgDuration = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 0;
    const prevDurations = previous.filter((e) => e.status !== 'running').map((e) => e.durationMs);
    const prevAvgDuration = prevDurations.length ? prevDurations.reduce((a, b) => a + b, 0) / prevDurations.length : 0;

    const rowsScanned = current.reduce((sum, e) => sum + (e.rows ?? 0), 0);
    const prevRowsScanned = previous.reduce((sum, e) => sum + (e.rows ?? 0), 0);

    const errors = current.filter((e) => e.status === 'error').length;
    const prevErrors = previous.filter((e) => e.status === 'error').length;

    // 12 cubos iguales dentro de la ventana — sparkline por tile.
    const BUCKETS = 12;
    const bucketOf = (e: QueryHistoryEntry) => {
      const t = new Date(e.startedAt).getTime();
      const offset = now - t; // 0 = ahora mismo
      const idx = BUCKETS - 1 - Math.min(BUCKETS - 1, Math.floor((offset / windowMs) * BUCKETS));
      return Math.max(0, idx);
    };
    const volumeBuckets = Array(BUCKETS).fill(0);
    const durationBuckets: number[][] = Array.from({ length: BUCKETS }, () => []);
    const rowsBuckets = Array(BUCKETS).fill(0);
    const errorBuckets = Array(BUCKETS).fill(0);
    for (const e of current) {
      const b = bucketOf(e);
      volumeBuckets[b] += 1;
      if (e.status !== 'running') durationBuckets[b].push(e.durationMs);
      rowsBuckets[b] += e.rows ?? 0;
      if (e.status === 'error') errorBuckets[b] += 1;
    }
    const avgDurationBuckets = durationBuckets.map((arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0));

    return {
      volume: current.length,
      volumeDelta: pctDelta(current.length, previous.length),
      volumePoints: volumeBuckets,
      avgDuration,
      avgDurationDelta: pctDelta(avgDuration, prevAvgDuration),
      avgDurationPoints: avgDurationBuckets,
      rowsScanned,
      rowsScannedDelta: pctDelta(rowsScanned, prevRowsScanned),
      rowsScannedPoints: rowsBuckets,
      errors,
      errorsDelta: pctDelta(errors, prevErrors),
      errorPoints: errorBuckets,
    };
  }, [entries, period, now]);

  // ── Filtrado de la tabla ──
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      const matchSearch = !q || e.query.toLowerCase().includes(q);
      const matchStatus = statusFilter.id === 'all' || e.status === statusFilter.id;
      const matchStatement = statementFilter.id === 'all' || e.statementType === statementFilter.id;
      const matchEngine = engineFilter.id === 'all' || e.engine === engineFilter.id;
      return matchSearch && matchStatus && matchStatement && matchEngine;
    });
  }, [entries, search, statusFilter, statementFilter, engineFilter]);

  const hasActiveFilters = !!search || statusFilter.id !== 'all' || statementFilter.id !== 'all' || engineFilter.id !== 'all';
  const resetFilters = () => {
    setSearch('');
    setStatusFilter(STATUS_FILTER_ITEMS[0]);
    setStatementFilter(STATEMENT_FILTER_ITEMS[0]);
    setEngineFilter(ENGINE_FILTER_ITEMS[0]);
    setPage(1);
  };

  const maxDurationVisible = Math.max(1, ...filtered.map((e) => e.durationMs));

  const rows = useMemo(
    () => filtered.map((e) => ({
      id: e.id, status: e.status, query: e.query, startedAt: e.startedAt,
      durationMs: e.durationMs, rows: e.rows ?? -1, engine: e.engine, user: e.user.email,
    })),
    [filtered],
  );

  const sortRowCompare = (cellA: any, cellB: any, { sortDirection }: { sortDirection: string }) => {
    if (cellA == null && cellB == null) return 0;
    if (cellA == null) return 1;
    if (cellB == null) return -1;
    if (typeof cellA === 'number' && typeof cellB === 'number') {
      return sortDirection === 'DESC' ? cellB - cellA : cellA - cellB;
    }
    const cmp = String(cellA).localeCompare(String(cellB));
    return sortDirection === 'DESC' ? -cmp : cmp;
  };

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyQuery = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((v) => (v === id ? null : v)), 1500);
    } catch { /* portapapeles bloqueado */ }
  };

  const byId = useMemo(() => new Map(filtered.map((e) => [e.id, e])), [filtered]);

  const pageStart = (page - 1) * pageSize;
  const pagedRowIds = useMemo(() => new Set(rows.slice(pageStart, pageStart + pageSize).map((r) => r.id)), [rows, pageStart, pageSize]);

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>Query History</h1>
          <p className={styles.subtitle}>SQL Editor · Warehouse</p>
        </div>
        <div className={styles.headerActions}>
          <IconButton kind="ghost" size="md" label="Refresh" onClick={handleRefresh}>
            <Renew size={16} className={isRefreshing ? styles.spin : undefined} />
          </IconButton>
          <OverflowMenu size="md" aria-label="More actions" flipped>
            <OverflowMenuItem itemText="Export as CSV" />
            <OverflowMenuItem itemText="Copy as JSON" />
          </OverflowMenu>
        </div>
      </div>

      <div className={styles.insightsBar}>
        <div className={styles.insightsBarHead}>
          <span className={styles.insightsBarTitle}>Query insights</span>
          <Dropdown
            id="query-history-period"
            type="inline"
            size="sm"
            titleText=""
            label={period.label}
            items={PERIOD_ITEMS}
            itemToString={(i: FilterItem | null) => i?.label ?? ''}
            selectedItem={period}
            onChange={(d: { selectedItem: FilterItem | null }) => d.selectedItem && setPeriod(d.selectedItem)}
          />
        </div>
        <div className={styles.tiles}>
          <StatTile
            label="Query volume"
            value={numberFormatter.format(insights.volume)}
            delta={insights.volumeDelta}
            deltaGoodDirection="up"
            points={insights.volumePoints}
            accent="var(--cds-support-info)"
          />
          <StatTile
            label="Avg duration"
            value={formatDuration(Math.round(insights.avgDuration))}
            delta={insights.avgDurationDelta}
            deltaGoodDirection="down"
            points={insights.avgDurationPoints}
            accent="var(--cds-support-info)"
          />
          <StatTile
            label="Rows scanned"
            value={formatCompactNumber(insights.rowsScanned)}
            delta={insights.rowsScannedDelta}
            deltaGoodDirection="up"
            points={insights.rowsScannedPoints}
            accent="var(--cds-support-info)"
          />
          <StatTile
            label="Errors"
            value={numberFormatter.format(insights.errors)}
            delta={insights.errorsDelta}
            deltaGoodDirection="down"
            points={insights.errorPoints}
            accent="var(--cds-support-error)"
          />
        </div>
      </div>

      <div className={styles.filterRow}>
        <Search
          size="md"
          labelText="Search queries"
          placeholder="Filter queries"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          className={styles.filterSearch}
        />
        <Dropdown
          id="status-filter"
          type="inline"
          titleText=""
          label="Status"
          items={STATUS_FILTER_ITEMS}
          itemToString={(i: FilterItem | null) => i?.label ?? ''}
          selectedItem={statusFilter}
          onChange={(d: { selectedItem: FilterItem | null }) => { setStatusFilter(d.selectedItem ?? STATUS_FILTER_ITEMS[0]); setPage(1); }}
        />
        <Dropdown
          id="statement-filter"
          type="inline"
          titleText=""
          label="Statement"
          items={STATEMENT_FILTER_ITEMS}
          itemToString={(i: FilterItem | null) => i?.label ?? ''}
          selectedItem={statementFilter}
          onChange={(d: { selectedItem: FilterItem | null }) => { setStatementFilter(d.selectedItem ?? STATEMENT_FILTER_ITEMS[0]); setPage(1); }}
        />
        <Dropdown
          id="engine-filter"
          type="inline"
          titleText=""
          label="Engine"
          items={ENGINE_FILTER_ITEMS}
          itemToString={(i: FilterItem | null) => i?.label ?? ''}
          selectedItem={engineFilter}
          onChange={(d: { selectedItem: FilterItem | null }) => { setEngineFilter(d.selectedItem ?? ENGINE_FILTER_ITEMS[0]); setPage(1); }}
        />
        <div className={styles.filterRowSpacer} />
        <span className={styles.resultCount}>{filtered.length} {filtered.length === 1 ? 'query' : 'queries'}</span>
        {hasActiveFilters && (
          <Button kind="ghost" size="sm" onClick={resetFilters}>Reset filters</Button>
        )}
      </div>

      <div className={styles.tableWrap}>
        {filtered.length === 0 ? (
          <div className={styles.emptyState}>
            <Tag type="gray" size="md">{entries.length === 0 ? 'No queries yet' : 'No results'}</Tag>
            <p className={styles.emptyStateDesc}>
              {entries.length === 0
                ? 'Queries you run in the SQL Editor will show up here.'
                : 'No queries match these filters.'}
            </p>
            {hasActiveFilters && <Button kind="ghost" size="sm" onClick={resetFilters}>Reset filters</Button>}
          </div>
        ) : (
          <DataTable rows={rows} headers={HEADERS} isSortable sortRow={sortRowCompare} size="sm" useZebraStyles>
            {({ rows: tRows, headers: tHeaders, getHeaderProps, getRowProps, getTableProps, getExpandHeaderProps }) => (
              <TableContainer>
                <Table {...getTableProps()} className={styles.table}>
                  <TableHead>
                    <TableRow>
                      <TableExpandHeader {...getExpandHeaderProps()} />
                      {tHeaders.map((header) => (
                        header.key === 'status' ? null : (
                          <TableHeader {...getHeaderProps({ header })} key={header.key}>{header.header}</TableHeader>
                        )
                      ))}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {tRows.filter((row) => pagedRowIds.has(row.id)).map((row) => {
                      const e = byId.get(row.id);
                      if (!e) return null;
                      const meta = STATUS_META[e.status];
                      const StatusIcon = meta.Icon;
                      return (
                        <Fragment key={row.id}>
                          <TableExpandRow {...getRowProps({ row })}>
                            {row.cells.map((cell) => {
                              if (cell.info.header === 'status') return null;
                              if (cell.info.header === 'query') {
                                return (
                                  <TableCell key={cell.id}>
                                    <span className={styles.queryCell}>
                                      <span className={styles.statusDot} title={meta.label}>
                                        <StatusIcon size={16} style={{ fill: meta.colorVar }} className={e.status === 'running' ? styles.spin : undefined} />
                                      </span>
                                      <span className={styles.queryText} title={e.query}>{e.query.replace(/\s+/g, ' ')}</span>
                                    </span>
                                  </TableCell>
                                );
                              }
                              if (cell.info.header === 'startedAt') {
                                return <TableCell key={cell.id} title={formatAbsolute(e.startedAt)}>{formatRelative(e.startedAt, now)}</TableCell>;
                              }
                              if (cell.info.header === 'durationMs') {
                                const pct = e.status === 'running' ? 0 : Math.max(4, (e.durationMs / maxDurationVisible) * 100);
                                return (
                                  <TableCell key={cell.id}>
                                    <span className={styles.durationCell}>
                                      <span className={styles.durationBarTrack}>
                                        <span className={styles.durationBarFill} style={{ width: `${pct}%` }} />
                                      </span>
                                      <span className={styles.durationLabel}>{e.status === 'running' ? '…' : formatDuration(e.durationMs)}</span>
                                    </span>
                                  </TableCell>
                                );
                              }
                              if (cell.info.header === 'rows') {
                                return <TableCell key={cell.id} className={styles.numCell}>{e.rows == null ? '–' : numberFormatter.format(e.rows)}</TableCell>;
                              }
                              if (cell.info.header === 'engine') {
                                return <TableCell key={cell.id}><Tag type={ENGINE_TAG_TYPE[e.engine]} size="sm">{e.engine}</Tag></TableCell>;
                              }
                              if (cell.info.header === 'user') {
                                return (
                                  <TableCell key={cell.id}>
                                    <span className={styles.userCell} title={e.user.email}>
                                      <span className={styles.userAvatar}>{initialsOf(e.user.email)}</span>
                                      {truncateEmail(e.user.email)}
                                    </span>
                                  </TableCell>
                                );
                              }
                              return <TableCell key={cell.id}>{String(cell.value ?? '')}</TableCell>;
                            })}
                          </TableExpandRow>
                          <TableExpandedRow colSpan={tHeaders.length} className={styles.expandedRow}>
                            {e.status === 'error' && e.errorMessage && (
                              <div className={styles.expandedError}>{e.errorMessage}</div>
                            )}
                            <pre className={styles.expandedSql}>{e.query}</pre>
                            <div className={styles.expandedActions}>
                              <Button
                                kind="ghost"
                                size="sm"
                                renderIcon={copiedId === e.id ? Checkmark : Copy}
                                onClick={() => copyQuery(e.id, e.query)}
                              >
                                {copiedId === e.id ? 'Copied' : 'Copy SQL'}
                              </Button>
                              <Button kind="ghost" size="sm" renderIcon={Launch}>Open in editor</Button>
                            </div>
                          </TableExpandedRow>
                        </Fragment>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </DataTable>
        )}

        {filtered.length > 0 && (
          <Pagination
            page={page}
            pageSize={pageSize}
            pageSizes={PAGE_SIZE_ITEMS}
            totalItems={filtered.length}
            onChange={({ page: p, pageSize: ps }: { page: number; pageSize: number }) => { setPage(p); setPageSize(ps); }}
            size="md"
          />
        )}
      </div>
    </div>
  );
}
