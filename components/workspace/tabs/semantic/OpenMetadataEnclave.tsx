'use client';
// ============================================================================
// El ENCLAVE — lo que de OpenMetadata TODAVÍA no se ha traído a Carbon.
//
// Es una zona de aterrizaje, no un destino. Cada sección que se convierte en
// app propia del workspace SE BORRA de `SECTIONS`. Cuando la lista quede
// vacía, este fichero se elimina.
//
// Por eso la lista de abajo es el mejor indicador de progreso que hay: no un
// documento que alguien tiene que acordarse de actualizar, sino código que
// deja de ejecutarse.
//
// ── Ya migradas (no volver a añadirlas aquí) ─────────────────────────
//   · Observabilidad (alertas · calidad · incidentes) → ObservabilityTab
//
// Por qué un iframe y no un fork de su frontal: el contrato estable de
// OpenMetadata es su API (dirigida por JSON Schema), no su interfaz, que
// publica cada pocas semanas. Bifurcar el frontal se paga reconciliando cada
// versión, para siempre. El iframe no cuesta mantenimiento y es desechable —
// que es exactamente lo que se le pide a un andamio.
//
// ⚠️ Superficie de OPERADOR / data steward: aquí se ven TABLAS y COLUMNAS. La
// invariante del norte («el agente nunca ve las tablas») es sobre agentes, no
// sobre personas — pero un usuario final tampoco debería aterrizar aquí.
// Doc: docs/architecture/semantic-context-graph.md §3.1
// ============================================================================
import React from 'react';
import OpenMetadataFrame, { type OmSection } from './OpenMetadataFrame';

const ACCENT = '#14b8a6';

/** Lo que queda por migrar. Rutas verificadas contra el bundle de la 1.13.3. */
const SECTIONS: OmSection[] = [
  { key: 'explore',  label: 'Explorar',  icon: 'search-around',       path: '/explore/tables' },
  { key: 'glossary', label: 'Glosario',  icon: 'book',                path: '/glossary' },
  { key: 'insights', label: 'Insights',  icon: 'timeline-area-chart', path: '/data-insights' },
  { key: 'services', label: 'Servicios', icon: 'data-connection',     path: '/settings/services/databases' },
  { key: 'settings', label: 'Ajustes',   icon: 'cog',                 path: '/settings' },
];

export default function OpenMetadataEnclave({ deepState }: { deepState?: Record<string, any> }) {
  return (
    <OpenMetadataFrame
      title="OpenMetadata"
      icon="cloud"
      accent={ACCENT}
      sections={SECTIONS}
      initialSection={deepState?.section}
      badge="enclave"
    />
  );
}
