// components/workspace/tabs/semantic/om-ui/sections.ts
// ═══════════════════════════════════════════════════════════════════
// La estructura de Observabilidad, PORTADA de OpenMetadata 1.13.3.
//
// Las secciones salen de `constants/LeftSidebar.constants.ts` y las pestañas
// de `pages/DataQuality/DataQualityClassBase.ts`. Las etiquetas son las suyas,
// de `locale/languages/es-es.json` — no traducciones nuestras: así, cuando
// alguien compare esta pantalla con la de OM, los nombres coinciden.
//
// `omPath` es la ruta del SPA de OM equivalente. Sirve para dos cosas:
// abrir la original al lado mientras se porta (comparar), y como registro de
// procedencia de cada pantalla.
//
// `state` es el marcador de progreso del port:
//   'native'  — ya reconstruida en Carbon; OM sólo es la fuente de datos
//   'partial' — parcialmente portada
//   'pending' — todavía no; se ofrecía la original de OM en un iframe
//
// ⚠️ Ya NO queda ninguna en 'pending': las cuatro secciones son nativas y el
// iframe se ha retirado del chasis. El estado se conserva en el tipo porque
// vuelve a hacer falta en cuanto OM añada una pantalla que no tengamos.
// ═══════════════════════════════════════════════════════════════════

export type SectionState = 'native' | 'partial' | 'pending';

export interface ObservabilitySection {
  key: string;
  /** Etiqueta literal del locale es-ES de OpenMetadata. */
  label: string;
  icon: string;
  omPath: string;
  state: SectionState;
  tabs?: { key: string; label: string; state: SectionState }[];
}

export const OBSERVABILITY_SECTIONS: ObservabilitySection[] = [
  {
    key: 'data-quality',
    label: 'Tests de calidad',
    icon: 'endorsed',
    omPath: '/data-quality',
    // 'partial' y no 'native': las TRES pestañas están reconstruidas y con
    // datos reales, pero ninguna filtra por Propietario/Nivel/Etiqueta/
    // Glosario/Producto de Datos — esos desplegables se pueblan con búsquedas
    // aparte contra Elasticsearch, y hasta que se porten la vista no hace todo
    // lo que hace la suya. Falta también la autoría (botón «Añadir»).
    state: 'partial',
    // pages/DataQuality/DataQualityClassBase.ts → 3 pestañas
    tabs: [
      // Las CUATRO tarjetas de su `chartCards`: Salud de los Datos ·
      // Dimensiones de Datos · Estado de Casos de Prueba · Métricas de Incidentes.
      { key: 'summary',     label: 'Resumen',           state: 'native'  },
      // Lista + tabla + paginación nativas. 'partial': de sus diez filtros
      // funcionan los cuatro de enumerado (Estado, Tipo, Plataforma, Dimensión).
      { key: 'test-cases',  label: 'Casos de Prueba',   state: 'partial' },
      // Sub-pestañas, buscador y tabla nativas. 'partial': falta el filtro por
      // Propietario, que necesita su selector de usuarios y equipos.
      { key: 'test-suites', label: 'Suites de Pruebas', state: 'partial' },
    ],
  },
  {
    key: 'incident-manager',
    label: 'Gestor de Incidentes',
    icon: 'issue',
    omPath: '/incident-manager',
    // 'partial': la lista está portada con datos reales (`latest=true`, un
    // incidente por fila). Es de SÓLO LECTURA: editar estado, severidad o
    // asignado es escribir metadata, y el bot de Carbon no puede (N2-bis).
    // Falta también el detalle de un incidente, que en OM es otra pantalla.
    state: 'partial',
  },
  {
    key: 'alerts',
    label: 'Alertas',
    icon: 'notifications',
    omPath: '/observability/alerts',
    // 'partial': la tabla está portada (nombre, desencadenador, destino,
    // descripción, estado) y filtra las suscripciones del sistema, como la
    // suya. Falta el alta/edición: es un formulario propio de OM y, además,
    // escritura que el bot no tiene.
    // Ojo con lo que se veía antes: las «2 alertas» de la instancia son
    // `ActivityFeedAlert` y `WorkflowEventConsumer`, fontanería interna de OM
    // (`provider: system`, y ninguna de tipo Observability). Con los filtros
    // buenos la lista sale VACÍA — y ésa es la respuesta correcta.
    state: 'partial',
  },
  {
    key: 'test-library',
    label: 'Biblioteca de Pruebas',
    icon: 'book',
    omPath: '/test-library',
    // 'partial': el catálogo de reglas está portado, con sus dos filtros
    // funcionando y paginación por cursor (que es la que da la API). Es la
    // única sección con datos de fábrica: 25 definiciones, todas del sistema.
    // Falta la autoría —crear, editar, habilitar—, que es escritura de
    // metadata y el bot de Carbon no la tiene (N2-bis).
    state: 'partial',
  },
];

export const STATE_META: Record<SectionState, { label: string; color: string }> = {
  native:  { label: 'nativa',   color: '#2D8659' },
  partial: { label: 'parcial',  color: '#d29922' },
  pending: { label: 'embebida', color: '#8b949e' },
};
