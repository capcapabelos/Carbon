// lib/canvas/registry/NodeRegistry.ts
// Registry central de nodos n8n
// 🔥 v11.0: Simplificado - Solo almacén y búsqueda

import {
  adaptNodeToCanvas,
  adaptNodeToDragData,
  type CanvasNodeData,
  type DragNodeData,
  type NodeToCanvasOptions,
} from '../adapters';

// ============================================================================
// INLINE TYPE (evita resolución problemática del barrel ../types)
// ============================================================================

interface INodeTypeDescription {
  name: string;
  displayName: string;
  description: string;
  group?: string[];
  inputs: Array<string | { type: string }> | string;
  outputs: Array<string | { type: string }> | string;
  version: number | number[];
  icon?: string;
  iconColor?: string;
  properties?: any[];
  credentials?: Array<{ name: string; required?: boolean; displayName?: string }>;
  documentationUrl?: string;
  codex?: { categories?: string[]; alias?: string[] };
  defaults?: { color?: string; name?: string };
  inputNames?: string[];
  outputNames?: string[];
  [key: string]: any;
}

// ============================================================================
// IMPORTAR NODOS desde @/lib/nodes
// ============================================================================

let appNodes: INodeTypeDescription[] = [];
try {
  const nodesModule = require('@/lib/nodes');
  appNodes = nodesModule.appNodes || [];
} catch (e) {
  console.log('[NodeRegistry] No app nodes found in @/lib/nodes');
}

// ============================================================================
// TYPES
// ============================================================================

export interface PaletteNode {
  name: string;
  displayName: string;
  description: string;
  icon: string | undefined;
  iconColor: string | undefined;
  isTrigger: boolean;
  isAI: boolean;
  tags: string[];
}

export interface SearchOptions {
  query?: string;
  isTrigger?: boolean;
  isAI?: boolean;
  hasCredentials?: boolean;
  limit?: number;
}

// ============================================================================
// NODE REGISTRY CLASS
// ============================================================================

class NodeRegistryClass {
  private nodes: Map<string, INodeTypeDescription> = new Map();
  private initialized = false;

  constructor() {
    this.initialize();
  }

  private initialize(): void {
    if (this.initialized) return;

    for (const node of appNodes) {
      if (!node || !node.name) {
        console.warn('[NodeRegistry] Skipping invalid node (no name):', node?.displayName || 'unknown');
        continue;
      }
      this.nodes.set(node.name, node);
    }

    this.initialized = true;
    console.log(`[NodeRegistry] Loaded ${this.nodes.size} nodes`);
  }

  // ============================================================================
  // CORE METHODS
  // ============================================================================

  reload(): void {
    this.nodes.clear();
    this.initialized = false;
    this.initialize();
  }

  register(node: INodeTypeDescription): void {
    this.nodes.set(node.name, node);
  }

  registerMany(nodes: INodeTypeDescription[]): void {
    for (const node of nodes) {
      this.register(node);
    }
  }

  getAll(): INodeTypeDescription[] {
    return Array.from(this.nodes.values());
  }

  getByName(name: string): INodeTypeDescription | undefined {
    return this.nodes.get(name);
  }

  has(name: string): boolean {
    return this.nodes.has(name);
  }

  // ============================================================================
  // FILTERED GETTERS
  // ============================================================================

  getTriggers(): INodeTypeDescription[] {
    return this.getAll().filter(node => node.group?.includes('trigger'));
  }

  getActions(): INodeTypeDescription[] {
    return this.getAll().filter(node => !node.group?.includes('trigger'));
  }

  getAINodes(): INodeTypeDescription[] {
    return this.getAll().filter(node => {
      const inputs = Array.isArray(node.inputs) ? node.inputs : [];
      const outputs = Array.isArray(node.outputs) ? node.outputs : [];

      const hasAIInput = inputs.some((i: any) => typeof i === 'object' && i.type !== 'main');
      const hasAIOutput = outputs.some((o: any) => typeof o === 'object' && o.type !== 'main');
      const isAICategory = node.codex?.categories?.includes('AI');

      return hasAIInput || hasAIOutput || isAICategory;
    });
  }

  getNodesWithCredentials(): INodeTypeDescription[] {
    return this.getAll().filter(node => node.credentials && node.credentials.length > 0);
  }

  getNodesByCredential(credentialName: string): INodeTypeDescription[] {
    return this.getAll().filter(node =>
      node.credentials?.some((cred: any) => cred.name === credentialName)
    );
  }

  // ============================================================================
  // SEARCH
  // ============================================================================

  search(options: SearchOptions = {}): INodeTypeDescription[] {
    const { query, isTrigger, isAI, hasCredentials, limit } = options;
    let results = this.getAll();

    if (isTrigger !== undefined) {
      results = results.filter(node => node.group?.includes('trigger') === isTrigger);
    }

    if (isAI !== undefined) {
      const aiNodeSet = new Set(this.getAINodes().map(n => n.name));
      results = results.filter(node => aiNodeSet.has(node.name) === isAI);
    }

    if (hasCredentials !== undefined) {
      results = results.filter(node => ((node.credentials?.length ?? 0) > 0) === hasCredentials);
    }

    if (query) {
      const q = query.toLowerCase().trim();
      results = results.filter(node => {
        const searchableText = [
          node.name,
          node.displayName,
          node.description,
          ...(node.codex?.alias || []),
        ].join(' ').toLowerCase();
        return searchableText.includes(q);
      });
    }

    if (limit && limit > 0) {
      results = results.slice(0, limit);
    }

    return results;
  }

  // ============================================================================
  // PALETTE HELPERS
  // ============================================================================

  getGroupedForPalette(): { name: string; displayName: string; nodes: PaletteNode[] }[] {
    const triggers: PaletteNode[] = [];
    const actions: PaletteNode[] = [];

    for (const node of this.getAll()) {
      if (!node || !node.name) {
        console.warn('[NodeRegistry] Skipping invalid node:', node);
        continue;
      }

      const paletteNode = this.toPaletteNode(node);
      if (paletteNode.isTrigger) {
        triggers.push(paletteNode);
      } else {
        actions.push(paletteNode);
      }
    }

    return [
      { name: 'triggers', displayName: 'Triggers', nodes: triggers },
      { name: 'actions', displayName: 'Actions', nodes: actions },
    ];
  }

  private toPaletteNode(node: INodeTypeDescription): PaletteNode {
    const nodeName = node.name || '';
    const isAI = node.codex?.categories?.includes('AI') ||
                 nodeName.toLowerCase().includes('langchain');

    return {
      name: nodeName,
      displayName: node.displayName || nodeName || 'Unknown Node',
      description: node.description || '',
      icon: typeof node.icon === 'string' ? node.icon : undefined,
      iconColor: node.iconColor,
      isTrigger: node.group?.includes('trigger') ?? false,
      isAI: isAI ?? false,
      tags: node.codex?.alias || [],
    };
  }

  // ============================================================================
  // ADAPTERS (para Canvas)
  // ============================================================================

  getCanvasNode(name: string, options?: NodeToCanvasOptions): CanvasNodeData | null {
    const node = this.getByName(name);
    if (!node) return null;
    return adaptNodeToCanvas(node as any, options);
  }

  getDragData(name: string): DragNodeData | null {
    const node = this.getByName(name);
    if (!node) return null;
    return adaptNodeToDragData(node as any);
  }

  getNodeDescription(name: string): INodeTypeDescription | null {
    return this.getByName(name) || null;
  }

  // ============================================================================
  // CATEGORY HELPER
  // ============================================================================

  getNodeCategory(node: INodeTypeDescription): string {
    if (node.group?.includes('trigger')) return 'triggers';
    if (node.codex?.categories?.includes('AI')) return 'ai';
    return 'actions';
  }

  // ============================================================================
  // STATS
  // ============================================================================

  getStats(): {
    total: number;
    triggers: number;
    actions: number;
    ai: number;
    withCredentials: number;
  } {
    return {
      total: this.nodes.size,
      triggers: this.getTriggers().length,
      actions: this.getActions().length,
      ai: this.getAINodes().length,
      withCredentials: this.getNodesWithCredentials().length,
    };
  }
}

// ============================================================================
// SINGLETON
// ============================================================================

export const NodeRegistry = new NodeRegistryClass();
export { NodeRegistryClass };