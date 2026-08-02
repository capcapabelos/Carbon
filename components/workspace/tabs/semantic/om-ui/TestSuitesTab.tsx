'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// La pestaña «Suites de Pruebas», entera.
// Origen: components/DataQuality/TestSuite/TestSuiteList/TestSuites.component.tsx
//
// Estructura literal de la suya:
//   banda de 3 tarjetas (PieChartSummaryPanel) — la MISMA del Resumen
//   sub-pestañas: Suites de Tabla · Suites de Paquetes
//   buscador
//   tabla: Nombre · Pruebas · Éxito % · Propietarios
//
// ── Lo que NO se adivina de esta pantalla ────────────────────────────
// Las dos sub-pestañas no son dos listas distintas: son `testSuiteType=basic`
// frente a `logical` sobre la misma llamada. Y una suite `basic` se PRESENTA
// con el FQN de su tabla, no con su nombre —que es un `…_testSuite` generado
// por la ingesta y no le dice nada a nadie—. Eso está resuelto en la ruta
// `api/semantic/test-suites`, no aquí.
//
// El filtro por Propietario de su barra necesita el selector de usuarios y
// equipos de OM (un componente con su propia búsqueda); se deja fuera y se
// dice, en vez de pintar un desplegable que no se puede rellenar.
// ═══════════════════════════════════════════════════════════════════
import { Card } from 'antd';
import React, { useCallback, useEffect, useState } from 'react';
import PieChartSummaryPanel, { type DqReport } from './PieChartSummaryPanel';
import { Pager, S } from './TestCasesTab';
import { GREEN_3 } from './constants';

interface Row {
  id?: string;
  name: string;
  fqn: string | null;
  basic: boolean;
  total: number;
  success: number;
  failed: number;
  aborted: number;
  owners: string[];
}

interface Payload { disabled: string | null; rows: Row[]; total: number; error: string | null }

const PAGE_SIZE = 25;

export default function TestSuitesTab({ report, reportLoading }: { report: DqReport | null; reportLoading: boolean }) {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState<'table' | 'bundle'>('table');
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), kind });
      if (applied) qs.set('q', applied);
      const res = await fetch(`/api/semantic/test-suites?${qs}`);
      setData(res.ok ? await res.json() : null);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [page, kind, applied]);
  useEffect(() => { void load(); }, [load]);

  const total = data?.total ?? 0;
  const lastPage = Math.max(Math.ceil(total / PAGE_SIZE), 1);
  const rows = data?.rows ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PieChartSummaryPanel report={report} loading={reportLoading} />

      <Card>
        <div style={S.header}>
          <div style={SS.tabs}>
            {([['table', 'Suites de Tabla'], ['bundle', 'Suites de Paquetes']] as const).map(([k, label]) => (
              <button
                key={k}
                type="button"
                style={{ ...SS.tab, ...(kind === k ? SS.tabActive : null) }}
                onClick={() => { setKind(k); setPage(1); }}
              >
                {label}
              </button>
            ))}
          </div>
          <form
            style={S.searchBox}
            onSubmit={e => { e.preventDefault(); setPage(1); setApplied(search.trim()); }}
          >
            <input
              style={S.search}
              placeholder={`Buscar ${kind === 'table' ? 'Suites de Tabla' : 'Suites de Paquetes'}`}
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </form>
        </div>

        {data?.disabled && <p style={S.muted}>Catálogo no conectado — {data.disabled}</p>}
        {data?.error && <p style={{ ...S.muted, color: '#F24822' }}>No disponible — {data.error}</p>}

        <div style={{ overflowX: 'auto' }}>
          <table style={S.table}>
            <thead>
              <tr>
                <th style={S.th}>Nombre</th>
                <th style={S.th}>Pruebas</th>
                <th style={{ ...S.th, minWidth: 200 }}>Éxito %</th>
                <th style={S.th}>Propietarios</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={4} style={S.empty}>Cargando…</td></tr>}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={4} style={S.empty}>No se encontraron datos</td></tr>
              )}
              {!loading && rows.map(r => {
                const pct = r.total ? (r.success / r.total) * 100 : 0;
                return (
                  <tr key={r.fqn ?? r.id ?? r.name}>
                    <td style={{ ...S.td, ...S.mono }}>{r.name}</td>
                    <td style={S.td}>{r.total}</td>
                    <td style={S.td}><Progress percent={pct} /></td>
                    <td style={S.td}>{r.owners.length ? r.owners.join(', ') : '--'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <Pager page={page} lastPage={lastPage} total={total} onChange={setPage} />
      </Card>
    </div>
  );
}

/** `ProfilerProgressWidget` — barra + porcentaje a la derecha. */
function Progress({ percent }: { percent: number }) {
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span style={SS.track}>
        <span style={{ ...SS.fill, width: `${Math.min(Math.max(percent, 0), 100)}%` }} />
      </span>
      <span style={{ fontSize: 11.5, minWidth: 38, textAlign: 'right' }}>{percent.toFixed(0)}%</span>
    </span>
  );
}

const BORDER = 'var(--ws-border, rgba(255,255,255,0.12))';

const SS: Record<string, React.CSSProperties> = {
  tabs: { display: 'inline-flex', border: `1px solid ${BORDER}`, borderRadius: 6, overflow: 'hidden' },
  tab: {
    fontSize: 12, padding: '5px 14px', cursor: 'pointer', border: 'none',
    background: 'transparent', color: 'var(--ws-text-secondary, #c9d1d9)',
  },
  tabActive: { background: 'var(--ws-chrome, #252d38)', color: 'var(--ws-text, #f5f5f7)', fontWeight: 600 },
  track: { flex: 1, minWidth: 90, height: 6, borderRadius: 6, background: 'var(--ws-border, rgba(255,255,255,0.10))', display: 'inline-block', overflow: 'hidden' },
  fill: { display: 'block', height: '100%', background: GREEN_3, borderRadius: 6 },
};
