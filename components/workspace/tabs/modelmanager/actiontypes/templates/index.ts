// ═══════════════════════════════════════════════════════════════════
// templates/index.ts — Connector Template Registry (post Stage B)
//
// Stage A ya borró los lookups del paradigma rows-based. Stage B
// completó la migración de MappingPanel a leer del action_type
// record + handshake — eso volvió a getTemplate/getActionTemplate
// huérfanos, y por cascada al TEMPLATES array y todas las
// importaciones de servicios.
//
// Lo único que sobrevive aquí es `getMappingLabel`, usado por
// MappingPanel SOLO para renderizar action_types pre-handshake
// (legacy fallback de lectura). Cuando ese fallback ya no rinda
// nada en producción, este archivo desaparece entero.
//
// Stage C arranca borrando los 49 service template files que ya
// no se importan desde ningún lado (verificado: cero consumers).
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorFieldMapping } from './types';

// ── Type re-exports — alive bridges:
//   · ConnectorMappingValue: wizard state shape
//   · ConnectorMappingRow / ConnectorFieldMapping: legacy rendering en MappingPanel
//   · TemplateField / FieldDirection: lib/services adapters + discovery-client
//   · ConnectorTemplate: lib/services/types.ts ServiceAdapter.template
export type {
  ConnectorTemplate,
  TemplateField,
  ConnectorMappingRow,
  ConnectorMappingValue,
  ConnectorFieldMapping,
  FieldDirection,
} from './types';

// ============================================================================
// LEGACY RENDERER HELPER (post Stage C ELIMINABLE)
// ============================================================================

export function getMappingLabel(mapping: ConnectorFieldMapping): string {
  switch (mapping.strategy) {
    case 'unmapped':     return 'Not mapped';
    case 'direct':       return mapping.propertyDisplayName;
    case 'static':       return `"${mapping.value}"`;
    case 'contextual':
      if (mapping.source === 'current_user') return 'Current user';
      if (mapping.source === 'current_date') return 'Current date';
      return 'Current workspace';
    case 'transformed':  return `${mapping.propertyDisplayName} → ${mapping.transform}`;
    case 'computed':     return `ƒ(${mapping.expression})`;
  }
}
