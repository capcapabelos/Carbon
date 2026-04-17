// components/dashboard/canvas/utils/index.ts
// Exportaciones centralizadas de utilidades del canvas

// ============================================================================
// CANVAS UTILITIES
// ============================================================================
export {
  // Type guards
  isValidCanvasConnectionMode,
  isValidNodeConnectionType,
  
  // Handle string utilities
  parseCanvasConnectionHandleString,
  createCanvasConnectionHandleString,
  createCanvasConnectionId,
  
  // Connection mapping
  mapLegacyConnectionsToCanvasConnections,
  mapLegacyConnectionToCanvasConnection,
  mapCanvasConnectionToLegacyConnection,
  
  // Endpoint mapping
  mapLegacyEndpointsToCanvasConnectionPort,
  insertSpacersBetweenEndpoints,
  
  // Geometry utilities
  checkOverlap,
  isPointInRect,
  distanceToCenter,
  compositeBoundingBox,
  isCoveredBy,
  centerHorizontally,
  intersects,
  
  // Keyboard utilities
  shouldIgnoreCanvasShortcut,
  
  // Node utilities
  getNodeBoundingBox,
  snapToGrid,
  snapPositionToGrid,
  
  // ID utilities
  generateNodeId,
  generateConnectionId,
  
  // Types
  type IConnection,
  type IConnections,
  type INodeUi,
  type NodeEndpoint,
  type NodeEndpoints,
} from './canvas.utils';
