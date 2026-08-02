'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// La sección «Gestor de Incidentes», entera.
//
// Origen: pages/IncidentManager/IncidentManagerPage.tsx
//       + components/IncidentManager/IncidentManager.component.tsx
//       + components/DataQuality/IncidentManager/Severity/InlineSeverity
//
// Estructura literal de la suya:
//   PageHeader «Gestor de Incidentes» + subtítulo
//   barra de filtros: Caso de prueba · Asignado · Estado · rango de fechas
//   tabla: Nombre del caso de prueba · Tabla · Última actualización ·
//          Estado · Severidad · Asignado
//
// ── Sólo lectura, y no por falta de tiempo ───────────────────────────
// En su tabla el Estado, la Severidad y el Asignado son editables en línea.
// Aquí no: el bot de Carbon lee toda la metadata y escribe sólo configuración
// (decisión N2-bis del runbook de OM). Un PATCH sobre un incidente es escribir
// metadata ⇒ 403. Pintar los controles y que fallasen al pulsarlos sería peor
// que no pintarlos: se dice en la propia pantalla.
//
// Las paletas de Estado y Severidad son las suyas, verbatim
// (constants/Color.constants.ts → STATUS_COLORS y SEVERITY_COLORS): son el
// código de color que la gente ya tiene aprendido de OM.
// ═══════════════════════════════════════════════════════════════════
import { Card } from 'antd';
import React, { useCallback, useEffect, useState } from 'react';
import { Pager, Select, S } from './TestCasesTab';
import { formatDateTime } from './constants';

interface Row {
  id: string;
  testCase: string | null;
  testCaseFqn: string | null;
  table: string | null;
  timestamp: number | null;
  status: string | null;
  severity: string | null;
  assignee: string | null;
}

interface Payload { disabled: string | null; rows: Row[]; total: number; error: string | null }

/** `TEST_CASE_RESOLUTION_STATUS_LABELS` — locale es-ES de OM. */
const STATUS_LABELS: Record<string, string> = {
  New: 'Nuevo', Ack: 'Confirmación', Assigned: 'Asignado', Resolved: 'Resuelto',
};
/** `STATUS_COLORS` de Color.constants.ts, verbatim. */
const STATUS_COLORS: Record<string, string> = {
  New: '#7147E8', Ack: '#3DA2F3', Assigned: '#D99601', Resolved: '#4CAF50',
};
/** `SEVERITY_COLORS` de Color.constants.ts — sólo el color de texto/borde: los
 *  fondos suyos son rgba sobre blanco y aquí el lienzo es oscuro, así que el
 *  fondo se deriva del propio color al 13%. */
const SEVERITY_COLORS: Record<string, string> = {
  Severity1: '#DE3931', Severity2: '#F76321', Severity3: '#FFA521',
  Severity4: '#FFCE29', Severity5: '#B5C621', NoSeverity: '#9A9A9A',
};

const STATUS_OPTIONS = [
  { label: 'Todo', value: '' },
  ...Object.entries(STATUS_LABELS).map(([value, label]) => ({ label, value })),
];

const PAGE_SIZE = 25;

export default function IncidentManagerView() {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (status) qs.set('status', status);
      const res = await fetch(`/api/semantic/incidents?${qs}`);
      setData(res.ok ? await res.json() : null);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [page, status]);
  useEffect(() => { void load(); }, [load]);

  const total = data?.total ?? 0;
  const lastPage = Math.max(Math.ceil(total / PAGE_SIZE), 1);
  const rows = data?.rows ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Card>
        <h2 style={S.title}>Gestor de Incidentes</h2>
        <p style={{ ...S.subtitle, marginBottom: 0 }}>
          Construye confianza en tus datos con pruebas de calidad y crea productos de datos fiables.
        </p>
      </Card>

      <div style={S.filters}>
        <Select label="Estado" value={status} options={STATUS_OPTIONS}
                onChange={v => { setPage(1); setStatus(v); }} />
        {/* Los otros dos filtros de su barra necesitan búsquedas aparte contra
            Elasticsearch para poblar el desplegable (casos de prueba, usuarios
            y equipos). Se pintan deshabilitados, como en el resto del port. */}
        {['Caso de Prueba', 'Asignado', 'Rango de fechas'].map(f => (
          <button key={f} type="button" disabled style={S.pending}
                  title="Este filtro necesita poblar su desplegable con una búsqueda aparte en Elasticsearch — todavía no está portada">
            {f} <span style={{ opacity: 0.5 }}>▾</span>
          </button>
        ))}
      </div>

      <Card>
        {data?.disabled && <p style={S.muted}>Catálogo no conectado — {data.disabled}</p>}
        {data?.error && <p style={{ ...S.muted, color: '#F24822' }}>No disponible — {data.error}</p>}

        <div style={{ overflowX: 'auto' }}>
          <table style={S.table}>
            <thead>
              <tr>
                <th style={S.th}>Nombre del caso de prueba</th>
                <th style={S.th}>Tabla</th>
                <th style={S.th}>Última actualización</th>
                <th style={S.th}>Estado</th>
                <th style={S.th}>Severidad</th>
                <th style={S.th}>Asignado</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={6} style={S.empty}>Cargando…</td></tr>}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={6} style={S.empty}>
                  Actualmente, no hay incidentes activos que afecten la calidad de los datos.
                </td></tr>
              )}
              {!loading && rows.map(r => (
                <tr key={r.id}>
                  <td style={S.td} title={r.testCaseFqn ?? ''}>{r.testCase ?? '--'}</td>
                  <td style={{ ...S.td, ...S.mono }}>{r.table ?? '--'}</td>
                  <td style={S.td}>{formatDateTime(r.timestamp)}</td>
                  <td style={S.td}><Chip value={r.status} labels={STATUS_LABELS} colors={STATUS_COLORS} /></td>
                  <td style={S.td}><Chip value={r.severity} colors={SEVERITY_COLORS} fallback="Sin severidad" /></td>
                  <td style={S.td}>{r.assignee ?? '--'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <Pager page={page} lastPage={lastPage} total={total} onChange={setPage} />

        <p style={{ ...S.muted, marginTop: 10 }}>
          Sólo lectura: el bot de Carbon lee toda la metadata de OpenMetadata pero no la
          escribe (frontera N2-bis), así que el estado, la severidad y el asignado no se
          editan desde aquí.
        </p>
      </Card>
    </div>
  );
}

/** `startCase(severity)` de su InlineSeverity: `Severity1` → `Severity 1`. */
const startCase = (v: string) => v.replace(/([a-z])([0-9A-Z])/g, '$1 $2');

function Chip({ value, labels, colors, fallback = '--' }: {
  value: string | null; labels?: Record<string, string>; colors: Record<string, string>; fallback?: string;
}) {
  if (!value) {
    const c = colors.NoSeverity ?? '#8b949e';
    return fallback === '--'
      ? <>--</>
      : <span style={{ ...S.badge, color: c, background: `${c}22`, border: `1px solid ${c}55` }}>{fallback}</span>;
  }
  const color = colors[value] ?? '#8b949e';
  return (
    <span style={{ ...S.badge, color, background: `${color}22`, border: `1px solid ${color}55` }}>
      {labels?.[value] ?? startCase(value)}
    </span>
  );
}
