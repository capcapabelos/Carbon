// lib/canvas/registry/NodeRegistry.ts
// v12.0: Loads allNodes (external 81 + in-suite 8). PaletteNode has isInSuite.

import {
  adaptNodeToCanvas,
  adaptNodeToDragData,
  type CanvasNodeData,
  type DragNodeData,
  type NodeToCanvasOptions,
} from '../adapters';

// Inline type (avoids barrel resolution issues)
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
  codex?: { categories?: string[]; subcategories?: Record<string, string[]>; alias?: string[] };
  defaults?: { color?: string; name?: string };
  inputNames?: string[];
  outputNames?: string[];
  [key: string]: any;
}

// ── Load nodes ──
let allNodesLoaded: INodeTypeDescription[] = [];
let inSuiteNamesLoaded: Set<string> = new Set();

try {
  const nodesModule = require('@/lib/nodes');
  allNodesLoaded = nodesModule.allNodes || nodesModule.appNodes || [];
} catch (e) {
  console.log('[NodeRegistry] No nodes found in @/lib/nodes');
}

try {
  const inSuiteModule = require('@/lib/nodes/insuite');
  inSuiteNamesLoaded = inSuiteModule.IN_SUITE_NODE_NAMES || new Set();
} catch (e) {
  // In-suite not available
}

// ── Types ──
export interface PaletteNode {
  name: string;
  displayName: string;
  description: string;
  icon: string | undefined;
  iconColor: string | undefined;
  isTrigger: boolean;
  isAI: boolean;
  isInSuite: boolean;
  tags: string[];
}

export interface SearchOptions {
  query?: string;
  isTrigger?: boolean;
  isAI?: boolean;
  isInSuite?: boolean;
  hasCredentials?: boolean;
  limit?: number;
}

// ── Registry ──
class NodeRegistryClass {
  private nodes: Map<string, INodeTypeDescription> = new Map();
  private initialized = false;

  constructor() { this.initialize(); }

  private initialize(): void {
    if (this.initialized) return;
    for (const node of allNodesLoaded) {
      if (!node?.name) continue;
      this.nodes.set(node.name, node);
    }
    this.initialized = true;
    const inSuiteCount = Array.from(this.nodes.keys()).filter(n => inSuiteNamesLoaded.has(n)).length;
    console.log(`[NodeRegistry] Loaded ${this.nodes.size} nodes (${inSuiteCount} in-suite)`);
  }

  // ── Core ──
  reload(): void { this.nodes.clear(); this.initialized = false; this.initialize(); }
  register(node: INodeTypeDescription): void { this.nodes.set(node.name, node); }
  registerMany(nodes: INodeTypeDescription[]): void { for (const n of nodes) this.register(n); }
  getAll(): INodeTypeDescription[] { return Array.from(this.nodes.values()); }
  getByName(name: string): INodeTypeDescription | undefined { return this.nodes.get(name); }
  has(name: string): boolean { return this.nodes.has(name); }

  // ── Filters ──
  getTriggers(): INodeTypeDescription[] { return this.getAll().filter(n => n.group?.includes('trigger') && !n.hidden); }
  getActions(): INodeTypeDescription[] { return this.getAll().filter(n => !n.group?.includes('trigger') && !n.hidden); }

  getAINodes(): INodeTypeDescription[] {
    return this.getAll().filter(node => {
      const inputs = Array.isArray(node.inputs) ? node.inputs : [];
      const outputs = Array.isArray(node.outputs) ? node.outputs : [];
      return inputs.some((i: any) => typeof i === 'object' && i.type !== 'main') ||
             outputs.some((o: any) => typeof o === 'object' && o.type !== 'main') ||
             node.codex?.categories?.includes('AI');
    });
  }

  getNodesWithCredentials(): INodeTypeDescription[] {
    return this.getAll().filter(n => n.credentials && n.credentials.length > 0);
  }

  getNodesByCredential(credentialName: string): INodeTypeDescription[] {
    return this.getAll().filter(n => n.credentials?.some((c: any) => c.name === credentialName));
  }

  isInSuiteNode(name: string): boolean { return inSuiteNamesLoaded.has(name); }
  getInSuiteNodes(): INodeTypeDescription[] { return this.getAll().filter(n => this.isInSuiteNode(n.name)); }
  getExternalNodes(): INodeTypeDescription[] { return this.getAll().filter(n => !this.isInSuiteNode(n.name)); }

  // ── Search ──
  search(options: SearchOptions = {}): INodeTypeDescription[] {
    const { query, isTrigger, isAI, isInSuite, hasCredentials, limit } = options;
    let results = this.getAll();

    if (isTrigger !== undefined)
      results = results.filter(n => n.group?.includes('trigger') === isTrigger);
    if (isAI !== undefined) {
      const aiSet = new Set(this.getAINodes().map(n => n.name));
      results = results.filter(n => aiSet.has(n.name) === isAI);
    }
    if (isInSuite !== undefined)
      results = results.filter(n => this.isInSuiteNode(n.name) === isInSuite);
    if (hasCredentials !== undefined)
      results = results.filter(n => ((n.credentials?.length ?? 0) > 0) === hasCredentials);
    if (query) {
      const q = query.toLowerCase().trim();
      results = results.filter(n => {
        const text = [n.name, n.displayName, n.description, ...(n.codex?.alias || [])].join(' ').toLowerCase();
        return text.includes(q);
      });
    }
    if (limit && limit > 0) results = results.slice(0, limit);
    return results;
  }

  // ── Palette ──
  getGroupedForPalette(): { name: string; displayName: string; nodes: PaletteNode[] }[] {
    const triggers: PaletteNode[] = [];
    const actions: PaletteNode[] = [];
    for (const node of this.getAll()) {
      if (!node?.name || node.hidden) continue;
      const p = this.toPaletteNode(node);
      (p.isTrigger ? triggers : actions).push(p);
    }
    return [
      { name: 'triggers', displayName: 'Triggers', nodes: triggers },
      { name: 'actions', displayName: 'Actions', nodes: actions },
    ];
  }

  toPaletteNode(node: INodeTypeDescription): PaletteNode {
    const name = node.name || '';
    return {
      name,
      displayName: node.displayName || name || 'Unknown Node',
      description: node.description || '',
      icon: typeof node.icon === 'string' ? node.icon : undefined,
      iconColor: node.iconColor,
      isTrigger: node.group?.includes('trigger') ?? false,
      isAI: node.codex?.categories?.includes('AI') || name.toLowerCase().includes('langchain') || false,
      isInSuite: this.isInSuiteNode(name),
      tags: node.codex?.alias || [],
    };
  }

  // ── Adapters ──
  getCanvasNode(name: string, options?: NodeToCanvasOptions): CanvasNodeData | null {
    const n = this.getByName(name);
    return n ? adaptNodeToCanvas(n as any, options) : null;
  }
  getDragData(name: string): DragNodeData | null {
    const n = this.getByName(name);
    return n ? adaptNodeToDragData(n as any) : null;
  }
  getNodeDescription(name: string): INodeTypeDescription | null {
    return this.getByName(name) || null;
  }

  getNodeCategory(node: INodeTypeDescription): string {
    if (this.isInSuiteNode(node.name)) return 'insuite';
    if (node.group?.includes('trigger')) return 'triggers';
    if (node.codex?.categories?.includes('AI')) return 'ai';
    return 'actions';
  }

  // ── Stats ──
  getStats(): { total: number; triggers: number; actions: number; ai: number; withCredentials: number; inSuite: number; external: number } {
    return {
      total: this.nodes.size,
      triggers: this.getTriggers().length,
      actions: this.getActions().length,
      ai: this.getAINodes().length,
      withCredentials: this.getNodesWithCredentials().length,
      inSuite: this.getInSuiteNodes().length,
      external: this.getExternalNodes().length,
    };
  }
}

export const NodeRegistry = new NodeRegistryClass();
export { NodeRegistryClass };
