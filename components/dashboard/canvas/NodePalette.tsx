// components/dashboard/canvas/NodePalette.tsx
// Paleta de nodos con funcionalidad de Drag & Drop - ACTUALIZADO con sección de Workflows

'use client';

import { 
  Search, 
  Zap, 
  ChevronRight, 
  GripVertical, 
  Bot, 
  Workflow,
  Loader2,
  Inbox,
  RefreshCw
} from 'lucide-react';
import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { useUser } from "@clerk/nextjs";
import { createClient } from '@supabase/supabase-js';
import { NodeRegistry, type PaletteNode, type PaletteGroup } from '@/lib/ai/tools/n8n';
import { adaptIcon } from '@/lib/ai/tools/n8n/adapters';
import { DRAG_EVENT_DATA_KEY } from './constants';
import WorkflowPaletteItem, { 
  type WorkflowData, 
  getWorkflowDragData 
} from './WorkflowPaletteItem';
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
  onAddWorkflow?: (workflowData: any) => void;
  darkMode: boolean;
}

// ============================================================================
// HELPER: Convertir PaletteNode a NodeData para drag/click
// ============================================================================

function paletteNodeToNodeData(node: PaletteNode): NodeData {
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
// HELPER: Preparar datos para drag de nodo
// ============================================================================

function getNodeDragData(nodeData: NodeData) {
  return {
    type: 'node',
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

export default function NodePalette({ onAddNode, onAddWorkflow, darkMode }: NodePaletteProps) {
  const { user } = useUser();
  
  // ========== State ==========
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState<'nodes' | 'workflows'>('nodes');
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    new Set(['triggers', 'ai'])
  );
  const [draggingNode, setDraggingNode] = useState<string | null>(null);
  const [draggingWorkflow, setDraggingWorkflow] = useState<string | null>(null);
  
  // Workflows state
  const [workflows, setWorkflows] = useState<WorkflowData[]>([]);
  const [workflowsLoading, setWorkflowsLoading] = useState(false);
  const [workflowsError, setWorkflowsError] = useState<string | null>(null);
  
  // Refs
  const dragGhostRef = useRef<HTMLDivElement>(null);
  
  // Supabase client
  const supabase = useMemo(() => createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  ), []);
  
  // ========== Node Data ==========
  const paletteGroups = useMemo(() => NodeRegistry.getGroupedForPalette(), []);
  const stats = useMemo(() => NodeRegistry.getStats(), []);

  // Filtrar nodos por búsqueda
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

  // Filtrar workflows por búsqueda
  const filteredWorkflows = useMemo(() => {
    if (!searchTerm.trim()) return workflows;
    
    const query = searchTerm.toLowerCase().trim();
    
    return workflows.filter(wf => {
      const title = wf.title || wf.name || '';
      const description = wf.description || wf.reasoning || '';
      return title.toLowerCase().includes(query) || 
             description.toLowerCase().includes(query);
    });
  }, [workflows, searchTerm]);

  // ========== Fetch Workflows ==========
  const fetchWorkflows = useCallback(async () => {
    if (!user) return;
    
    try {
      setWorkflowsLoading(true);
      setWorkflowsError(null);
      
      const { data, error } = await supabase
        .from('proposed_workflows')
        .select('*')
        .eq('user_id', user.id)
        .neq('status', 'completed')
        .neq('status', 'failed')
        .order('created_at', { ascending: false })
        .limit(20);

      if (error) throw error;
      setWorkflows(data || []);
    } catch (err: any) {
      console.error("Error fetching workflows for palette", err);
      setWorkflowsError("Error loading workflows");
    } finally {
      setWorkflowsLoading(false);
    }
  }, [user, supabase]);

  // Cargar workflows cuando cambia a la tab de workflows
  useEffect(() => {
    if (activeTab === 'workflows' && workflows.length === 0 && !workflowsLoading) {
      fetchWorkflows();
    }
  }, [activeTab, workflows.length, workflowsLoading, fetchWorkflows]);

  // Suscripción a cambios en tiempo real
  useEffect(() => {
    if (!user) return;

    const channel = supabase
      .channel(`palette-workflows-${user.id}`)
      .on('postgres_changes', 
        { 
          event: '*', 
          schema: 'public', 
          table: 'proposed_workflows', 
          filter: `user_id=eq.${user.id}` 
        }, 
        () => {
          if (activeTab === 'workflows') {
            fetchWorkflows();
          }
        }
      )
      .subscribe();

    return () => { 
      supabase.removeChannel(channel); 
    };
  }, [user, supabase, activeTab, fetchWorkflows]);

  // ========== Handlers ==========
  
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

  // Handler para inicio de drag de nodo
  const handleNodeDragStart = useCallback((event: React.DragEvent, paletteNode: PaletteNode) => {
    console.log('🎯 Node drag start:', paletteNode.displayName);
    
    const nodeData = paletteNodeToNodeData(paletteNode);
    const dragData = getNodeDragData(nodeData);
    
    event.dataTransfer.setData(DRAG_EVENT_DATA_KEY, JSON.stringify(dragData));
    event.dataTransfer.setData('text/plain', JSON.stringify(dragData));
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.dropEffect = 'copy';
    
    // Crear imagen de arrastre personalizada
    if (dragGhostRef.current) {
      const ghostLabel = dragGhostRef.current.querySelector('.ghost-label');
      const ghostIcon = dragGhostRef.current.querySelector('.ghost-icon');
      
      if (ghostLabel) {
        ghostLabel.textContent = paletteNode.displayName;
      }
      if (ghostIcon) {
        ghostIcon.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
      }
      
      dragGhostRef.current.style.display = 'flex';
      event.dataTransfer.setDragImage(dragGhostRef.current, 50, 25);
      
      requestAnimationFrame(() => {
        if (dragGhostRef.current) {
          dragGhostRef.current.style.display = 'none';
        }
      });
    }
    
    setDraggingNode(paletteNode.name);
  }, []);

  // Handler para inicio de drag de workflow
  const handleWorkflowDragStart = useCallback((event: React.DragEvent, workflow: WorkflowData) => {
    console.log('🎯 Workflow drag start:', workflow.title || workflow.name);
    
    const dragData = getWorkflowDragData(workflow);
    
    event.dataTransfer.setData(DRAG_EVENT_DATA_KEY, JSON.stringify(dragData));
    event.dataTransfer.setData('text/plain', JSON.stringify(dragData));
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.dropEffect = 'copy';
    
    // Crear imagen de arrastre personalizada para workflow
    if (dragGhostRef.current) {
      const ghostLabel = dragGhostRef.current.querySelector('.ghost-label');
      const ghostIcon = dragGhostRef.current.querySelector('.ghost-icon');
      
      if (ghostLabel) {
        ghostLabel.textContent = workflow.title || workflow.name || 'Workflow';
      }
      if (ghostIcon) {
        ghostIcon.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/></svg>';
      }
      
      dragGhostRef.current.style.display = 'flex';
      dragGhostRef.current.classList.add(styles.workflowGhost);
      event.dataTransfer.setDragImage(dragGhostRef.current, 50, 25);
      
      requestAnimationFrame(() => {
        if (dragGhostRef.current) {
          dragGhostRef.current.style.display = 'none';
          dragGhostRef.current.classList.remove(styles.workflowGhost);
        }
      });
    }
    
    setDraggingWorkflow(workflow.id);
  }, []);

  // Handler para fin de drag
  const handleDragEnd = useCallback(() => {
    console.log('🎯 Drag end');
    setDraggingNode(null);
    setDraggingWorkflow(null);
  }, []);

  // Click para añadir nodo
  const handleNodeClick = useCallback((paletteNode: PaletteNode) => {
    console.log('🖱️ Node clicked:', paletteNode.displayName);
    const nodeData = paletteNodeToNodeData(paletteNode);
    onAddNode(nodeData);
  }, [onAddNode]);

  // Click para añadir workflow
  const handleWorkflowClick = useCallback((workflow: WorkflowData) => {
    console.log('🖱️ Workflow clicked:', workflow.title || workflow.name);
    if (onAddWorkflow) {
      const dragData = getWorkflowDragData(workflow);
      onAddWorkflow(dragData);
    }
  }, [onAddWorkflow]);

  // Renderizar icono del nodo
  const renderNodeIcon = useCallback((node: PaletteNode) => {
    const icon = adaptIcon(
      node.icon as any,
      node.name,
      node.iconColor as any,
      { size: 18 }
    );
    
    return icon || <Zap size={18} />;
  }, []);

  // ========== Render ==========
  
  return (
    <div className={`${styles.palette} ${darkMode ? styles.dark : ''}`}>
      
      {/* Header */}
      <div className={styles.header}>
        <h3 className={styles.title}>
          {activeTab === 'nodes' ? 'Nodes' : 'Workflows'}
        </h3>
        <span className={styles.badge}>
          {activeTab === 'nodes' ? stats.total : workflows.length}
        </span>
      </div>

      {/* Tabs */}
      <div className={styles.tabsContainer}>
        <button
          className={`${styles.tab} ${activeTab === 'nodes' ? styles.activeTab : ''}`}
          onClick={() => setActiveTab('nodes')}
        >
          <Zap size={14} />
          <span>Nodes</span>
        </button>
        <button
          className={`${styles.tab} ${activeTab === 'workflows' ? styles.activeTab : ''}`}
          onClick={() => setActiveTab('workflows')}
        >
          <Workflow size={14} />
          <span>Workflows</span>
          {workflows.length > 0 && (
            <span className={styles.tabBadge}>{workflows.length}</span>
          )}
        </button>
      </div>

      {/* Search */}
      <div className={styles.searchWrapper}>
        <Search size={16} className={styles.searchIcon} />
        <input
          type="text"
          placeholder={activeTab === 'nodes' ? "Search nodes..." : "Search workflows..."}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className={styles.searchInput}
        />
      </div>

      {/* Drag hint */}
      <div className={styles.dragHint}>
        <GripVertical size={12} />
        <span>
          {activeTab === 'nodes' 
            ? 'Drag nodes to canvas or click to add' 
            : 'Drag workflows to canvas to deploy'}
        </span>
      </div>

      {/* Content based on active tab */}
      {activeTab === 'nodes' ? (
        /* ========== NODES TAB ========== */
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
                      onDragStart={(e) => handleNodeDragStart(e, node)}
                      onDragEnd={handleDragEnd}
                      onClick={() => handleNodeClick(node)}
                      className={`${styles.nodeItem} ${draggingNode === node.name ? styles.dragging : ''}`}
                    >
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
                      
                      <div className={styles.nodeBadges}>
                        {node.isTrigger && (
                          <span className={styles.triggerBadge} title="Trigger node">
                            <Zap size={10} />
                          </span>
                        )}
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

          {/* Empty State for Nodes */}
          {filteredGroups.length === 0 && (
            <div className={styles.emptyState}>
              <Zap size={32} />
              <p>No nodes found</p>
              <span className={styles.emptyHint}>Try a different search term</span>
            </div>
          )}
        </div>
      ) : (
        /* ========== WORKFLOWS TAB ========== */
        <div className={styles.workflowList}>
          {/* Refresh button */}
          <div className={styles.workflowActions}>
            <button 
              className={styles.refreshBtn}
              onClick={fetchWorkflows}
              disabled={workflowsLoading}
            >
              <RefreshCw size={14} className={workflowsLoading ? styles.spinning : ''} />
              <span>Refresh</span>
            </button>
          </div>

          {/* Loading State */}
          {workflowsLoading && workflows.length === 0 && (
            <div className={styles.loadingState}>
              <Loader2 size={24} className={styles.spinner} />
              <span>Loading workflows...</span>
            </div>
          )}

          {/* Error State */}
          {workflowsError && (
            <div className={styles.errorState}>
              <span>⚠️ {workflowsError}</span>
              <button onClick={fetchWorkflows}>Retry</button>
            </div>
          )}

          {/* Workflows List */}
          {!workflowsLoading && !workflowsError && filteredWorkflows.length > 0 && (
            <div className={styles.workflowItems}>
              {filteredWorkflows.map((workflow) => (
                <WorkflowPaletteItem
                  key={workflow.id}
                  workflow={workflow}
                  isDragging={draggingWorkflow === workflow.id}
                  onDragStart={handleWorkflowDragStart}
                  onDragEnd={handleDragEnd}
                  onClick={handleWorkflowClick}
                />
              ))}
            </div>
          )}

          {/* Empty State for Workflows */}
          {!workflowsLoading && !workflowsError && filteredWorkflows.length === 0 && (
            <div className={styles.emptyState}>
              <Inbox size={32} />
              <p>
                {workflows.length > 0 
                  ? 'No workflows match your search' 
                  : 'No pending workflows'}
              </p>
              <span className={styles.emptyHint}>
                {workflows.length > 0 
                  ? 'Try a different search term'
                  : 'Workflows will appear here when available'}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Drag Ghost Element */}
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