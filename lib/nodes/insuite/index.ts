// lib/nodes/insuite/index.ts
// In-Suite Nodes — Operational utilities powered by the Canvas Organism

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

import { twinQueryNode } from './twinQuery/TwinQuery.node';
import { twinWriteNode } from './twinWrite/TwinWrite.node';
import { canvasTriggerNode } from './canvasTrigger/CanvasTrigger.node';
import { decisionGateNode } from './decisionGate/DecisionGate.node';
import { dataTableNode } from './dataTable/DataTable.node';
import { alertNode } from './alert/Alert.node';
import { eventLogNode } from './eventLog/EventLog.node';
import { reportNode } from './report/Report.node';

export { twinQueryNode } from './twinQuery/TwinQuery.node';
export { twinWriteNode } from './twinWrite/TwinWrite.node';
export { canvasTriggerNode } from './canvasTrigger/CanvasTrigger.node';
export { decisionGateNode } from './decisionGate/DecisionGate.node';
export { dataTableNode } from './dataTable/DataTable.node';
export { alertNode } from './alert/Alert.node';
export { eventLogNode } from './eventLog/EventLog.node';
export { reportNode } from './report/Report.node';

/** All 8 in-suite nodes */
export const inSuiteNodes: INodeTypeDescription[] = [
  twinQueryNode, twinWriteNode,
  canvasTriggerNode, decisionGateNode,
  dataTableNode,
  alertNode, eventLogNode, reportNode,
];

/** Fast lookup set */
export const IN_SUITE_NODE_NAMES = new Set(inSuiteNodes.map(n => n.name));

/** By-name map */
export const inSuiteNodesByName: Record<string, INodeTypeDescription> = Object.fromEntries(
  inSuiteNodes.map(n => [n.name, n]),
);