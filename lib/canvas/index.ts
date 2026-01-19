// lib/canvas/index.ts
// Re-exports para importaciones limpias

// Types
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

// Type utilities
export {
  dbToFrontend,
  generateVersionId,
  hasVersionConflict,
} from './types';

// Serialization functions
export {
  parseHandle,
  serializeNodes,
  deserializeNodes,
  edgesToConnections,
  connectionsToEdges,
  hasWorkflowChanged,
  createWorkflowSnapshot,
} from './serialization';