// components/dashboard/canvas/models/index.ts
// Barrel export de modelos del canvas

export {
  // Enums
  HistoryCommandType,
  
  // Base classes (exported as values for instanceof)
  Undoable,
  Command,
  BulkCommand,
  
  // Node commands
  MoveNodeCommand,
  MoveNodesCommand,
  AddNodeCommand,
  AddNodesCommand,
  RemoveNodeCommand,
  RemoveNodesCommand,
  
  // Edge commands
  AddEdgeCommand,
  RemoveEdgeCommand,
  
  // Data commands
  UpdateNodeDataCommand,
  RenameNodeCommand,
  
  // Types
  type NodePositionChange,
} from './history';
