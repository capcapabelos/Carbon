// components/dashboard/canvas/models/history.ts
// Sistema de comandos para Undo/Redo - Estilo Apple

import type { Node, Edge, XYPosition } from 'reactflow';

// ============================================================================
// COMMAND NAMES
// ============================================================================

export const enum HistoryCommandType {
  MOVE_NODE = 'moveNode',
  MOVE_NODES = 'moveNodes',
  ADD_NODE = 'addNode',
  ADD_NODES = 'addNodes',
  REMOVE_NODE = 'removeNode',
  REMOVE_NODES = 'removeNodes',
  ADD_EDGE = 'addEdge',
  REMOVE_EDGE = 'removeEdge',
  UPDATE_NODE_DATA = 'updateNodeData',
  RENAME_NODE = 'renameNode',
}

// ============================================================================
// BASE CLASSES
// ============================================================================

export abstract class Undoable {
  abstract getTimestamp(): number;
}

export abstract class Command extends Undoable {
  readonly type: HistoryCommandType;
  readonly timestamp: number;

  constructor(type: HistoryCommandType, timestamp: number = Date.now()) {
    super();
    this.type = type;
    this.timestamp = timestamp;
  }

  abstract getReverseCommand(): Command;
  abstract isEqualTo(anotherCommand: Command): boolean;
  
  getTimestamp(): number {
    return this.timestamp;
  }
}

export class BulkCommand extends Undoable {
  commands: Command[];
  
  constructor(commands: Command[] = []) {
    super();
    this.commands = commands;
  }

  getTimestamp(): number {
    return Math.max(0, ...this.commands.map((cmd) => cmd.timestamp));
  }

  getReverseCommand(): BulkCommand {
    // Revertir en orden inverso
    const reversedCommands = [...this.commands]
      .reverse()
      .map((cmd) => cmd.getReverseCommand());
    return new BulkCommand(reversedCommands);
  }

  isEmpty(): boolean {
    return this.commands.length === 0;
  }
}

// ============================================================================
// MOVE NODE COMMAND
// ============================================================================

export class MoveNodeCommand extends Command {
  nodeId: string;
  oldPosition: XYPosition;
  newPosition: XYPosition;

  constructor(
    nodeId: string,
    oldPosition: XYPosition,
    newPosition: XYPosition,
    timestamp?: number
  ) {
    super(HistoryCommandType.MOVE_NODE, timestamp);
    this.nodeId = nodeId;
    this.oldPosition = { ...oldPosition };
    this.newPosition = { ...newPosition };
  }

  getReverseCommand(): MoveNodeCommand {
    return new MoveNodeCommand(
      this.nodeId,
      this.newPosition,
      this.oldPosition,
      Date.now()
    );
  }

  isEqualTo(anotherCommand: Command): boolean {
    return (
      anotherCommand instanceof MoveNodeCommand &&
      anotherCommand.nodeId === this.nodeId &&
      anotherCommand.oldPosition.x === this.oldPosition.x &&
      anotherCommand.oldPosition.y === this.oldPosition.y &&
      anotherCommand.newPosition.x === this.newPosition.x &&
      anotherCommand.newPosition.y === this.newPosition.y
    );
  }
}

// ============================================================================
// MOVE MULTIPLE NODES COMMAND
// ============================================================================

export interface NodePositionChange {
  nodeId: string;
  oldPosition: XYPosition;
  newPosition: XYPosition;
}

export class MoveNodesCommand extends Command {
  changes: NodePositionChange[];

  constructor(changes: NodePositionChange[], timestamp?: number) {
    super(HistoryCommandType.MOVE_NODES, timestamp);
    this.changes = changes.map((c) => ({
      nodeId: c.nodeId,
      oldPosition: { ...c.oldPosition },
      newPosition: { ...c.newPosition },
    }));
  }

  getReverseCommand(): MoveNodesCommand {
    const reversedChanges = this.changes.map((c) => ({
      nodeId: c.nodeId,
      oldPosition: c.newPosition,
      newPosition: c.oldPosition,
    }));
    return new MoveNodesCommand(reversedChanges, Date.now());
  }

  isEqualTo(anotherCommand: Command): boolean {
    if (!(anotherCommand instanceof MoveNodesCommand)) return false;
    if (anotherCommand.changes.length !== this.changes.length) return false;
    
    return this.changes.every((change, index) => {
      const other = anotherCommand.changes[index];
      return (
        other.nodeId === change.nodeId &&
        other.oldPosition.x === change.oldPosition.x &&
        other.oldPosition.y === change.oldPosition.y
      );
    });
  }
}

// ============================================================================
// ADD NODE COMMAND
// ============================================================================

export class AddNodeCommand extends Command {
  node: Node;

  constructor(node: Node, timestamp?: number) {
    super(HistoryCommandType.ADD_NODE, timestamp);
    this.node = { ...node, data: { ...node.data } };
  }

  getReverseCommand(): RemoveNodeCommand {
    return new RemoveNodeCommand(this.node, Date.now());
  }

  isEqualTo(anotherCommand: Command): boolean {
    return (
      anotherCommand instanceof AddNodeCommand &&
      anotherCommand.node.id === this.node.id
    );
  }
}

// ============================================================================
// ADD MULTIPLE NODES COMMAND
// ============================================================================

export class AddNodesCommand extends Command {
  nodes: Node[];
  edges: Edge[];

  constructor(nodes: Node[], edges: Edge[] = [], timestamp?: number) {
    super(HistoryCommandType.ADD_NODES, timestamp);
    this.nodes = nodes.map((n) => ({ ...n, data: { ...n.data } }));
    this.edges = edges.map((e) => ({ ...e }));
  }

  getReverseCommand(): RemoveNodesCommand {
    return new RemoveNodesCommand(this.nodes, this.edges, Date.now());
  }

  isEqualTo(anotherCommand: Command): boolean {
    if (!(anotherCommand instanceof AddNodesCommand)) return false;
    if (anotherCommand.nodes.length !== this.nodes.length) return false;
    
    return this.nodes.every((node, index) => 
      anotherCommand.nodes[index]?.id === node.id
    );
  }
}

// ============================================================================
// REMOVE NODE COMMAND
// ============================================================================

export class RemoveNodeCommand extends Command {
  node: Node;
  connectedEdges: Edge[];

  constructor(node: Node, timestamp?: number, connectedEdges: Edge[] = []) {
    super(HistoryCommandType.REMOVE_NODE, timestamp);
    this.node = { ...node, data: { ...node.data } };
    this.connectedEdges = connectedEdges.map((e) => ({ ...e }));
  }

  getReverseCommand(): AddNodeCommand {
    // Nota: Las edges conectadas se manejan por separado si es necesario
    return new AddNodeCommand(this.node, Date.now());
  }

  isEqualTo(anotherCommand: Command): boolean {
    return (
      anotherCommand instanceof RemoveNodeCommand &&
      anotherCommand.node.id === this.node.id
    );
  }
}

// ============================================================================
// REMOVE MULTIPLE NODES COMMAND
// ============================================================================

export class RemoveNodesCommand extends Command {
  nodes: Node[];
  edges: Edge[];

  constructor(nodes: Node[], edges: Edge[] = [], timestamp?: number) {
    super(HistoryCommandType.REMOVE_NODES, timestamp);
    this.nodes = nodes.map((n) => ({ ...n, data: { ...n.data } }));
    this.edges = edges.map((e) => ({ ...e }));
  }

  getReverseCommand(): AddNodesCommand {
    return new AddNodesCommand(this.nodes, this.edges, Date.now());
  }

  isEqualTo(anotherCommand: Command): boolean {
    if (!(anotherCommand instanceof RemoveNodesCommand)) return false;
    if (anotherCommand.nodes.length !== this.nodes.length) return false;
    
    return this.nodes.every((node, index) => 
      anotherCommand.nodes[index]?.id === node.id
    );
  }
}

// ============================================================================
// ADD EDGE COMMAND
// ============================================================================

export class AddEdgeCommand extends Command {
  edge: Edge;

  constructor(edge: Edge, timestamp?: number) {
    super(HistoryCommandType.ADD_EDGE, timestamp);
    this.edge = { ...edge };
  }

  getReverseCommand(): RemoveEdgeCommand {
    return new RemoveEdgeCommand(this.edge, Date.now());
  }

  isEqualTo(anotherCommand: Command): boolean {
    return (
      anotherCommand instanceof AddEdgeCommand &&
      anotherCommand.edge.id === this.edge.id
    );
  }
}

// ============================================================================
// REMOVE EDGE COMMAND
// ============================================================================

export class RemoveEdgeCommand extends Command {
  edge: Edge;

  constructor(edge: Edge, timestamp?: number) {
    super(HistoryCommandType.REMOVE_EDGE, timestamp);
    this.edge = { ...edge };
  }

  getReverseCommand(): AddEdgeCommand {
    return new AddEdgeCommand(this.edge, Date.now());
  }

  isEqualTo(anotherCommand: Command): boolean {
    return (
      anotherCommand instanceof RemoveEdgeCommand &&
      anotherCommand.edge.id === this.edge.id
    );
  }
}

// ============================================================================
// UPDATE NODE DATA COMMAND
// ============================================================================

export class UpdateNodeDataCommand extends Command {
  nodeId: string;
  oldData: Record<string, any>;
  newData: Record<string, any>;

  constructor(
    nodeId: string,
    oldData: Record<string, any>,
    newData: Record<string, any>,
    timestamp?: number
  ) {
    super(HistoryCommandType.UPDATE_NODE_DATA, timestamp);
    this.nodeId = nodeId;
    this.oldData = { ...oldData };
    this.newData = { ...newData };
  }

  getReverseCommand(): UpdateNodeDataCommand {
    return new UpdateNodeDataCommand(
      this.nodeId,
      this.newData,
      this.oldData,
      Date.now()
    );
  }

  isEqualTo(anotherCommand: Command): boolean {
    return (
      anotherCommand instanceof UpdateNodeDataCommand &&
      anotherCommand.nodeId === this.nodeId
    );
  }
}

// ============================================================================
// RENAME NODE COMMAND
// ============================================================================

export class RenameNodeCommand extends Command {
  nodeId: string;
  oldName: string;
  newName: string;

  constructor(
    nodeId: string,
    oldName: string,
    newName: string,
    timestamp?: number
  ) {
    super(HistoryCommandType.RENAME_NODE, timestamp);
    this.nodeId = nodeId;
    this.oldName = oldName;
    this.newName = newName;
  }

  getReverseCommand(): RenameNodeCommand {
    return new RenameNodeCommand(
      this.nodeId,
      this.newName,
      this.oldName,
      Date.now()
    );
  }

  isEqualTo(anotherCommand: Command): boolean {
    return (
      anotherCommand instanceof RenameNodeCommand &&
      anotherCommand.nodeId === this.nodeId &&
      anotherCommand.oldName === this.oldName &&
      anotherCommand.newName === this.newName
    );
  }
}
