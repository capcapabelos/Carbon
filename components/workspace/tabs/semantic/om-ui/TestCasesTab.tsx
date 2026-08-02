'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// La pestaña «Casos de Prueba», entera.
//
// Origen: components/DataQuality/TestCases/TestCases.component.tsx
//       + components/Database/Profiler/DataQualityTab/DataQualityTab.tsx
//         (la tabla que aquélla monta dentro)
//
// Estructura literal de la suya:
//   banda de 3 tarjetas (PieChartSummaryPanel)
//   cabecera «Información de Casos de Prueba» + buscador
//   barra de filtros
//   tabla: Estado · Motivo de fallo/aborto · Última ejecución · Nombre ·
//          Tabla · Columna · Incidente
//   paginación por offset
//
// ── Dos desviaciones, las dos deliberadas ────────────────────────────
// 1. La tabla es HTML plano, no `antd Table`. La hoja de antd viene recortada
//    a reglas `.ant-*` (scope-antd-css.mjs) y su tabla asume el tema claro:
//    saldría una tabla blanca dentro de un lienzo oscuro. Las tarjetas y los
//    gráficos sí son de antd/recharts porque ahí el tema no choca.
// 2. De los diez filtros de su barra, aquí funcionan los CUATRO que la API
//    acepta por valor de enumerado (Estado, Tipo, Plataforma, Dimensión). Los
//    otros seis —Tabla, Nivel, Etiquetas, Servicio, Producto de Datos, Última
//    ejecución— necesitan poblar su desplegable con una búsqueda aparte contra
//    Elasticsearch; se pintan deshabilitados, como en el Resumen. Un filtro que
//    no filtra es peor que uno que admite que aún no está.
// ═══════════════════════════════════════════════════════════════════
import { Card } from 'antd';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import PieChartSummaryPanel, { type DqReport } from './PieChartSummaryPanel';
import {
  TEST_CASE_STATUS_COLORS, TEST_CASE_STATUS_LABELS, formatDateTime,
} from './constants';

interface Row {
  id?: string;
  name: string;
  fqn: string | null;
  status: string | null;
  result: string | null;
  lastRun: number | null;
  table: string | null;
  column: string | null;
  testSuite: string | null;
  incidentId: string | null;
}

interface Payload { disabled: string | null; rows: Row[]; total: number; error: string | null }

/** `TEST_CASE_STATUS_OPTION` de profiler.constant.ts: «Todo» + los 4 estados. */
const STATUS_OPTIONS = [
  { label: 'Todo', value: '' },
  ...Object.entries(TEST_CASE_STATUS_LABELS).map(([value, label]) => ({ label, value })),
];
/** `TestCaseType` — enums/TestSuite.enum.ts */
const TYPE_OPTIONS = [
  { label: 'Todo', value: '' }, { label: 'Tabla', value: 'table' }, { label: 'Columna', value: 'column' },
];
/** `TestPlatform` — generated/tests/testDefinition.ts. Sin traducir: son
 *  nombres propios de herramienta (dbt, Deequ, Soda…), igual que en OM. */
const PLATFORM_OPTIONS = [
  { label: 'Todo', value: '' },
  ...['dbt', 'Deequ', 'GreatExpectations', 'OpenMetadata', 'Other', 'Soda'].map(v => ({ label: v, value: v })),
];
/** `TEST_CASE_DIMENSIONS_OPTION`, con las etiquetas de su locale es-ES.
 *  ⚠️ Su locale traduce «Completeness» e «Integrity» las DOS como «Integridad».
 *  Es una colisión suya; se conserva la etiqueta literal y se desambigua en el
 *  `title`, porque inventarnos una traducción rompería la correspondencia con
 *  su pantalla — que es justo lo que hace comparable este port. */
const DIMENSION_OPTIONS = [
  { label: 'Todo', value: '', key: '' },
  { label: 'Precisión', value: 'Accuracy', key: 'Accuracy' },
  { label: 'Integridad', value: 'Completeness', key: 'Completeness' },
  { label: 'Consistencia', value: 'Consistency', key: 'Consistency' },
  { label: 'Integridad', value: 'Integrity', key: 'Integrity' },
  { label: 'Sin dimensión', value: 'NoDimension', key: 'NoDimension' },
  { label: 'SQL', value: 'SQL', key: 'SQL' },
  { label: 'Unicidad', value: 'Uniqueness', key: 'Uniqueness' },
  { label: 'Validez', value: 'Validity', key: 'Validity' },
];

/** Los seis que necesitan una búsqueda propia contra ES para poblarse. */
const PENDING_FILTERS = ['Tabla', 'Nivel', 'Etiquetas', 'Servicio', 'Producto de Datos', 'Última ejecución'];

const PAGE_SIZE = 25;

export default function TestCasesTab({ report, reportLoading }: { report: DqReport | null; reportLoading: boolean }) {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  // El texto se teclea aquí y se APLICA al buscar: cada pulsación es una
  // consulta a Elasticsearch, y su buscador tampoco dispara en cada tecla.
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [filters, setFilters] = useState({ status: '', type: '', platform: '', dimension: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (applied) qs.set('q', applied);
      for (const [k, v] of Object.entries(filters)) if (v) qs.set(k, v);
      const res = await fetch(`/api/semantic/test-cases?${qs}`);
      setData(res.ok ? await res.json() : null);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [page, applied, filters]);
  useEffect(() => { void load(); }, [load]);

  const setFilter = (k: keyof typeof filters, v: string) => {
    setPage(1);
    setFilters(f => ({ ...f, [k]: v }));
  };

  const total = data?.total ?? 0;
  const lastPage = Math.max(Math.ceil(total / PAGE_SIZE), 1);
  const rows = data?.rows ?? [];

  const header = useMemo(() => (
    <div style={S.header}>
      <div>
        <h3 style={S.title}>Información de Casos de Prueba</h3>
        <p style={S.subtitle}>
          Accede a una vista centralizada de la salud de tu conjunto de datos basada en las
          validaciones de prueba configuradas.
        </p>
      </div>
      <form
        style={S.searchBox}
        onSubmit={e => { e.preventDefault(); setPage(1); setApplied(search.trim()); }}
      >
        <input
          style={S.search}
          placeholder="Buscar caso de prueba"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </form>
    </div>
  ), [search]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PieChartSummaryPanel report={report} loading={reportLoading} />

      <div style={S.filters}>
        <Select label="Estado" value={filters.status} options={STATUS_OPTIONS} onChange={v => setFilter('status', v)} />
        <Select label="Tipo" value={filters.type} options={TYPE_OPTIONS} onChange={v => setFilter('type', v)} />
        <Select label="Plataforma" value={filters.platform} options={PLATFORM_OPTIONS} onChange={v => setFilter('platform', v)} />
        <Select label="Dimensión" value={filters.dimension}
                options={DIMENSION_OPTIONS.map(o => ({ label: o.label, value: o.value, title: o.key }))}
                onChange={v => setFilter('dimension', v)} />
        {PENDING_FILTERS.map(f => (
          <button key={f} type="button" disabled style={S.pending}
                  title="Este filtro necesita poblar su desplegable con una búsqueda aparte en Elasticsearch — todavía no está portada">
            {f} <span style={{ opacity: 0.5 }}>▾</span>
          </button>
        ))}
      </div>

      <Card>
        {header}

        {data?.disabled && <p style={S.muted}>Catálogo no conectado — {data.disabled}</p>}
        {data?.error && <p style={{ ...S.muted, color: '#F24822' }}>No disponible — {data.error}</p>}

        <div style={{ overflowX: 'auto' }}>
          <table style={S.table}>
            <thead>
              <tr>
                <th style={S.th}>Estado</th>
                <th style={S.th}>Motivo de fallo/aborto</th>
                <th style={S.th}>Última ejecución</th>
                <th style={S.th}>Nombre</th>
                <th style={S.th}>Tabla</th>
                <th style={S.th}>Columna</th>
                <th style={S.th}>Incidente</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={7} style={S.empty}>Cargando…</td></tr>}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={7} style={S.empty}>No se encontraron datos</td></tr>
              )}
              {!loading && rows.map(r => (
                <tr key={r.fqn ?? r.id ?? r.name}>
                  <td style={S.td}><StatusBadge status={r.status} /></td>
                  {/* El motivo sólo se pinta cuando NO es éxito: en un caso
                      verde el `result` es el valor medido, no un motivo. */}
                  <td style={{ ...S.td, ...S.reason }} title={r.status !== 'Success' ? (r.result ?? '') : ''}>
                    {r.status && r.status !== 'Success' && r.result ? r.result : '--'}
                  </td>
                  <td style={S.td}>{formatDateTime(r.lastRun)}</td>
                  <td style={S.td}>{r.name}</td>
                  <td style={{ ...S.td, ...S.mono }}>{r.table ?? '--'}</td>
                  <td style={{ ...S.td, ...S.mono }}>{r.column ?? '--'}</td>
                  <td style={S.td}>
                    {r.incidentId
                      ? <span style={S.incident} title={`Incidente ${r.incidentId} — su gestión vive en «Gestor de Incidentes», todavía sin portar`}>Abierto</span>
                      : '--'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <Pager page={page} lastPage={lastPage} total={total} onChange={setPage} />
      </Card>
    </div>
  );
}

function StatusBadge({ status }: { status: string | null }) {
  if (!status) return <>--</>;
  const color = TEST_CASE_STATUS_COLORS[status] ?? '#8b949e';
  return (
    <span style={{ ...S.badge, color, background: `${color}22`, border: `1px solid ${color}55` }}>
      {TEST_CASE_STATUS_LABELS[status] ?? status}
    </span>
  );
}

export function Select({ label, value, options, onChange }: {
  label: string; value: string;
  options: Array<{ label: string; value: string; title?: string }>;
  onChange: (v: string) => void;
}) {
  return (
    <label style={S.selectWrap}>
      <span style={S.selectLabel}>{label}</span>
      <select style={S.select} value={value} onChange={e => onChange(e.target.value)}>
        {options.map(o => <option key={o.value} value={o.value} title={o.title}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function Pager({ page, lastPage, total, onChange }: {
  page: number; lastPage: number; total: number; onChange: (p: number) => void;
}) {
  return (
    <div style={S.pager}>
      <span style={S.muted}>{total} en total</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button type="button" style={S.pageBtn} disabled={page <= 1} onClick={() => onChange(page - 1)}>‹</button>
        <span style={{ fontSize: 12 }}>{page} / {lastPage}</span>
        <button type="button" style={S.pageBtn} disabled={page >= lastPage} onClick={() => onChange(page + 1)}>›</button>
      </span>
    </div>
  );
}

const BORDER = 'var(--ws-border, rgba(255,255,255,0.12))';

export const S: Record<string, React.CSSProperties> = {
  header: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, marginBottom: 14 },
  title: { margin: 0, fontSize: 15, fontWeight: 600 },
  subtitle: { margin: '4px 0 0', fontSize: 12.5, color: 'var(--ws-text-tertiary, #8b949e)', maxWidth: 560 },

  searchBox: { flexShrink: 0 },
  search: {
    fontSize: 12, padding: '5px 10px', borderRadius: 5, minWidth: 220,
    border: `1px solid ${BORDER}`, background: 'transparent', color: 'var(--ws-text, #f5f5f7)',
  },

  filters: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  selectWrap: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 },
  selectLabel: { color: 'var(--ws-text-tertiary, #8b949e)' },
  select: {
    fontSize: 12, padding: '4px 8px', borderRadius: 5,
    border: `1px solid ${BORDER}`, background: 'var(--ws-chrome, #252d38)', color: 'var(--ws-text, #f5f5f7)',
  },
  pending: {
    fontSize: 12, padding: '4px 10px', borderRadius: 5, cursor: 'not-allowed',
    border: `1px solid ${BORDER}`, background: 'transparent',
    color: 'var(--ws-text-secondary, #c9d1d9)', opacity: 0.65,
  },

  table: { width: '100%', borderCollapse: 'collapse' },
  th: {
    textAlign: 'left', padding: '7px 10px', fontSize: 10.5, fontWeight: 600, textTransform: 'uppercase',
    letterSpacing: 0.4, color: 'var(--ws-text-tertiary, #8b949e)', borderBottom: `1px solid ${BORDER}`,
    whiteSpace: 'nowrap',
  },
  td: { padding: '7px 10px', fontSize: 12, borderBottom: '1px solid var(--ws-border, rgba(255,255,255,0.06))', verticalAlign: 'top' },
  reason: { maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' as any },
  mono: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11 },
  empty: { padding: '18px 10px', fontSize: 12, textAlign: 'center', color: 'var(--ws-text-tertiary, #8b949e)' },

  badge: { fontSize: 10.5, fontWeight: 600, borderRadius: 999, padding: '1px 8px', whiteSpace: 'nowrap' },
  incident: { fontSize: 10.5, fontWeight: 600, borderRadius: 999, padding: '1px 8px', color: '#F24822', background: '#F2482222', border: '1px solid #F2482255' },

  pager: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 12 },
  pageBtn: {
    fontSize: 13, lineHeight: 1, padding: '3px 9px', borderRadius: 5, cursor: 'pointer',
    border: `1px solid ${BORDER}`, background: 'transparent', color: 'var(--ws-text, #f5f5f7)',
  },
  muted: { margin: 0, fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' },
};
