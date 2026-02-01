// lib/ai/tools/n8n/registry/index.ts
// Exportaciones del sistema de registry

// ============================================================================
// NODE REGISTRY
// ============================================================================
export { NodeRegistry, NodeRegistryClass } from './NodeRegistry';
export type {  
  PaletteNode, 
  SearchOptions 
} from './NodeRegistry';

// ============================================================================
// CREDENTIAL REGISTRY (desde el nuevo sistema en lib/nodes)
// ============================================================================
export { CredentialRegistry, credentialLoader } from './CredentialRegistry';

// ============================================================================
// DEFINITIONS
// ============================================================================



// ============================================================================
// ALIAS PARA COMPATIBILIDAD
// ============================================================================
export { NodeRegistry as NodeDefinitionRegistry } from './NodeRegistry';