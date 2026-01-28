// lib/ai/tools/n8n/registry/NodeRegistry.ts
// Registry central de nodos n8n
// 🔥 Carga nodos de definitions + appNodes de @/lib/nodes

import type { INodeTypeDescription } from '../types';
import {
  adaptNodeToCanvas,
  adaptNodeToDragData,
  type CanvasNodeData,
  type DragNodeData,
  type NodeToCanvasOptions,
} from '../adapters';

// Importar nodos de definitions
import { triggerNodes } from './definitions/triggers';
import { actionNodes } from './definitions/actions';
import { transformNodes } from './definitions/transform';
import { aiNodes } from './definitions/ai';

// ============================================================================
// IMPORTAR APP NODES (Discord, etc.)
// ============================================================================

let appNodes: INodeTypeDescription[] = [];
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const nodesModule = require('@/lib/nodes');
  appNodes = nodesModule.appNodes || [];
} catch (e) {
  console.log('[NodeRegistry] No app nodes found in @/lib/nodes');
}

// ============================================================================
// TYPES
// ============================================================================

export type NodeCategory =
  | 'triggers'
  | 'actions'
  | 'transform'
  | 'ai'
  | 'communication'
  | 'data'
  | 'productivity'
  | 'development'
  | 'flow'
  | 'other';

export interface PaletteNode {
  name: string;
  displayName: string;
  description: string;
  icon: string | undefined;
  iconColor: string | undefined;
  category: NodeCategory;
  subcategory?: string;
  isTrigger: boolean;
  isAI: boolean;
  tags: string[];
}

export interface PaletteGroup {
  name: string;
  displayName: string;
  nodes: PaletteNode[];
}

export interface SearchOptions {
  query?: string;
  category?: NodeCategory;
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

    // Cargar todos los nodos
    const allNodes = [
      ...triggerNodes,
      ...actionNodes,
      ...transformNodes,
      ...aiNodes,
      ...appNodes,  // 🔥 Nodos de apps reales (Discord, etc.)
    ];

    // Indexar por nombre
    for (const node of allNodes) {
      this.nodes.set(node.name, node);
    }

    this.initialized = true;
    console.log(`[NodeRegistry] Loaded ${this.nodes.size} nodes (${appNodes.length} app nodes)`);
  }

  /**
   * Recargar nodos (útil para desarrollo)
   */
  reload(): void {
    this.nodes.clear();
    this.initialized = false;
    this.initialize();
  }

  /**
   * Registrar un nodo manualmente
   */
  register(node: INodeTypeDescription): void {
    this.nodes.set(node.name, node);
  }

  /**
   * Registrar múltiples nodos
   */
  registerMany(nodes: INodeTypeDescription[]): void {
    for (const node of nodes) {
      this.register(node);
    }
  }

  /**
   * Obtiene todas las definiciones de nodos
   */
  getAll(): INodeTypeDescription[] {
    return Array.from(this.nodes.values());
  }

  /**
   * Obtiene un nodo por su nombre
   */
  getByName(name: string): INodeTypeDescription | undefined {
    return this.nodes.get(name);
  }

  /**
   * Verifica si un nodo existe
   */
  has(name: string): boolean {
    return this.nodes.has(name);
  }

  /**
   * Obtiene todos los triggers
   */
  getTriggers(): INodeTypeDescription[] {
    return this.getAll().filter(node => node.group?.includes('trigger'));
  }

  /**
   * Obtiene todos los nodos AI
   */
  getAINodes(): INodeTypeDescription[] {
    return this.getAll().filter(node => {
      const inputs = Array.isArray(node.inputs) ? node.inputs : [];
      const outputs = Array.isArray(node.outputs) ? node.outputs : [];
      
      const hasAIInput = inputs.some(i => 
        typeof i === 'object' && i.type !== 'main'
      );
      const hasAIOutput = outputs.some(o => 
        typeof o === 'object' && o.type !== 'main'
      );
      
      const isAICategory = node.codex?.categories?.includes('AI');
      
      return hasAIInput || hasAIOutput || isAICategory;
    });
  }

  /**
   * Obtiene nodos que requieren credenciales
   */
  getNodesWithCredentials(): INodeTypeDescription[] {
    return this.getAll().filter(node => 
      node.credentials && node.credentials.length > 0
    );
  }

  /**
   * Obtiene nodos por tipo de credencial
   */
  getNodesByCredential(credentialName: string): INodeTypeDescription[] {
    return this.getAll().filter(node => 
      node.credentials?.some(cred => cred.name === credentialName)
    );
  }

  /**
   * Busca nodos por texto
   */
  search(options: SearchOptions = {}): INodeTypeDescription[] {
    const { query, category, isTrigger, isAI, hasCredentials, limit } = options;
    
    let results = this.getAll();

    // Filtrar por trigger
    if (isTrigger !== undefined) {
      results = results.filter(node => 
        node.group?.includes('trigger') === isTrigger
      );
    }

    // Filtrar por AI
    if (isAI !== undefined) {
      const aiNodeSet = new Set(this.getAINodes().map(n => n.name));
      results = results.filter(node => 
        aiNodeSet.has(node.name) === isAI
      );
    }

    // Filtrar por credenciales
    if (hasCredentials !== undefined) {
      results = results.filter(node => 
        ((node.credentials?.length ?? 0) > 0) === hasCredentials
      );
    }

    // Filtrar por categoría
    if (category) {
      results = results.filter(node => 
        this.getNodeCategory(node) === category
      );
    }

    // Búsqueda por texto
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

    // Limitar resultados
    if (limit && limit > 0) {
      results = results.slice(0, limit);
    }

    return results;
  }

  /**
   * Determina la categoría de un nodo
   */
  getNodeCategory(node: INodeTypeDescription): NodeCategory {
    // Triggers
    if (node.group?.includes('trigger')) {
      return 'triggers';
    }

    // AI nodes
    const isAI = node.codex?.categories?.includes('AI') ||
                 node.name.includes('langchain');
    if (isAI) {
      return 'ai';
    }

    // Por categoría del codex
    const categories = node.codex?.categories || [];
    
    if (categories.includes('Communication')) return 'communication';
    if (categories.includes('Data')) return 'data';
    if (categories.includes('Development')) return 'development';
    if (categories.includes('Productivity')) return 'productivity';
    if (categories.includes('Flow')) return 'flow';

    // Por grupo
    if (node.group?.includes('transform')) return 'transform';
    if (node.group?.includes('output')) return 'actions';

    // Default
    return 'actions';
  }

  /**
   * Obtiene nodos agrupados por categoría para la paleta
   */
  getGroupedForPalette(): PaletteGroup[] {
    const groups: Record<NodeCategory, PaletteNode[]> = {
      triggers: [],
      actions: [],
      transform: [],
      ai: [],
      communication: [],
      data: [],
      productivity: [],
      development: [],
      flow: [],
      other: [],
    };

    for (const node of this.getAll()) {
      const category = this.getNodeCategory(node);
      groups[category].push(this.toPaletteNode(node, category));
    }

    const groupOrder: NodeCategory[] = [
      'triggers',
      'ai',
      'communication',
      'transform',
      'data',
      'productivity',
      'development',
      'flow',
      'actions',
      'other',
    ];

    const displayNames: Record<NodeCategory, string> = {
      triggers: '⚡ Triggers',
      actions: '🎯 Actions',
      transform: '🔄 Transform',
      ai: '🤖 AI / LangChain',
      communication: '💬 Communication',
      data: '📊 Data',
      productivity: '✅ Productivity',
      development: '💻 Development',
      flow: '🔀 Flow',
      other: '📦 Other',
    };

    return groupOrder
      .filter(cat => groups[cat].length > 0)
      .map(cat => ({
        name: cat,
        displayName: displayNames[cat],
        nodes: groups[cat],
      }));
  }

  private toPaletteNode(node: INodeTypeDescription, category: NodeCategory): PaletteNode {
    return {
      name: node.name,
      displayName: node.displayName,
      description: node.description,
      icon: typeof node.icon === 'string' ? node.icon : undefined,
      iconColor: node.iconColor,
      category,
      subcategory: node.codex?.subcategories?.[node.codex.categories?.[0] || '']?.[0],
      isTrigger: node.group?.includes('trigger') ?? false,
      isAI: this.getNodeCategory(node) === 'ai',
      tags: node.codex?.alias || [],
    };
  }

  // ============================================================================
  // ADAPTER METHODS
  // ============================================================================

  getCanvasNode(name: string, options?: NodeToCanvasOptions): CanvasNodeData | null {
    const node = this.getByName(name);
    if (!node) return null;
    return adaptNodeToCanvas(node, options);
  }

  getDragData(name: string): DragNodeData | null {
    const node = this.getByName(name);
    if (!node) return null;
    return adaptNodeToDragData(node, this.getNodeCategory(node));
  }

  getNodeDescription(name: string): INodeTypeDescription | null {
    return this.getByName(name) || null;
  }

  // ============================================================================
  // ESTADÍSTICAS
  // ============================================================================

  getStats(): {
    total: number;
    triggers: number;
    ai: number;
    withCredentials: number;
    appNodes: number;
    byCategory: Record<string, number>;
  } {
    const all = this.getAll();
    const byCategory: Record<string, number> = {};
    
    for (const node of all) {
      const cat = this.getNodeCategory(node);
      byCategory[cat] = (byCategory[cat] || 0) + 1;
    }

    return {
      total: all.length,
      triggers: this.getTriggers().length,
      ai: this.getAINodes().length,
      withCredentials: this.getNodesWithCredentials().length,
      appNodes: appNodes.length,
      byCategory,
    };
  }
}

// ============================================================================
// SINGLETON EXPORT
// ============================================================================

export const NodeRegistry = new NodeRegistryClass();
export { NodeRegistryClass };