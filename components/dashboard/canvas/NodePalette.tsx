// components/dashboard/canvas/NodePalette.tsx
// Paleta de nodos con funcionalidad de Drag & Drop

'use client';

import { Search, Zap, ChevronRight, GripVertical } from 'lucide-react';
import { useState, useMemo, useCallback, useRef } from 'react';
import { getAvailableNodes } from '@/lib/ai/tools/n8n/nodeRegistry';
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
  inputs?: any[];
  outputs?: any[];
}

interface NodePaletteProps {
  onAddNode: (nodeData: NodeData) => void;
  darkMode: boolean;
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
    new Set(['popular'])
  );
  const [draggingNode, setDraggingNode] = useState<string | null>(null);
  
  // Ref para el elemento de drag ghost
  const dragGhostRef = useRef<HTMLDivElement>(null);
  
  const availableNodes = useMemo(() => getAvailableNodes(), []);

  // Agrupar nodos por categoría
  const nodesByCategory = useMemo(() => {
    const grouped: Record<string, NodeData[]> = {};
    
    availableNodes.forEach(node => {
      const category = node.category || 'other';
      if (!grouped[category]) {
        grouped[category] = [];
      }
      grouped[category].push(node);
    });
    
    return grouped;
  }, [availableNodes]);

  // Filtrar por búsqueda
  const filteredCategories = useMemo(() => {
    if (!searchTerm) return nodesByCategory;
    
    const filtered: Record<string, NodeData[]> = {};
    
    Object.entries(nodesByCategory).forEach(([category, nodes]) => {
      const matchingNodes = nodes.filter(node =>
        node.displayName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        node.description.toLowerCase().includes(searchTerm.toLowerCase())
      );
      
      if (matchingNodes.length > 0) {
        filtered[category] = matchingNodes;
      }
    });
    
    return filtered;
  }, [nodesByCategory, searchTerm]);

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
  const handleDragStart = useCallback((event: React.DragEvent, nodeData: NodeData) => {
    console.log('🎯 Drag start:', nodeData.displayName);
    
    // Configurar los datos de arrastre
    const dragData = getNodeDragData(nodeData);
    
    // Establecer datos en múltiples formatos para compatibilidad
    event.dataTransfer.setData(DRAG_EVENT_DATA_KEY, JSON.stringify(dragData));
    event.dataTransfer.setData('text/plain', JSON.stringify(dragData));
    
    // Configurar el efecto de arrastre
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.dropEffect = 'copy';
    
    // Crear imagen de arrastre personalizada
    if (dragGhostRef.current) {
      // Actualizar el contenido del ghost
      const ghostIcon = dragGhostRef.current.querySelector('.ghost-icon');
      const ghostLabel = dragGhostRef.current.querySelector('.ghost-label');
      
      if (ghostLabel) {
        ghostLabel.textContent = nodeData.displayName;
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
    
    setDraggingNode(nodeData.name);
  }, []);

  // Handler para fin de drag
  const handleDragEnd = useCallback(() => {
    console.log('🎯 Drag end');
    setDraggingNode(null);
  }, []);

  // Click para añadir (alternativa a drag)
  const handleNodeClick = useCallback((nodeData: NodeData) => {
    console.log('🖱️ Node clicked:', nodeData.displayName);
    onAddNode(nodeData);
  }, [onAddNode]);

  // ============ Labels ============
  
  const categoryLabels: Record<string, string> = {
    popular: '⭐ Popular',
    communication: '💬 Communication',
    productivity: '✅ Productivity',
    marketing: '📢 Marketing',
    data: '📊 Data',
    other: '🔧 Other'
  };

  // ============ Render ============
  
  return (
    <div className={`${styles.palette} ${darkMode ? styles.dark : ''}`}>
      
      {/* Header */}
      <div className={styles.header}>
        <h3 className={styles.title}>Nodes</h3>
        <span className={styles.badge}>{availableNodes.length}</span>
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
        {Object.entries(filteredCategories).map(([category, nodes]) => (
          <div key={category} className={styles.category}>
            
            {/* Category Header */}
            <button
              onClick={() => toggleCategory(category)}
              className={styles.categoryHeader}
            >
              <ChevronRight 
                size={16} 
                className={`${styles.chevron} ${expandedCategories.has(category) ? styles.expanded : ''}`}
              />
              <span className={styles.categoryLabel}>
                {categoryLabels[category] || category}
              </span>
              <span className={styles.categoryCount}>{nodes.length}</span>
            </button>

            {/* Nodes in Category */}
            {expandedCategories.has(category) && (
              <div className={styles.categoryNodes}>
                {nodes.map((node) => (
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
                      {node.icon || <Zap size={18} />}
                    </div>
                    <div className={styles.nodeItemContent}>
                      <div className={styles.nodeItemName}>
                        {node.displayName}
                      </div>
                      <div className={styles.nodeItemDescription}>
                        {node.description}
                      </div>
                    </div>
                    
                    {/* Trigger badge */}
                    {node.trigger && (
                      <span className={styles.triggerBadge}>
                        <Zap size={10} />
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Empty State */}
      {Object.keys(filteredCategories).length === 0 && (
        <div className={styles.emptyState}>
          <Zap size={32} />
          <p>No nodes found</p>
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