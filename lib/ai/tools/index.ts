/**
 * @fileoverview Dynamic Tools Module
 * 
 * Exporta:
 * - ToolRepository: Para cargar tools dinámicamente desde la DB
 * - Legacy exports de availableTools.ts para compatibilidad
 */

// ============================================================================
// NEW: Dynamic Tool System
// ============================================================================

export { ToolRepository } from './repository';
export type { ToolDefinition, ToolDefinitionRow } from './repository';

// ============================================================================
// LEGACY: Para compatibilidad con código existente
// Puedes eliminar estas líneas cuando migres completamente
// ============================================================================

export {
  // Array principal
  allAvailableTools,
  nativeTools,
  
  // Funciones útiles
  getAllAvailableTools,
  getToolByName,
  getSummarizedTools,
  getToolNames,
  
  // Tipos
  type Tool,
  type SummarizedTool,
  
  // N8n provider (si lo usas)
  n8nProvider,
} from './availableTools';