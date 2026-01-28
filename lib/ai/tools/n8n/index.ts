// lib/ai/tools/n8n/index.ts
// Punto de entrada principal

// ============================================================================
// TYPES
// ============================================================================
export * from './types';

// ============================================================================
// REGISTRY
// ============================================================================
export {
  NodeRegistry,
  NodeRegistryClass,
  NodeDefinitionRegistry,
  CredentialRegistry,
  credentialLoader,
  triggerNodes,
  actionNodes,
  transformNodes,
  aiNodes,
} from './registry';

export type {
  NodeCategory,
  PaletteNode,
  PaletteGroup,
  SearchOptions,
} from './registry';

// ============================================================================
// CREDENTIALS (desde lib/nodes)
// ============================================================================
export { 
  CredentialRegistry as credentialsByName 
} from '@/lib/nodes/credentials';

// ============================================================================
// 🔥 ADAPTERS (desde lib/n8n/adapters)
// ============================================================================
export {
  adaptNodeToCanvas,
  adaptNodeToDragData,
  adaptNodeInstanceToCanvas,
  createMinimalNodeData,
  adaptNodesToCanvas,
  adaptNodesToDragData,
  type CanvasNodeData,
  type DragNodeData,
  type NodeToCanvasOptions,
  type NodeRenderOptions,
  type ExecutionStatus,
} from '@/lib/ai/tools/n8n/adapters/nodeToCanvas';

export {
  adaptIcon,
  getIconComponent,
  getIconUrl,
  parseIconString,
  getIconColor,
  resolveThemedValue,
  type IconAdapterOptions,
  type ParsedIcon,
} from '@/lib/ai/tools/n8n/adapters/iconAdapter';