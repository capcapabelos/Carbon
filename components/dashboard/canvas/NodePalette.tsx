// components/dashboard/canvas/NodePalette.tsx
// Paleta de nodos con funcionalidad de Drag & Drop - ACTUALIZADO para usar NodeRegistry real

'use client';

import { Search, Zap, ChevronRight, GripVertical, Bot } from 'lucide-react';
import { useState, useMemo, useCallback, useRef } from 'react';
import { NodeRegistry, type PaletteNode, type PaletteGroup } from '@/lib/ai/tools/n8n';
import { adaptIcon } from '@/lib/ai/tools/n8n/adapters';
import { DRAG_EVENT_DATA_KEY } from './constants';
import styles from './NodePalette.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface NodeData {
  name: string;
  displayName: string;
  description: string;
  icon?: React.ReactNode;
  category?: string;
  trigger?: boolean;
  isAI?: boolean;
  inputs?: any[];
  outputs?: any[];
}

interface NodePaletteProps {
  onAddNode: (nodeData: NodeData) => void;
  darkMode: boolean;
}

// ============================================================================
// HELPER: Convertir PaletteNode a NodeData para drag/click
// ============================================================================

function paletteNodeToNodeData(node: PaletteNode): NodeData {
  // Obtener la descripción completa del registry para inputs/outputs
  const fullDescription = NodeRegistry.getByName(node.name);
  const canvasData = fullDescription 
    ? NodeRegistry.getCanvasNode(node.name)
    : null;

  return {
    name: node.name,
    displayName: node.displayName,
    description: node.description,
    icon: node.icon,
    category: node.category,
    trigger: node.isTrigger,
    isAI: node.isAI,
    inputs: canvasData?.inputs || [],
    outputs: canvasData?.outputs || [],
  };
}

// ============================================================================
// HELPER: Preparar datos para drag
// ============================================================================

function getNodeDragData(nodeData: NodeData) {
  return {
    nodes: [{
      type: nodeData.name,
      name: nodeData.displayName,
      displayName: nodeData.displayName,
      description: nodeData.description,
      icon: nodeData.icon ? String(nodeData.icon) : undefined,
      trigger: nodeData.trigger,
      isAI: nodeData.isAI,
      inputs: nodeData.inputs,
      outputs: nodeData.outputs,
      category: nodeData.category,
    }],
    connections: [],
  };
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function NodePalette({ onAddNode, darkMode }: NodePaletteProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    new Set(['triggers', 'ai']) // Expandir triggers y AI por defecto
  );
  const [draggingNode, setDraggingNode] = useState<string | null>(null);
  
  // Ref para el elemento de drag ghost
  const dragGhostRef = useRef<HTMLDivElement>(null);
  
  // Obtener nodos agrupados del registry
  const paletteGroups = useMemo(() => NodeRegistry.getGroupedForPalette(), []);
  
  // Stats para mostrar el total
  const stats = useMemo(() => NodeRegistry.getStats(), []);

  // Filtrar por búsqueda
  const filteredGroups = useMemo(() => {
    if (!searchTerm.trim()) return paletteGroups;
    
    const query = searchTerm.toLowerCase().trim();
    
    return paletteGroups
      .map(group => ({
        ...group,
        nodes: group.nodes.filter(node =>
          node.displayName.toLowerCase().includes(query) ||
          node.description.toLowerCase().includes(query) ||
          node.tags.some(tag => tag.toLowerCase().includes(query))
        ),
      }))
      .filter(group => group.nodes.length > 0);
  }, [paletteGroups, searchTerm]);

  // ============ Handlers ============
  
  const toggleCategory = useCallback((category: string) => {
    setExpandedCategories(prev => {
      const next = new Set(prev);
      if (next.has(category)) {
        next.delete(category);
      } else {
        next.add(category);
      }
      return next;
    });
  }, []);

  // Handler para inicio de drag
  const handleDragStart = useCallback((event: React.DragEvent, paletteNode: PaletteNode) => {
    console.log('🎯 Drag start:', paletteNode.displayName);
    
    const nodeData = paletteNodeToNodeData(paletteNode);
    const dragData = getNodeDragData(nodeData);
    
    // Establecer datos en múltiples formatos para compatibilidad
    event.dataTransfer.setData(DRAG_EVENT_DATA_KEY, JSON.stringify(dragData));
    event.dataTransfer.setData('text/plain', JSON.stringify(dragData));
    
    // Configurar el efecto de arrastre
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.dropEffect = 'copy';
    
    // Crear imagen de arrastre personalizada
    if (dragGhostRef.current) {
      const ghostLabel = dragGhostRef.current.querySelector('.ghost-label');
      
      if (ghostLabel) {
        ghostLabel.textContent = paletteNode.displayName;
      }
      
      // Hacer visible temporalmente para setDragImage
      dragGhostRef.current.style.display = 'flex';
      event.dataTransfer.setDragImage(dragGhostRef.current, 50, 25);
      
      // Ocultar después de un frame
      requestAnimationFrame(() => {
        if (dragGhostRef.current) {
          dragGhostRef.current.style.display = 'none';
        }
      });
    }
    
    setDraggingNode(paletteNode.name);
  }, []);

  // Handler para fin de drag
  const handleDragEnd = useCallback(() => {
    console.log('🎯 Drag end');
    setDraggingNode(null);
  }, []);

  // Click para añadir (alternativa a drag)
  const handleNodeClick = useCallback((paletteNode: PaletteNode) => {
    console.log('🖱️ Node clicked:', paletteNode.displayName);
    const nodeData = paletteNodeToNodeData(paletteNode);
    onAddNode(nodeData);
  }, [onAddNode]);

  // Renderizar icono del nodo
  const renderNodeIcon = useCallback((node: PaletteNode) => {
    // Usar el adaptador de iconos
    const icon = adaptIcon(
      node.icon as any,
      node.name,
      node.iconColor as any,
      { size: 18 }
    );
    
    return icon || <Zap size={18} />;
  }, []);

  // ============ Render ============
  
  return (
    <div className={`${styles.palette} ${darkMode ? styles.dark : ''}`}>
      
      {/* Header */}
      <div className={styles.header}>
        <h3 className={styles.title}>Nodes</h3>
        <span className={styles.badge}>{stats.total}</span>
      </div>

      {/* Search */}
      <div className={styles.searchWrapper}>
        <Search size={16} className={styles.searchIcon} />
        <input
          type="text"
          placeholder="Search nodes..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className={styles.searchInput}
        />
      </div>

      {/* Drag hint */}
      <div className={styles.dragHint}>
        <GripVertical size={12} />
        <span>Drag nodes to canvas or click to add</span>
      </div>

      {/* Node List by Category */}
      <div className={styles.nodeList}>
        {filteredGroups.map((group) => (
          <div key={group.name} className={styles.category}>
            
            {/* Category Header */}
            <button
              onClick={() => toggleCategory(group.name)}
              className={styles.categoryHeader}
            >
              <ChevronRight 
                size={16} 
                className={`${styles.chevron} ${expandedCategories.has(group.name) ? styles.expanded : ''}`}
              />
              <span className={styles.categoryLabel}>
                {group.displayName}
              </span>
              <span className={styles.categoryCount}>{group.nodes.length}</span>
            </button>

            {/* Nodes in Category */}
            {expandedCategories.has(group.name) && (
              <div className={styles.categoryNodes}>
                {group.nodes.map((node) => (
                  <div
                    key={node.name}
                    draggable
                    onDragStart={(e) => handleDragStart(e, node)}
                    onDragEnd={handleDragEnd}
                    onClick={() => handleNodeClick(node)}
                    className={`${styles.nodeItem} ${draggingNode === node.name ? styles.dragging : ''}`}
                  >
                    {/* Drag handle indicator */}
                    <div className={styles.dragHandle}>
                      <GripVertical size={12} />
                    </div>
                    
                    <div className={styles.nodeItemIcon}>
                      {renderNodeIcon(node)}
                    </div>
                    <div className={styles.nodeItemContent}>
                      <div className={styles.nodeItemName}>
                        {node.displayName}
                      </div>
                      <div className={styles.nodeItemDescription}>
                        {node.description}
                      </div>
                    </div>
                    
                    {/* Badges */}
                    <div className={styles.nodeBadges}>
                      {/* Trigger badge */}
                      {node.isTrigger && (
                        <span className={styles.triggerBadge} title="Trigger node">
                          <Zap size={10} />
                        </span>
                      )}
                      {/* AI badge */}
                      {node.isAI && (
                        <span className={styles.aiBadge} title="AI / LangChain node">
                          <Bot size={10} />
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Empty State */}
      {filteredGroups.length === 0 && (
        <div className={styles.emptyState}>
          <Zap size={32} />
          <p>No nodes found</p>
          <span className={styles.emptyHint}>Try a different search term</span>
        </div>
      )}

      {/* Drag Ghost Element (hidden, used for drag image) */}
      <div 
        ref={dragGhostRef}
        className={styles.dragGhost}
        style={{ display: 'none' }}
      >
        <div className="ghost-icon">
          <Zap size={20} />
        </div>
        <span className="ghost-label">Node</span>
      </div>
    </div>
  );
}