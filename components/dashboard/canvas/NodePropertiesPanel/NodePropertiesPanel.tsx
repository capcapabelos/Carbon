// components/dashboard/canvas/NodePropertiesPanel/NodePropertiesPanel.tsx
// Panel de propiedades modular estilo n8n
// v2.2: Usando Portal para centrado correcto

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  X, 
  Settings, 
  ChevronDown, 
  ChevronRight, 
  Trash2,
  ExternalLink,
  Info,
  AlertCircle,
  Zap,
  Bot,
  Copy,
  Play,
  Check,
  GripVertical,
  Database,
  FileOutput,
  Cog,
} from 'lucide-react';
import type { Node } from 'reactflow';

// 🔥 Imports correctos del proyecto
import { NodeRegistry } from '@/lib/ai/tools/n8n';
import type { 
  INodeTypeDescription, 
  INodeProperties,
  TriggerPanelDefinition,
} from '@/lib/ai/tools/n8n/types';

// Sub-components
import { NodePanelHeader } from './components/NodePanelHeader';
import { TriggerPanel } from './components/TriggerPanel';
import { InputPanel, OutputPanel } from './components/InputPanel';
import { NodeSettings } from './components/NodeSettings';

import styles from './NodePropertiesPanel.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface NodePropertiesPanelV2Props {
  node: Node;
  onClose: () => void;
  onUpdateNode: (nodeId: string, data: Partial<any>) => void;
  onDeleteNode?: (nodeId: string) => void;
  onDuplicateNode?: (nodeId: string) => void;
  onExecuteNode?: (nodeId: string) => void;
  darkMode?: boolean;
  readOnly?: boolean;
  
  // Input/Output data for preview
  inputData?: any[];
  outputData?: any[];
  executionStatus?: 'idle' | 'running' | 'success' | 'error';
}

type ActiveTab = 'input' | 'settings' | 'output';

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export function NodePropertiesPanelV2({
  node,
  onClose,
  onUpdateNode,
  onDeleteNode,
  onDuplicateNode,
  onExecuteNode,
  darkMode = false,
  readOnly = false,
  inputData = [],
  outputData = [],
  executionStatus = 'idle',
}: NodePropertiesPanelV2Props) {
  // ============ State ============
  const [activeTab, setActiveTab] = useState<ActiveTab>('settings');
  const [isDragging, setIsDragging] = useState(false);
  const [mainPanelWidth, setMainPanelWidth] = useState(50); // percentage
  const modalRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  
  // ============ Node Definition ============
  const nodeDefinition = useMemo(() => {
    const nodeName = node.data?.nodeName;
    if (!nodeName) return null;
    return NodeRegistry.getByName(nodeName) || null;
  }, [node.data?.nodeName]);
  
  // ============ Computed ============
  const isTriggerNode = useMemo(() => {
    if (!nodeDefinition) return false;
    return nodeDefinition.group?.includes('trigger') ?? false;
  }, [nodeDefinition]);
  
  const isAINode = useMemo(() => {
    if (!nodeDefinition) return false;
    return NodeRegistry.getNodeCategory(nodeDefinition) === 'ai';
  }, [nodeDefinition]);
  
  const triggerPanelConfig = useMemo(() => {
    if (!nodeDefinition || !isTriggerNode) return null;
    // Retornar configuración básica de trigger panel
    const panel = nodeDefinition.triggerPanel;
    if (typeof panel === 'boolean') return panel ? {} : null;
    return panel || null;
  }, [nodeDefinition, isTriggerNode]);
  
  const showTriggerPanel = isTriggerNode && triggerPanelConfig !== null;
  const hasInputPanel = !isTriggerNode || showTriggerPanel;
  
  const parameters = node.data?.parameters || node.data?.params || {};
  
  // ============ Visible Properties ============
  const visibleProperties = useMemo(() => {
    if (!nodeDefinition || !nodeDefinition.properties) return [];
    
    // Filtrar propiedades visibles según displayOptions
    return nodeDefinition.properties.filter(prop => {
      const displayOptions = prop.displayOptions;
      if (!displayOptions) return true;
      
      // Check show conditions
      if (displayOptions.show) {
        for (const [key, conditions] of Object.entries(displayOptions.show)) {
          if (key.startsWith('@')) continue;
          const currentValue = parameters[key];
          const conditionsArray = conditions as any[];
          if (!conditionsArray?.some(c => currentValue === c)) return false;
        }
      }
      
      // Check hide conditions
      if (displayOptions.hide) {
        for (const [key, conditions] of Object.entries(displayOptions.hide)) {
          const currentValue = parameters[key];
          const conditionsArray = conditions as any[];
          if (conditionsArray?.some(c => currentValue === c)) return false;
        }
      }
      
      return true;
    });
  }, [nodeDefinition, parameters]);
  
  // ============ Handlers ============
  const handleParameterChange = useCallback((name: string, value: any) => {
    if (readOnly) return;
    onUpdateNode(node.id, { 
      parameters: { ...parameters, [name]: value },
      params: { ...parameters, [name]: value }, // Also update params for compatibility
    });
  }, [node.id, parameters, onUpdateNode, readOnly]);
  
  const handleExecute = useCallback(() => {
    onExecuteNode?.(node.id);
  }, [node.id, onExecuteNode]);
  
  const handleDelete = useCallback(() => {
    onDeleteNode?.(node.id);
    onClose();
  }, [node.id, onDeleteNode, onClose]);
  
  const handleDuplicate = useCallback(() => {
    onDuplicateNode?.(node.id);
  }, [node.id, onDuplicateNode]);
  
  // ============ Keyboard ============
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);
  
  // ============ Panel Resizing ============
  const handleDragStart = useCallback(() => {
    setIsDragging(true);
  }, []);
  
  const handleDrag = useCallback((e: React.MouseEvent) => {
    if (!isDragging || !containerRef.current) return;
    
    const rect = containerRef.current.getBoundingClientRect();
    const percentage = ((e.clientX - rect.left) / rect.width) * 100;
    setMainPanelWidth(Math.max(20, Math.min(80, percentage)));
  }, [isDragging]);
  
  const handleDragEnd = useCallback(() => {
    setIsDragging(false);
  }, []);
  
  // ============ Calculate Panel Widths ============
  const panelWidths = useMemo(() => {
    if (!hasInputPanel) {
      return { left: 0, main: 40, right: 60 };
    }
    
    const left = (100 - mainPanelWidth) / 2;
    const right = (100 - mainPanelWidth) / 2;
    
    return { left, main: mainPanelWidth, right };
  }, [mainPanelWidth, hasInputPanel]);

  // ============ Portal Target ============
  const [mounted, setMounted] = useState(false);
  
  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  // ============ Render ============
  const modalContent = (
    <div className={styles.portalContainer}>
      {/* Backdrop */}
      <motion.div
        className={styles.backdrop}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
      />
      
      {/* Modal */}
      <motion.div
        ref={modalRef}
        className={`${styles.dialog} ${darkMode ? styles.dark : ''}`}
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ type: 'spring', damping: 25, stiffness: 300 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div 
          ref={containerRef}
          className={styles.container}
          onMouseMove={isDragging ? handleDrag : undefined}
          onMouseUp={handleDragEnd}
          onMouseLeave={handleDragEnd}
        >
          {/* ============ HEADER ============ */}
          <NodePanelHeader
            node={node}
            nodeDefinition={nodeDefinition}
            isTrigger={isTriggerNode}
            isAI={isAINode}
            onClose={onClose}
            onRename={(name) => onUpdateNode(node.id, { label: name })}
            darkMode={darkMode}
          />
          
          {/* ============ MAIN CONTENT ============ */}
          <main className={styles.main}>
            {/* INPUT PANEL (Left) */}
            {hasInputPanel && (
              <div 
                className={`${styles.column} ${styles.dataColumn}`}
                style={{ width: `${panelWidths.left}%` }}
              >
                {showTriggerPanel ? (
                  <TriggerPanel
                    node={node}
                    nodeDefinition={nodeDefinition!}
                    triggerConfig={triggerPanelConfig!}
                    onExecute={handleExecute}
                    isRunning={executionStatus === 'running'}
                    darkMode={darkMode}
                  />
                ) : (
                  <InputPanel
                    data={inputData}
                    isRunning={executionStatus === 'running'}
                    darkMode={darkMode}
                  />
                )}
              </div>
            )}
            
            {/* SETTINGS PANEL (Center) */}
            <div 
              className={styles.column}
              style={{ width: `${panelWidths.main}%` }}
            >
              {/* Drag Handle */}
              {hasInputPanel && (
                <div 
                  className={styles.dragHandle}
                  onMouseDown={handleDragStart}
                >
                  <GripVertical size={14} />
                </div>
              )}
              
              <div className={styles.settingsWrapper}>
                <NodeSettings
                  node={node}
                  nodeDefinition={nodeDefinition}
                  properties={visibleProperties}
                  parameters={parameters}
                  onParameterChange={handleParameterChange}
                  onExecute={handleExecute}
                  onDelete={handleDelete}
                  onDuplicate={handleDuplicate}
                  isRunning={executionStatus === 'running'}
                  readOnly={readOnly}
                  darkMode={darkMode}
                />
              </div>
            </div>
            
            {/* OUTPUT PANEL (Right) */}
            <div 
              className={`${styles.column} ${styles.dataColumn}`}
              style={{ width: `${panelWidths.right}%` }}
            >
              <OutputPanel
                data={outputData}
                status={executionStatus}
                darkMode={darkMode}
              />
            </div>
          </main>
        </div>
      </motion.div>
    </div>
  );

  // 🔥 Usar Portal para renderizar en el body (evita problemas de transform/position)
  if (!mounted) return null;
  
  return createPortal(modalContent, document.body);
}

export default NodePropertiesPanelV2;