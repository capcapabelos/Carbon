// components/dashboard/canvas/use/useCanvasHistory.ts
// Hook para gestionar el historial de Undo/Redo - Estilo Apple

import { useState, useCallback, useRef } from 'react';
import type { Node, Edge } from 'reactflow';
import {
  // Importar como valores (no types) para poder usar instanceof
  Command,
  BulkCommand,
  MoveNodeCommand,
  MoveNodesCommand,
  AddNodeCommand,
  AddNodesCommand,
  RemoveNodeCommand,
  RemoveNodesCommand,
  AddEdgeCommand,
  RemoveEdgeCommand,
  UpdateNodeDataCommand,
  type NodePositionChange,
} from '../models/history';

// ============================================================================
// CONSTANTS
// ============================================================================

const STACK_LIMIT = 100;

// ============================================================================
// TYPES
// ============================================================================

// Tipo union para cualquier comando
type AnyCommand = 
  | MoveNodeCommand 
  | MoveNodesCommand 
  | AddNodeCommand 
  | AddNodesCommand 
  | RemoveNodeCommand 
  | RemoveNodesCommand 
  | AddEdgeCommand 
  | RemoveEdgeCommand 
  | UpdateNodeDataCommand;

type Undoable = AnyCommand | BulkCommand;

export interface HistoryState {
  undoStack: Undoable[];
  redoStack: Undoable[];
  canUndo: boolean;
  canRedo: boolean;
}

export interface HistoryActions {
  // Core actions
  undo: () => UndoResult | null;
  redo: () => RedoResult | null;
  reset: () => void;
  
  // Recording commands
  pushCommand: (command: AnyCommand, clearRedo?: boolean) => void;
  
  // Bulk operations
  startBulkAction: () => void;
  endBulkAction: () => void;
  
  // Convenience methods for common operations
  recordNodeMove: (nodeId: string, oldPosition: { x: number; y: number }, newPosition: { x: number; y: number }) => void;
  recordNodesMove: (changes: NodePositionChange[]) => void;
  recordNodeAdd: (node: Node) => void;
  recordNodesAdd: (nodes: Node[], edges?: Edge[]) => void;
  recordNodeRemove: (node: Node, connectedEdges?: Edge[]) => void;
  recordNodesRemove: (nodes: Node[], connectedEdges?: Edge[]) => void;
  recordEdgeAdd: (edge: Edge) => void;
  recordEdgeRemove: (edge: Edge) => void;
  recordNodeDataUpdate: (nodeId: string, oldData: Record<string, any>, newData: Record<string, any>) => void;
}

export interface UndoResult {
  type: 'undo';
  command: Undoable;
}

export interface RedoResult {
  type: 'redo';
  command: Undoable;
}

export interface UseCanvasHistoryReturn extends HistoryState, HistoryActions {}

// ============================================================================
// HELPER: Get reverse of any command
// ============================================================================

function getReverseCommand(command: Undoable): Undoable {
  if (command instanceof BulkCommand) {
    return command.getReverseCommand();
  }
  
  // Para comandos individuales, usar el método de la clase
  if (command instanceof MoveNodeCommand) {
    return command.getReverseCommand();
  }
  if (command instanceof MoveNodesCommand) {
    return command.getReverseCommand();
  }
  if (command instanceof AddNodeCommand) {
    return command.getReverseCommand();
  }
  if (command instanceof AddNodesCommand) {
    return command.getReverseCommand();
  }
  if (command instanceof RemoveNodeCommand) {
    return command.getReverseCommand();
  }
  if (command instanceof RemoveNodesCommand) {
    return command.getReverseCommand();
  }
  if (command instanceof AddEdgeCommand) {
    return command.getReverseCommand();
  }
  if (command instanceof RemoveEdgeCommand) {
    return command.getReverseCommand();
  }
  if (command instanceof UpdateNodeDataCommand) {
    return command.getReverseCommand();
  }
  
  // Fallback (no debería llegar aquí)
  return command;
}

// ============================================================================
// HOOK IMPLEMENTATION
// ============================================================================

export function useCanvasHistory(): UseCanvasHistoryReturn {
  // State
  const [undoStack, setUndoStack] = useState<Undoable[]>([]);
  const [redoStack, setRedoStack] = useState<Undoable[]>([]);
  
  // Refs for bulk operations
  const currentBulkAction = useRef<BulkCommand | null>(null);
  const bulkInProgress = useRef(false);

  // ============ Computed ============
  const canUndo = undoStack.length > 0;
  const canRedo = redoStack.length > 0;

  // ============ Stack Management ============
  const checkStackLimit = useCallback((stack: Undoable[]): Undoable[] => {
    if (stack.length > STACK_LIMIT) {
      return stack.slice(-STACK_LIMIT);
    }
    return stack;
  }, []);

  // ============ Push Command ============
  const pushCommand = useCallback((command: AnyCommand, clearRedo = true) => {
    if (bulkInProgress.current) return;

    if (currentBulkAction.current) {
      // Check if command already exists in bulk
      const alreadyIn = currentBulkAction.current.commands.some(
        (c) => c.isEqualTo(command)
      );
      if (!alreadyIn) {
        currentBulkAction.current.commands.push(command);
      }
    } else {
      setUndoStack((prev) => checkStackLimit([...prev, command]));
      if (clearRedo) {
        setRedoStack([]);
      }
    }
  }, [checkStackLimit]);

  // ============ Bulk Operations ============
  const startBulkAction = useCallback(() => {
    currentBulkAction.current = new BulkCommand([]);
  }, []);

  const endBulkAction = useCallback(() => {
    if (currentBulkAction.current && !currentBulkAction.current.isEmpty()) {
      setUndoStack((prev) => checkStackLimit([...prev, currentBulkAction.current!]));
      setRedoStack([]);
    }
    currentBulkAction.current = null;
  }, [checkStackLimit]);

  // ============ Undo ============
  const undo = useCallback((): UndoResult | null => {
    if (undoStack.length === 0) return null;

    const command = undoStack[undoStack.length - 1];
    
    setUndoStack((prev) => prev.slice(0, -1));
    
    // Push reverse command to redo stack
    const reverseCommand = getReverseCommand(command);
    setRedoStack((prev) => checkStackLimit([...prev, reverseCommand]));

    return { type: 'undo', command };
  }, [undoStack, checkStackLimit]);

  // ============ Redo ============
  const redo = useCallback((): RedoResult | null => {
    if (redoStack.length === 0) return null;

    const command = redoStack[redoStack.length - 1];
    
    setRedoStack((prev) => prev.slice(0, -1));
    
    // Push reverse command back to undo stack
    const reverseCommand = getReverseCommand(command);
    setUndoStack((prev) => checkStackLimit([...prev, reverseCommand]));

    return { type: 'redo', command };
  }, [redoStack, checkStackLimit]);

  // ============ Reset ============
  const reset = useCallback(() => {
    setUndoStack([]);
    setRedoStack([]);
    currentBulkAction.current = null;
    bulkInProgress.current = false;
  }, []);

  // ============ Convenience Methods ============
  
  const recordNodeMove = useCallback((
    nodeId: string,
    oldPosition: { x: number; y: number },
    newPosition: { x: number; y: number }
  ) => {
    const command = new MoveNodeCommand(nodeId, oldPosition, newPosition);
    pushCommand(command);
  }, [pushCommand]);

  const recordNodesMove = useCallback((changes: NodePositionChange[]) => {
    if (changes.length === 0) return;
    
    if (changes.length === 1) {
      const c = changes[0];
      recordNodeMove(c.nodeId, c.oldPosition, c.newPosition);
    } else {
      const command = new MoveNodesCommand(changes);
      pushCommand(command);
    }
  }, [pushCommand, recordNodeMove]);

  const recordNodeAdd = useCallback((node: Node) => {
    const command = new AddNodeCommand(node);
    pushCommand(command);
  }, [pushCommand]);

  const recordNodesAdd = useCallback((nodes: Node[], edges: Edge[] = []) => {
    if (nodes.length === 0) return;
    
    if (nodes.length === 1 && edges.length === 0) {
      recordNodeAdd(nodes[0]);
    } else {
      const command = new AddNodesCommand(nodes, edges);
      pushCommand(command);
    }
  }, [pushCommand, recordNodeAdd]);

  const recordNodeRemove = useCallback((node: Node, connectedEdges: Edge[] = []) => {
    const command = new RemoveNodeCommand(node, Date.now(), connectedEdges);
    pushCommand(command);
  }, [pushCommand]);

  const recordNodesRemove = useCallback((nodes: Node[], connectedEdges: Edge[] = []) => {
    if (nodes.length === 0) return;
    
    if (nodes.length === 1) {
      recordNodeRemove(nodes[0], connectedEdges);
    } else {
      const command = new RemoveNodesCommand(nodes, connectedEdges);
      pushCommand(command);
    }
  }, [pushCommand, recordNodeRemove]);

  const recordEdgeAdd = useCallback((edge: Edge) => {
    const command = new AddEdgeCommand(edge);
    pushCommand(command);
  }, [pushCommand]);

  const recordEdgeRemove = useCallback((edge: Edge) => {
    const command = new RemoveEdgeCommand(edge);
    pushCommand(command);
  }, [pushCommand]);

  const recordNodeDataUpdate = useCallback((
    nodeId: string,
    oldData: Record<string, any>,
    newData: Record<string, any>
  ) => {
    const command = new UpdateNodeDataCommand(nodeId, oldData, newData);
    pushCommand(command);
  }, [pushCommand]);

  // ============ Return ============
  return {
    // State
    undoStack,
    redoStack,
    canUndo,
    canRedo,
    
    // Core actions
    undo,
    redo,
    reset,
    pushCommand,
    
    // Bulk operations
    startBulkAction,
    endBulkAction,
    
    // Convenience methods
    recordNodeMove,
    recordNodesMove,
    recordNodeAdd,
    recordNodesAdd,
    recordNodeRemove,
    recordNodesRemove,
    recordEdgeAdd,
    recordEdgeRemove,
    recordNodeDataUpdate,
  };
}

export default useCanvasHistory;
