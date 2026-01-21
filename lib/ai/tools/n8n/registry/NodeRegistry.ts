// lib/n8n/registry/NodeRegistry.ts
// Registry central de nodos n8n

import type { INodeTypeDescription } from '../types';
import { triggerNodes, actionNodes, transformNodes, aiNodes } from './definitions';
import {
  adaptNodeToCanvas,
  adaptNodeToDragData,
  type CanvasNodeData,
  type DragNodeData,
  type NodeToCanvasOptions,
} from '../adapters';

// ============================================================================
// TYPES
// ============================================================================

/**
 * Categorías de nodos para la paleta
 */
export type NodeCategory =
  | 'triggers'
  | 'actions'
  | 'transform'
  | 'ai'
  | 'communication'
  | 'data'
  | 'productivity'
  | 'development'
  | 'other';

/**
 * Nodo para mostrar en la paleta
 */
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

/**
 * Grupo de nodos en la paleta
 */
export interface PaletteGroup {
  name: string;
  displayName: string;
  nodes: PaletteNode[];
}

/**
 * Opciones de búsqueda
 */
export interface SearchOptions {
  query?: string;
  category?: NodeCategory;
  isTrigger?: boolean;
  isAI?: boolean;
  limit?: number;
}

// ============================================================================
// NODE REGISTRY CLASS
// ============================================================================

/**
 * Registry central de todos los nodos disponibles
 * Singleton que gestiona las definiciones de nodos
 */
class NodeRegistryClass {
  private nodes: Map<string, INodeTypeDescription> = new Map();
  private initialized = false;

  constructor() {
    this.initialize();
  }

  /**
   * Inicializa el registry cargando todas las definiciones
   */
  private initialize(): void {
    if (this.initialized) return;

    // Cargar todos los nodos
    const allNodes = [
      ...triggerNodes,
      ...actionNodes,
      ...transformNodes,
      ...aiNodes,
    ];

    // Indexar por nombre
    for (const node of allNodes) {
      this.nodes.set(node.name, node);
    }

    this.initialized = true;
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
      // Verificar si tiene inputs/outputs AI
      const inputs = Array.isArray(node.inputs) ? node.inputs : [];
      const outputs = Array.isArray(node.outputs) ? node.outputs : [];
      
      const hasAIInput = inputs.some(i => 
        typeof i === 'object' && i.type !== 'main'
      );
      const hasAIOutput = outputs.some(o => 
        typeof o === 'object' && o.type !== 'main'
      );
      
      // O verificar por categoría en codex
      const isAICategory = node.codex?.categories?.includes('AI');
      
      return hasAIInput || hasAIOutput || isAICategory;
    });
  }

  /**
   * Busca nodos por texto
   */
  search(options: SearchOptions = {}): INodeTypeDescription[] {
    const { query, category, isTrigger, isAI, limit } = options;
    
    let results = this.getAll();

    // Filtrar por trigger
    if (isTrigger !== undefined) {
      results = results.filter(node => 
        node.group?.includes('trigger') === isTrigger
      );
    }

    // Filtrar por AI
    if (isAI !== undefined) {
      const aiNodes = new Set(this.getAINodes().map(n => n.name));
      results = results.filter(node => 
        aiNodes.has(node.name) === isAI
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

    // Por grupo
    if (node.group?.includes('transform')) return 'transform';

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
      other: [],
    };

    for (const node of this.getAll()) {
      const category = this.getNodeCategory(node);
      groups[category].push(this.toPaletteNode(node, category));
    }

    // Convertir a array de grupos, filtrando vacíos
    const groupOrder: NodeCategory[] = [
      'triggers',
      'ai',
      'communication',
      'transform',
      'data',
      'productivity',
      'development',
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

  /**
   * Convierte un nodo a formato PaletteNode
   */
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
  // ADAPTER METHODS (conveniencia)
  // ============================================================================

  /**
   * Obtiene un nodo adaptado para el canvas
   */
  getCanvasNode(name: string, options?: NodeToCanvasOptions): CanvasNodeData | null {
    const node = this.getByName(name);
    if (!node) return null;
    return adaptNodeToCanvas(node, options);
  }

  /**
   * Obtiene datos de drag para un nodo
   */
  getDragData(name: string): DragNodeData | null {
    const node = this.getByName(name);
    if (!node) return null;
    return adaptNodeToDragData(node, this.getNodeCategory(node));
  }

  /**
   * Obtiene la descripción raw de un nodo (para el panel de propiedades)
   */
  getNodeDescription(name: string): INodeTypeDescription | null {
    return this.getByName(name) || null;
  }

  // ============================================================================
  // ESTADÍSTICAS
  // ============================================================================

  /**
   * Obtiene estadísticas del registry
   */
  getStats(): {
    total: number;
    triggers: number;
    ai: number;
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
      byCategory,
    };
  }
}

// ============================================================================
// SINGLETON EXPORT
// ============================================================================

/** Instancia singleton del registry */
export const NodeRegistry = new NodeRegistryClass();

// También exportar la clase por si se necesita extender
export { NodeRegistryClass };