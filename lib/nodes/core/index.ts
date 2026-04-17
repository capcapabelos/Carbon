// lib/nodes/core/index.ts
// Export de todos los nodos core/helper
// Estos nodos NO requieren credenciales

export { setNode } from '../set/Set.node';
export { codeNode } from '../code/Code.node';
//export { ifNode } from '../if/If.node';
//export { switchNode } from '../switch/Switch.node';
//export { mergeNode } from '../merge/Merge.node';
//export { filterNode } from '../filter/Filter.node';
//export { splitInBatchesNode } from '../splitInBatches/SplitInBatches.node';
//export { httpRequestNode } from '../httpRequest/HttpRequest.node';

// Array con todos los nodos core
import { setNode } from '../set/Set.node';
import { codeNode } from '../code/Code.node';
//import { ifNode } from '../if/If.node';
//import { switchNode } from '../switch/Switch.node';
//import { mergeNode } from '../merge/Merge.node';
//import { filterNode } from '../filter/Filter.node';
//import { splitInBatchesNode } from '../splitInBatches/SplitInBatches.node';
//import { httpRequestNode } from '../httpRequest/HttpRequest.node';

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const coreNodes: INodeTypeDescription[] = [
  setNode,
  codeNode, 
 //ifNode,
 // switchNode,
 // mergeNode,
 // filterNode,
 // splitInBatchesNode,
 // httpRequestNode,
];
