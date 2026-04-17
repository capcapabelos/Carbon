// components/dashboard/canvas/types/canvas.types.ts
// Sistema de tipos completo para el Canvas

import type { 
  Node, 
  Edge, 
  XYPosition, 
  Connection, 
  Viewport,
} from 'reactflow';

// ============================================================================
// RE-EXPORT CONSTANTS (para imports más limpios)
// ============================================================================

export { 
  GRID_SIZE, 
  DEFAULT_NODE_SIZE,
  NODE_MIN_INPUT_ITEMS_COUNT,
  NodeConnectionTypes,
  type NodeConnectionType,
} from '../constants';

// ============================================================================
// CONNECTION MODES
// ============================================================================

export const CanvasConnectionMode = {
  Input: 'inputs',
  Output: 'outputs',
} as const;

export type CanvasConnectionModeType = typeof CanvasConnectionMode[keyof typeof CanvasConnectionMode];

// ============================================================================
// NODE RENDER TYPES
// ============================================================================

export const CanvasNodeRenderType = {
  Default: 'default',
  StickyNote: 'n8n-nodes-base.stickyNote',
  AddNodes: 'n8n-nodes-internal.addNodes',
  ChoicePrompt: 'n8n-nodes-internal.choicePrompt',
} as const;

export type CanvasNodeRenderTypeValue = typeof CanvasNodeRenderType[keyof typeof CanvasNodeRenderType];

// ============================================================================
// NODE DIRTINESS
// ============================================================================

export const CanvasNodeDirtiness = {
  PARAMETERS_UPDATED: 'parameters-updated',
  INCOMING_CONNECTIONS_UPDATED: 'incoming-connections-updated',
  PINNED_DATA_UPDATED: 'pinned-data-updated',
  UPSTREAM_DIRTY: 'upstream-dirty',
} as const;

export type CanvasNodeDirtinessType = typeof CanvasNodeDirtiness[keyof typeof CanvasNodeDirtiness];

// ============================================================================
// CONNECTION PORT
// ============================================================================

export interface CanvasConnectionPort {
  type: string;
  index: number;
  label?: string;
  required?: boolean;
  maxConnections?: number;
}

export interface CanvasElementPortWithRenderData extends CanvasConnectionPort {
  handleId: string;
  connectionsCount: number;
  isConnecting: boolean;
  position: 'top' | 'right' | 'bottom' | 'left';
  offset?: { top?: string; left?: string };
}

// ============================================================================
// NODE ICON
// ============================================================================

export interface NodeIconSource {
  type: 'file' | 'icon' | 'unknown';
  value?: string;
  color?: string;
}

// ============================================================================
// RENDER OPTIONS
// ============================================================================

export type CanvasNodeDefaultRenderLabelSize = 'small' | 'medium' | 'large';

export interface CanvasNodeDefaultRender {
  type: typeof CanvasNodeRenderType.Default;
  options: Partial<{
    configurable: boolean;
    configuration: boolean;
    trigger: boolean;
    inputs: { labelSize: CanvasNodeDefaultRenderLabelSize };
    outputs: { labelSize: CanvasNodeDefaultRenderLabelSize };
    tooltip?: string;
    dirtiness?: CanvasNodeDirtinessType;
    icon?: NodeIconSource;
  }>;
}

export interface CanvasNodeStickyNoteRender {
  type: typeof CanvasNodeRenderType.StickyNote;
  options: Partial<{
    width: number;
    height: number;
    color: number;
    content: string;
  }>;
}

export interface CanvasNodeAddNodesRender {
  type: typeof CanvasNodeRenderType.AddNodes;
  options: Record<string, never>;
}

export interface CanvasNodeChoicePromptRender {
  type: typeof CanvasNodeRenderType.ChoicePrompt;
  options: Record<string, never>;
}

export type CanvasNodeRenderOptions = 
  | CanvasNodeDefaultRender
  | CanvasNodeStickyNoteRender
  | CanvasNodeAddNodesRender
  | CanvasNodeChoicePromptRender;

// ============================================================================
// EXECUTION TYPES
// ============================================================================

export type ExecutionStatus = 
  | 'canceled'
  | 'crashed'
  | 'error'
  | 'new'
  | 'running'
  | 'success'
  | 'unknown'
  | 'waiting';

export interface ExecutionOutputMapData {
  total: number;
  iterations: number;
  byTarget?: {
    [targetNodeId: string]: {
      total: number;
      iterations: number;
    };
  };
}

export interface ExecutionOutputMap {
  [connectionType: string]: {
    [outputIndex: string]: ExecutionOutputMapData;
  };
}

// ============================================================================
// NODE DATA
// ============================================================================

export interface CanvasNodeData {
  id: string;
  name: string;
  subtitle: string;
  type: string;
  typeVersion: number;
  disabled: boolean;
  inputs: CanvasConnectionPort[];
  outputs: CanvasConnectionPort[];
  connections: {
    [CanvasConnectionMode.Input]: Record<string, Record<number, Connection[]>>;
    [CanvasConnectionMode.Output]: Record<string, Record<number, Connection[]>>;
  };
  issues: {
    execution: string[];
    validation: string[];
    visible: boolean;
  };
  pinnedData: {
    count: number;
    visible: boolean;
  };
  execution: {
    status?: ExecutionStatus;
    waiting?: string;
    running: boolean;
    waitingForNext?: boolean;
  };
  runData: {
    outputMap?: ExecutionOutputMap;
    iterations: number;
    visible: boolean;
  };
  render: CanvasNodeRenderOptions;
}

// ============================================================================
// CANVAS NODE & CONNECTION
// ============================================================================

export type CanvasNode = Node<CanvasNodeData>;

export interface CanvasConnectionData {
  source: {
    node: string;
    index: number;
    type: string;
  };
  target: {
    node: string;
    index: number;
    type: string;
  };
  status?: 'success' | 'error' | 'pinned' | 'running';
}

export type CanvasConnection = Edge<CanvasConnectionData>;

export interface CanvasConnectionCreateData {
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
  data: {
    source: CanvasConnectionPort;
    target: CanvasConnectionPort;
  };
}

// ============================================================================
// EVENTS
// ============================================================================

export interface ConnectStartEvent {
  nodeId: string;
  handleId: string | null;
  handleType: 'source' | 'target';
}

export interface CanvasNodeMoveEvent {
  id: string;
  position: XYPosition;
}

// ============================================================================
// BOUNDING BOX
// ============================================================================

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewportBoundaries {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

// ============================================================================
// CONTEXT MENU
// ============================================================================

export type ContextMenuTarget =
  | { source: 'canvas'; nodeIds: string[]; nodeId?: string }
  | { source: 'node-right-click'; nodeId: string }
  | { source: 'node-button'; nodeId: string };

export type ContextMenuAction =
  | 'add_node'
  | 'add_sticky'
  | 'copy'
  | 'cut'
  | 'paste'
  | 'delete'
  | 'select_all'
  | 'deselect_all'
  | 'duplicate'
  | 'toggle_pin'
  | 'execute'
  | 'copy_production_url'
  | 'copy_test_url'
  | 'toggle_activation'
  | 'open'
  | 'rename'
  | 'replace'
  | 'change_color'
  | 'tidy_up'
  | 'extract_sub_workflow'
  | 'open_sub_workflow';

export interface ContextMenuItem {
  id: ContextMenuAction;
  label: string;
  icon?: string;
  shortcut?: string;
  disabled?: boolean;
  divider?: boolean;
  danger?: boolean;
}

// ============================================================================
// LAYOUT TYPES
// ============================================================================

export type CanvasLayoutTarget = 'selection' | 'all';

export type CanvasLayoutSource =
  | 'keyboard-shortcut'
  | 'canvas-button'
  | 'context-menu'
  | 'command-bar'
  | 'import-workflow-data'
  | 'builder-update';

export interface NodeLayoutResult {
  id: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
}

export interface CanvasLayoutResult {
  boundingBox: BoundingBox;
  nodes: NodeLayoutResult[];
}

export interface CanvasLayoutEvent {
  result: CanvasLayoutResult;
  source: CanvasLayoutSource;
  target: CanvasLayoutTarget;
}

// ============================================================================
// KEYBINDINGS
// ============================================================================

export type KeyboardEventHandler =
  | ((event: KeyboardEvent) => void)
  | { disabled: () => boolean; run: (event: KeyboardEvent) => void };

export type KeyMap = Partial<Record<string, KeyboardEventHandler>>;

// ============================================================================
// CANVAS CONTEXT
// ============================================================================

export interface CanvasContextData {
  initialized: boolean;
  isExecuting: boolean;
  connectingHandle: ConnectStartEvent | undefined;
  viewport: Viewport;
  isPaneMoving: boolean;
  selectedNodeIds: string[];
  readOnly: boolean;
}

// ============================================================================
// WORKFLOW TYPES
// ============================================================================

export interface WorkflowData {
  id?: string;
  name: string;
  nodes: CanvasNode[];
  connections: CanvasConnection[];
  settings?: Record<string, any>;
  staticData?: Record<string, any>;
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Datos del edge personalizado
 * Re-exportado desde edges/ para conveniencia
 */
export type { CustomEdgeData, CustomEdgeProps } from '../edges';

/**
 * Estados de ejecución de un edge
 */
export interface EdgeExecutionState {
  isRunning?: boolean;
  isSuccess?: boolean;
  hasError?: boolean;
  itemCount?: number;
}

// ============================================================================
// UTILITY TYPES
// ============================================================================

export type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P];
};

export type Optional<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;
