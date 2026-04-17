// components/dashboard/canvas/use/index.ts
// Exportaciones centralizadas de hooks del canvas

// ============================================================================
// CONTEXT MENU
// ============================================================================
export { useContextMenu } from './useContextMenu';

// ============================================================================
// KEYBINDINGS
// ============================================================================
export { 
  useKeybindings, 
  useNodeKeymap,
  type KeyMap,
  type KeyboardEventHandler,
  type UseKeybindingsOptions,
  type NodeKeymapCallbacks,
} from './useKeybindings';

// ============================================================================
// LAYOUT
// ============================================================================
export { 
  useCanvasLayout,
  type CanvasLayoutOptions,
  type UseCanvasLayoutReturn,
} from './useCanvasLayout';

// ============================================================================
// TRAVERSAL
// ============================================================================
export { useCanvasTraversal } from './useCanvasTraversal';

// ============================================================================
// NODE HOVER
// ============================================================================
export { useCanvasNodeHover } from './useCanvasNodeHover';

// ============================================================================
// NODE HANDLE CONTEXT
// ============================================================================
export { 
  useCanvasNodeHandle,
  CanvasNodeHandleProvider,
  CanvasNodeHandleContext,
  type CanvasNodeHandleContextValue,
  type CanvasNodeHandleProviderProps,
} from './useCanvasNodeHandle';

// ============================================================================
// ZOOM ADJUSTED VALUES
// ============================================================================
export { 
  useZoomAdjustedValues,
  type ZoomAdjustedLightness,
  type UseZoomAdjustedValuesReturn,
} from './useZoomAdjustedValues';

// ============================================================================
// HISTORY (UNDO/REDO)
// ============================================================================
export { 
  useCanvasHistory,
  type HistoryState,
  type HistoryActions,
  type UndoResult,
  type RedoResult,
  type UseCanvasHistoryReturn,
} from './useCanvasHistory';
