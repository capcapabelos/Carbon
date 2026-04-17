// lib/canvas/index.ts
// Punto de entrada principal del canvas

// ============================================================================
// TYPES
// ============================================================================

export type {
  SerializedNode,
  N8nConnections,
  CanvasWorkflow,
  CanvasWorkflowDB,
  CanvasViewport,
  CreateWorkflowRequest,
  UpdateWorkflowRequest,
  WorkflowListFilters,
} from './types';

export {
  dbToFrontend,
  generateVersionId,
  hasVersionConflict,
} from './types';

// ============================================================================
// SERIALIZATION
// ============================================================================

export {
  parseHandle,
  serializeNodes,
  deserializeNodes,
  edgesToConnections,
  connectionsToEdges,
  hasWorkflowChanged,
  createWorkflowSnapshot,
} from './serialization';

// ============================================================================
// REGISTRY
// ============================================================================

export {
  NodeRegistry,
  NodeRegistryClass,
  NodeDefinitionRegistry,
  CredentialRegistry,
  credentialLoader,
} from './registry';

export type {
  PaletteNode,
  SearchOptions,
} from './registry';

// ============================================================================
// CREDENTIALS
// ============================================================================

export {
  CredentialRegistry as credentialsByName,
} from '@/lib/nodes/credentials';

// ============================================================================
// ADAPTERS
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
} from './adapters/nodeToCanvas';

export {
  adaptIcon,
  getIconComponent,
  getIconUrl,
  parseIconString,
  getIconColor,
  resolveThemedValue,
  type IconAdapterOptions,
  type ParsedIcon,
} from './adapters/iconAdapter';

export {
  adaptPorts,
  adaptInputs,
  adaptOutputs,
  countPortsByType,
  getPortsByType,
  hasAIPorts,
  getMainInput,
  getMainOutput,
  createHandleId,
  parseHandleId,
  type AdaptedPorts,
  type PortsAdapterOptions,
} from './adapters/portsAdapter';
