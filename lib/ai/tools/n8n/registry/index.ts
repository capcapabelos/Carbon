// lib/ai/tools/n8n/registry/index.ts
// Exportaciones del sistema de registry

// ============================================================================
// NODE REGISTRY
// ============================================================================
export { NodeRegistry, NodeRegistryClass } from './NodeRegistry';
export type { 
  NodeCategory, 
  PaletteNode, 
  PaletteGroup, 
  SearchOptions 
} from './NodeRegistry';

// ============================================================================
// CREDENTIAL REGISTRY (desde el nuevo sistema en lib/nodes)
// ============================================================================
export { CredentialRegistry, credentialLoader } from './CredentialRegistry';

// ============================================================================
// DEFINITIONS
// ============================================================================
export { triggerNodes } from './definitions/triggers';
export { actionNodes } from './definitions/actions';
export { transformNodes } from './definitions/transform';
export { aiNodes } from './definitions/ai';

// ============================================================================
// ALIAS PARA COMPATIBILIDAD
// ============================================================================
export { NodeRegistry as NodeDefinitionRegistry } from './NodeRegistry';