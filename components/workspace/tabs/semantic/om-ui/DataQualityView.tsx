'use client';
// ─── PORTADO de OpenMetadata 1.13.3 · Apache-2.0 ──────────────────────
// La vista «Tests de calidad» COMPLETA, sin el chrome de OpenMetadata.
//
// Origen: pages/DataQuality/DataQualityPage.tsx
//       + components/DataQuality/DataQualityDashboard/DataQualityDashboard.component.tsx
//
// ── La línea entre «la vista» y «la aplicación» ──────────────────────
// Su página termina con `withPageLayout(...)`, el HOC que le pone el navbar y
// el sidebar de OM. Ese HOC NO se porta: era exactamente lo que sobraba cuando
// se embebía la pantalla por iframe. Todo lo demás —cabecera, pestañas, barra
// de filtros y las CUATRO tarjetas— es esto.
//
// Estructura literal de la suya:
//   PageHeader «Tests de calidad» + botón Añadir
//   Tabs: Resumen · Casos de Prueba · Suites de Pruebas
//   [Resumen] — las cuatro tarjetas de `chartCards`, en su orden:
//     filtros: Propietario · Nivel · Certificación · Etiqueta ·
//              Término del glosario · Producto de Datos · rango de fechas
//     Card «Salud de los Datos»          → 3 donuts
//     Card «Dimensiones de Datos»        → StatusByDimensionCardWidget
//     Card «Estado de Casos de Prueba»   → 3 series de área
//     Card «Métricas de Incidentes»      → 4 widgets
//
// ── Dos rutas, dos ritmos ────────────────────────────────────────────
// Las dos primeras tarjetas comen de `/api/semantic/dq-report` (5 agregaciones
// instantáneas); las dos nuevas, de `/api/semantic/dq-trends` (7 histogramas
// por día). Se piden EN PARALELO y cada mitad pinta cuando llega: juntarlas
// haría que lo rápido esperase a lo lento sin ganar nada.
// ═══════════════════════════════════════════════════════════════════
import { Button, Card, Tabs } from 'antd';
import React, { useCallback, useEffect, useState } from 'react';
import DataAssetsCoveragePieChartWidget from './DataAssetsCoveragePieChartWidget';
import EntityHealthStatusPieChartWidget from './EntityHealthStatusPieChartWidget';
import IncidentTimeChartWidget from './IncidentTimeChartWidget';
import IncidentTypeAreaChartWidget from './IncidentTypeAreaChartWidget';
import StatusByDimensionCardWidget from './StatusByDimensionCardWidget';
import TestCasesTab from './TestCasesTab';
import TestCaseStatusAreaChartWidget, { type Series } from './TestCaseStatusAreaChartWidget';
import TestCaseStatusPieChartWidget from './TestCaseStatusPieChartWidget';
import TestSuitesTab from './TestSuitesTab';
import {
  ABORTED_CHART_COLOR_SCHEME, FAILED_CHART_COLOR_SCHEME, SUCCESS_CHART_COLOR_SCHEME, formatDate,
} from './constants';
import './antd-scoped.css';

interface Report {
  disabled: string | null;
  coverage: { covered: unknown[]; total: unknown[]; error: string | null } | null;
  health: { unhealthy: unknown[]; covered: unknown[]; error: string | null } | null;
  status: { rows: unknown[]; error: string | null } | null;
  dimension: { rows: unknown[]; error: string | null } | null;
}

interface Trends {
  disabled: string | null;
  range: { startTs: number; endTs: number };
  status: { success: Series; aborted: Series; failed: Series } | null;
  incidents: { open: Series; resolved: Series; responseTime: Series; resolutionTime: Series } | null;
}

/** Los 6 filtros de su barra. Se pintan desde el día uno porque forman parte
 *  de la vista, pero TODAVÍA NO FILTRAN: cada uno es una agregación de
 *  Elasticsearch aparte. Se marcan deshabilitados en vez de fingir que
 *  funcionan — un desplegable que no hace nada al pulsarlo es peor que uno
 *  que admite que aún no está. */
const FILTERS = ['Propietario', 'Nivel', 'Certificación', 'Etiqueta', 'Término del glosario', 'Producto de Datos'];

export default function DataQualityView({ tab, onTabChange }: { tab: string; onTabChange: (k: string) => void }) {
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [trends, setTrends] = useState<Trends | null>(null);
  const [trendsLoading, setTrendsLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/semantic/dq-report');
      setReport(res.ok ? await res.json() : null);
    } catch {
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTrends = useCallback(async () => {
    setTrendsLoading(true);
    try {
      const res = await fetch('/api/semantic/dq-trends');
      setTrends(res.ok ? await res.json() : null);
    } catch {
      setTrends(null);
    } finally {
      setTrendsLoading(false);
    }
  }, []);

  useEffect(() => { void load(); void loadTrends(); }, [load, loadTrends]);

  const summary = (
    <>
      <div style={S.filters}>
        {FILTERS.map(f => (
          <button key={f} type="button" disabled style={S.filter}
                  title="El filtrado se porta con las agregaciones de Elasticsearch">
            {f} <span style={{ opacity: 0.5 }}>▾</span>
          </button>
        ))}
        {/* El rango lo calcula el servidor (últimos 30 días) y se enseña el
            REAL, no un rótulo fijo — que es lo que hace su barra. */}
        <span style={{ marginLeft: 'auto', fontSize: 12, opacity: 0.7 }}>
          {trends?.range
            ? `${formatDate(trends.range.startTs, true)} - ${formatDate(trends.range.endTs, true)}`
            : 'Últimos 30 días'}
        </span>
      </div>

      {report?.disabled && <p style={S.muted}>Catálogo no conectado — {report.disabled}</p>}

      <Card style={S.block}>
        <h3 style={S.blockTitle}>Salud de los Datos</h3>
        <p style={S.blockText}>
          Rastree la cobertura, calidad y resultados de pruebas de sus activos de datos para
          monitorear la salud general de los datos e identificar áreas de mejora.
        </p>
        <div style={S.donuts}>
          <DataAssetsCoveragePieChartWidget rows={report?.coverage ?? null} loading={loading} />
          <EntityHealthStatusPieChartWidget rows={report?.health ?? null} loading={loading} />
          <TestCaseStatusPieChartWidget rows={report?.status ?? null} loading={loading} />
        </div>
      </Card>

      <Card style={S.block}>
        <h3 style={S.blockTitle}>Dimensiones de Datos</h3>
        <p style={S.blockText}>
          Obtenga información sobre las dimensiones clave de calidad de datos —como precisión,
          consistencia e integridad— para evaluar la completitud y confiabilidad de sus datos.
        </p>
        <StatusByDimensionCardWidget rows={report?.dimension ?? null} loading={loading} />
      </Card>

      {/* ── Tercera tarjeta: la evolución por estado ─────────────────
          Ojo con la cifra grande de cada una: es el ÚLTIMO día del rango, no
          la suma de los 30. Es su decisión y se respeta — la tarjeta responde
          «cuántos hay hoy» y el área cuenta cómo se ha llegado. */}
      <Card style={S.block}>
        <h3 style={S.blockTitle}>Estado de Casos de Prueba</h3>
        <p style={S.blockText}>
          Visualice la salud de sus pruebas de validación de datos con un desglose de casos
          exitosos, fallidos y abortados.
        </p>
        {trends?.disabled && <p style={S.muted}>Catálogo no conectado — {trends.disabled}</p>}
        <div style={S.trio}>
          <TestCaseStatusAreaChartWidget series={trends?.status?.success ?? null} loading={trendsLoading}
            title="Éxito" name="success" colorScheme={SUCCESS_CHART_COLOR_SCHEME} />
          <TestCaseStatusAreaChartWidget series={trends?.status?.aborted ?? null} loading={trendsLoading}
            title="Abortado" name="aborted" colorScheme={ABORTED_CHART_COLOR_SCHEME} />
          <TestCaseStatusAreaChartWidget series={trends?.status?.failed ?? null} loading={trendsLoading}
            title="Fallido" name="failed" colorScheme={FAILED_CHART_COLOR_SCHEME} />
        </div>
      </Card>

      {/* ── Cuarta tarjeta: los incidentes ───────────────────────────
          Cuatro widgets en dos parejas: cuántos (recuento del último día) y
          cuánto se tarda (MEDIA de los días con dato). Los dos de tiempo
          descartan los días sin incidente en vez de contarlos como cero. */}
      <Card style={S.block}>
        <h3 style={S.blockTitle}>Métricas de Incidentes</h3>
        <p style={S.blockText}>
          Rastree el volumen, capacidad de respuesta y eficiencia de resolución de incidentes
          relacionados con datos para mejorar la confiabilidad operacional.
        </p>
        <div style={S.quad}>
          <IncidentTypeAreaChartWidget series={trends?.incidents?.open ?? null} loading={trendsLoading}
            title="Incidentes Abiertos" name="open-incident" />
          <IncidentTypeAreaChartWidget series={trends?.incidents?.resolved ?? null} loading={trendsLoading}
            title="Incidentes Resueltos" name="resolved-incident" />
          <IncidentTimeChartWidget series={trends?.incidents?.responseTime ?? null} loading={trendsLoading}
            title="Tiempo de Respuesta" name="response-time" />
          <IncidentTimeChartWidget series={trends?.incidents?.resolutionTime ?? null} loading={trendsLoading}
            title="Tiempo de resolución" name="resolution-time" />
        </div>
      </Card>
    </>
  );

  return (
    <div style={S.page}>
      <div style={S.header}>
        <div>
          <h2 style={S.title}>Tests de calidad</h2>
          <p style={S.subtitle}>
            Construye confianza en tus datos con pruebas de calidad y crea productos de datos fiables.
          </p>
        </div>
        <Button type="primary" disabled>Añadir</Button>
      </div>

      <Tabs
        activeKey={tab}
        onChange={onTabChange}
        items={[
          { key: 'summary', label: 'Resumen', children: summary },
          // Las dos pestañas comparten la banda de tarjetas del Resumen, y
          // comen del MISMO `dq-report` — igual que su `DataQualityProvider`,
          // que monta el panel una vez para las tres pestañas. Si cada una
          // pidiera lo suyo, acabarían diciendo cosas distintas de lo mismo.
          { key: 'test-cases', label: 'Casos de Prueba', children: <TestCasesTab report={report} reportLoading={loading} /> },
          { key: 'test-suites', label: 'Suites de Pruebas', children: <TestSuitesTab report={report} reportLoading={loading} /> },
        ]}
      />
    </div>
  );
}

const S: Record<string, React.CSSProperties> = {
  page: { padding: '18px 24px 32px' },
  header: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, marginBottom: 4 },
  title: { margin: 0, fontSize: 18, fontWeight: 600 },
  subtitle: { margin: '4px 0 0', fontSize: 12.5, color: 'var(--ws-text-tertiary, #8b949e)' },
  filters: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', margin: '4px 0 16px' },
  filter: {
    fontSize: 12, padding: '4px 10px', borderRadius: 5, cursor: 'not-allowed',
    border: '1px solid var(--ws-border, rgba(255,255,255,0.12))', background: 'transparent',
    color: 'var(--ws-text-secondary, #c9d1d9)', opacity: 0.65,
  },
  block: { marginBottom: 16 },
  blockTitle: { margin: 0, fontSize: 15, fontWeight: 600 },
  blockText: { margin: '4px 0 14px', fontSize: 12.5, color: 'var(--ws-text-tertiary, #8b949e)' },
  donuts: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 },
  trio: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 },
  quad: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12 },
  muted: { margin: '12px 0', fontSize: 12.5, color: 'var(--ws-text-tertiary, #8b949e)' },
};
