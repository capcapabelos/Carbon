// lib/nodes/core/index.ts
// Export de todos los nodos core/helper
// Estos nodos NO requieren credenciales

export { setNode } from '../set/Set.node';
export { codeNode } from '../code/Code.node';

// Array con todos los nodos core
import { setNode } from '../set/Set.node';
import { codeNode } from '../code/Code.node';

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

export const coreNodes: INodeTypeDescription[] = [
  setNode,
  codeNode,
];

// ── Core utility node keys (for registry lookup) ──────────────────────────
// These nodes are registered in lib/executors/registry.ts
// Listed here for discovery / palette rendering
export const CORE_NODE_KEYS = [
  // Existing
  'set', 'editfields', 'code', 'httprequest', 'http',
  // Flow-Control (new)
  'if', 'stopanderror', 'splitinbatches', 'interval', 'intervaltrigger',
  // Transform (new)
  'sort', 'limit', 'aggregate', 'summarize', 'comparedatasets',
  // Format / Conversion (new)
  'xml', 'markdown', 'html', 'htmlextract', 'readpdf',
  // Utility (new)
  'simulate', 'graphql', 'readwritefile', 'files',
] as const;

export type CoreNodeKey = typeof CORE_NODE_KEYS[number];

