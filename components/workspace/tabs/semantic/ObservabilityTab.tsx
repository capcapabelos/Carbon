'use client';
// ============================================================================
// Observabilidad del DATO — el chasis, con las 4 secciones de OpenMetadata.
//
// La estructura es la SUYA, portada (om-ui/sections.ts): 4 secciones y, dentro
// de Tests de calidad, sus 3 pestañas. Las etiquetas son literales de su
// locale es-ES, no traducciones nuestras — así, al comparar esta pantalla con
// la de OM, los nombres coinciden.
//
// ── El andamio se ha retirado ────────────────────────────────────────
// Mientras se portaba, una sección sin reconstruir EMBEBÍA la pantalla
// original de OM en un iframe, para que el chasis estuviera completo desde el
// primer día. **Ya no queda ninguna**: las cuatro son nativas. Con eso se va
// también el `EmbeddedSection` — dejarlo «por si acaso» habría sido dejar un
// camino que nadie recorre y que nadie mantiene.
//
// El distintivo de cada sección dice en qué estado está el port
// (`state` en sections.ts): es el marcador de progreso, y es código, no un
// documento que alguien deba actualizar.
//
// ── El sidebar lista SECCIONES, no pestañas ──────────────────────────
// Las pestañas de «Tests de calidad» (Resumen · Casos de Prueba · Suites de
// Pruebas) NO se repiten aquí: viven dentro de la propia vista, que es donde
// están en OM. Duplicarlas daba dos mandos para lo mismo y dos sitios donde
// se ve cuál está activa — que es como se acaba con los dos desincronizados.
// El `state` de cada pestaña sigue declarado en `sections.ts` porque es el
// marcador del port; el distintivo de la cabecera lo lee de ahí.
//
// ── JERARQUÍA (cerrada 2026-08-02) ──────────────────────────────────
// ESTA es LA observabilidad de Carbon; el nombre no se comparte. Lo que había
// bajo `app/api/observability/*` era telemetría del bus de la ontología legacy:
// `health` BORRADO, `kill-switch` MOVIDO a `app/api/ontology-bus/` (es un
// control, no observabilidad, y es el freno del bus).
//
// Doc: docs/architecture/semantic-context-graph.md §3.1.1 y §3.2
// ============================================================================
import React, { useMemo, useState } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import AppTopBar, { TopBarButton } from '@/components/workspace/shared/AppTopBar';
import { selectionStyle, TREE_ROW_H } from '@/components/workspace/shared/warehouseTree';
import DataQualityView from './om-ui/DataQualityView';
import IncidentManagerView from './om-ui/IncidentManagerView';
import ObservabilityAlertsView from './om-ui/ObservabilityAlertsView';
import TestLibraryView from './om-ui/TestLibraryView';
import { OBSERVABILITY_SECTIONS, STATE_META } from './om-ui/sections';

export const OBSERVABILITY_ACCENT = '#d29922';
const HAIRLINE = 'color-mix(in srgb, var(--ws-text-tertiary) 60%, transparent)';
const OM_URL = (process.env.NEXT_PUBLIC_OPENMETADATA_URL ?? '').replace(/\/$/, '');

const Bp = ({ name, size = 16, color = 'currentColor' }: { name: string; size?: number; color?: string }) =>
  <>{renderIconByName(name, size, color) ?? <span style={{ width: size, height: size, display: 'inline-block' }} />}</>;

export default function ObservabilityTab({ deepState }: { deepState?: Record<string, any> }) {
  const [sectionKey, setSectionKey] = useState<string>(deepState?.section ?? 'data-quality');
  const [tabKey, setTabKey] = useState<string>('summary');
  // Cada vista portada trae su propio `fetch`. En vez de un cargador central
  // que tendría que conocerlas todas, «Actualizar» cambia esta clave y la
  // sección se REMONTA: vuelve a pedir lo suyo, sea lo que sea. Añadir una
  // sección nueva no obliga a tocar la barra.
  const [refreshKey, setRefreshKey] = useState(0);

  const section = useMemo(
    () => OBSERVABILITY_SECTIONS.find(s => s.key === sectionKey) ?? OBSERVABILITY_SECTIONS[0],
    [sectionKey],
  );

  const activeTab = section.tabs?.find(t => t.key === tabKey) ?? section.tabs?.[0];
  // El estado efectivo es el de la PESTAÑA cuando la hay: «Tests de calidad»
  // puede estar parcial mientras «Casos de Prueba» sigue embebida.
  const effectiveState = activeTab?.state ?? section.state;

  return (
    <div style={S.root}>
      <AppTopBar
        icon="pulse"
        iconColor={OBSERVABILITY_ACCENT}
        title="Observabilidad del dato"
        strongBorder
        right={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ ...S.badge, color: STATE_META[effectiveState].color, borderColor: `${STATE_META[effectiveState].color}55` }}
                  title="Estado del port de esta pantalla">
              {STATE_META[effectiveState].label}
            </span>
            {OM_URL && (
              <a href={`${OM_URL}${section.omPath}`} target="_blank" rel="noopener noreferrer"
                 style={S.newTab} title="Abrir la pantalla original de OpenMetadata para comparar">
                <Bp name="share" size={13} color="var(--ws-text-tertiary, #8b949e)" />
              </a>
            )}
            <TopBarButton onClick={() => setRefreshKey(k => k + 1)} ariaLabel="Actualizar">
              <Bp name="refresh" size={13} /> Actualizar
            </TopBarButton>
          </div>
        }
      />

      <div style={S.body}>
        {/* ── Sidebar: las 4 secciones ───────────────────────────── */}
        <nav style={S.sidebar}>
          {OBSERVABILITY_SECTIONS.map(s => {
            const active = s.key === sectionKey;
            return (
              <div key={s.key}>
                <button
                  type="button"
                  className="wtree-row"
                  style={{ ...S.navRow, ...(active ? selectionStyle(OBSERVABILITY_ACCENT) : null) }}
                  onClick={() => { setSectionKey(s.key); setTabKey(s.tabs?.[0]?.key ?? ''); }}
                >
                  <Bp name={s.icon} size={14} color={active ? OBSERVABILITY_ACCENT : 'var(--ws-text-tertiary, #8b949e)'} />
                  <span style={S.navLabel}>{s.label}</span>
                  <span style={{ ...S.dot, background: STATE_META[s.state].color }} title={STATE_META[s.state].label} />
                </button>

              </div>
            );
          })}

          <p style={S.legend}>
            <span style={{ ...S.dot, background: STATE_META.native.color }} /> nativa&nbsp;&nbsp;
            <span style={{ ...S.dot, background: STATE_META.partial.color }} /> parcial&nbsp;&nbsp;
            <span style={{ ...S.dot, background: STATE_META.pending.color }} /> embebida
          </p>
        </nav>

        {/* ── Contenido ──────────────────────────────────────────── */}
        <div style={S.main} key={refreshKey}>
          {/* Las CUATRO secciones portadas, sin el chrome de OM: ya no queda
              ningún iframe. El HOC `withPageLayout` de sus páginas era lo que
              traía su navbar y su sidebar, y ése no se porta. */}
          <div style={S.scroll}>
            {sectionKey === 'data-quality'
              ? <DataQualityView tab={tabKey || 'summary'} onTabChange={setTabKey} />
              : sectionKey === 'incident-manager'
                ? <IncidentManagerView />
                : sectionKey === 'alerts'
                  ? <ObservabilityAlertsView />
                  : <TestLibraryView />}
          </div>
        </div>
      </div>
    </div>
  );
}

// `EmbeddedSection` vivía aquí: el iframe con la pantalla original de OM para
// las secciones sin portar. Se retira con la última — ver la cabecera.
//
// `AlertsSection` vivía aquí: una lista propia contra
// `/api/semantic/observability`. La sustituye el port de su
// ObservabilityAlertsPage (`om-ui/ObservabilityAlertsView`), que trae la tabla
// entera y filtra las suscripciones del sistema. No se deja la vieja de
// respaldo: dos listas de alertas es como se acaba con dos verdades.

const S: Record<string, React.CSSProperties> = {
  root: { height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--ws-chrome, #252d38)', color: 'var(--ws-text, #f5f5f7)', overflow: 'hidden', fontSize: 13 },
  body: { flex: 1, display: 'flex', minHeight: 0 },
  badge: { fontSize: 9.5, letterSpacing: 0.5, textTransform: 'uppercase', border: '1px solid', borderRadius: 999, padding: '1px 7px' },
  newTab: { display: 'inline-flex', alignItems: 'center', padding: 5, borderRadius: 4, border: `1px solid ${HAIRLINE}`, textDecoration: 'none' },

  sidebar: { width: 232, flexShrink: 0, borderRight: `1px solid ${HAIRLINE}`, padding: '8px 0', display: 'flex', flexDirection: 'column', minHeight: 0, overflowY: 'auto' },
  navRow: { display: 'flex', alignItems: 'center', gap: 8, width: '100%', height: TREE_ROW_H, padding: '0 12px', background: 'transparent', border: 'none', color: 'var(--ws-text-secondary, #c9d1d9)', fontSize: 12.5, cursor: 'pointer', textAlign: 'left' },
  navLabel:{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  dot: { width: 6, height: 6, borderRadius: 6, flexShrink: 0, display: 'inline-block' },
  legend: { margin: 'auto 12px 4px', fontSize: 10, color: 'var(--ws-text-tertiary, #8b949e)', display: 'flex', alignItems: 'center', gap: 3, flexWrap: 'wrap' },

  main: { flex: 1, minWidth: 0, position: 'relative', background: 'var(--ws-canvas, #0d1120)' },
  scroll: { position: 'absolute', inset: 0, overflowY: 'auto', padding: '18px 24px 32px' },
  frame: { width: '100%', height: '100%', border: 'none', display: 'block' },

  // El chasis ya no pinta contenido propio: cada sección trae el suyo. Lo que
  // queda aquí es la barra, el sidebar y el marco — nada de tarjetas ni tablas.
  muted: { margin: 0, fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' },
  code: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5, background: 'var(--ws-bg, rgba(0,0,0,0.25))', padding: '1px 5px', borderRadius: 4 },
};
