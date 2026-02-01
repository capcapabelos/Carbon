// components/dashboard/canvas/NodePropertiesPanel/NodePropertiesPanel.tsx
// Panel de propiedades modular estilo n8n
// v3.0: Con ejecución real de nodos y gestión de credenciales

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { GripVertical } from 'lucide-react';
import { toast } from 'sonner';
import type { Node } from 'reactflow';

// 🔥 Imports del sistema n8n
import { NodeRegistry } from '@/lib/ai/tools/n8n';
import type { 
  INodeTypeDescription, 
  INodeProperties,
  TriggerPanelDefinition,
} from '@/lib/ai/tools/n8n/types';

// 🔥 Hooks de ejecución y credenciales
import { useNodeExecution } from '@/hooks/useNodeExecution';
import { useCredentials } from '@/hooks/useCredentials';

// Sub-components (dentro de ./components/)
import { NodePanelHeader } from './components/NodePanelHeader';
import { TriggerPanel } from './components/TriggerPanel';
import { InputPanel, OutputPanel } from './components/InputPanel';
import { NodeSettings } from './components/NodeSettings';

import styles from './NodePropertiesPanel.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface NodePropertiesPanelProps {
  node: Node;
  onClose: () => void;
  onUpdateNode: (nodeId: string, data: Partial<any>) => void;
  onDeleteNode?: (nodeId: string) => void;
  onDuplicateNode?: (nodeId: string) => void;
  darkMode?: boolean;
  readOnly?: boolean;
  
  // 🔥 Input data from previous nodes (si está disponible)
  previousNodeOutput?: any[];
}

type ActiveTab = 'input' | 'settings' | 'output';

// ============================================================================
// HELPER: Extraer service type del nombre del nodo
// ============================================================================

function getServiceType(nodeName: string): string {
  const mapping: Record<string, string> = {
    'discord': 'discord',
    'slack': 'slack',
    'gmail': 'gmail',
    'notion': 'notion',
    'telegram': 'telegram',
    'stripe': 'stripe',
  };
  
  const lowerName = nodeName?.toLowerCase() || '';
  return mapping[lowerName] || mapping[nodeName] || lowerName;
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export function NodePropertiesPanel({
  node,
  onClose,
  onUpdateNode,
  onDeleteNode,
  onDuplicateNode,
  darkMode = false,
  readOnly = false,
  previousNodeOutput = [],
}: NodePropertiesPanelProps) {
  // ============ State ============
  const [activeTab, setActiveTab] = useState<ActiveTab>('settings');
  const [isDragging, setIsDragging] = useState(false);
  const [mainPanelWidth, setMainPanelWidth] = useState(50);
  const modalRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  
  // ============ Node Definition ============
  const nodeDefinition = useMemo((): INodeTypeDescription | null => {
    const possibleNames = [
      node.data?.nodeName,
      node.data?.type,
      node.type,
      node.data?.name,
    ].filter(Boolean);
    
    for (const name of possibleNames) {
      if (!name) continue;
      const definition = NodeRegistry.getByName(name);
      if (definition) return definition;
    }
    
    const searchName = possibleNames[0];
    if (searchName) {
      const bySearch = NodeRegistry.search({ query: searchName, limit: 1 });
      if (bySearch.length > 0) return bySearch[0];
    }
    
    return null;
  }, [node.data?.nodeName, node.data?.type, node.type, node.data?.name]);
  
  // ============ Service Type ============
  const serviceType = useMemo(() => {
    return nodeDefinition?.name ? getServiceType(nodeDefinition.name) : '';
  }, [nodeDefinition]);

  // ============ Hooks de Ejecución y Credenciales ============
  const { 
    state: executionState, 
    execute, 
    reset: resetExecution,
    isExecuting 
  } = useNodeExecution();

  const { 
    hasCredentialsFor, 
    fetchCredentials 
  } = useCredentials({ 
    serviceType,
    autoFetch: !!serviceType,
  });

  // ============ Computed ============
  const isTriggerNode = useMemo(() => {
    if (!nodeDefinition) return false;
    return nodeDefinition.group?.includes('trigger') ?? false;
  }, [nodeDefinition]);
  
  const isAINode = useMemo(() => {
    if (!nodeDefinition) return false;
    return NodeRegistry.getNodeCategory(nodeDefinition) === 'ai';
  }, [nodeDefinition]);
  
  const triggerPanelConfig = useMemo((): TriggerPanelDefinition | Record<string, any> | null => {
    if (!nodeDefinition || !isTriggerNode) return null;
    const panel = nodeDefinition.triggerPanel;
    if (typeof panel === 'boolean') return panel ? {} : null;
    return panel || null;
  }, [nodeDefinition, isTriggerNode]);
  
  const showTriggerPanel = isTriggerNode && triggerPanelConfig !== null;
  const hasInputPanel = !isTriggerNode || showTriggerPanel;
  
  const parameters = useMemo(() => {
    return node.data?.parameters || node.data?.params || {};
  }, [node.data?.parameters, node.data?.params]);

  // 🔥 Crear mapa de valores default de las propiedades
  const defaultValues = useMemo(() => {
    if (!nodeDefinition?.properties) return {};
    
    const defaults: Record<string, any> = {};
    nodeDefinition.properties.forEach(prop => {
      if (prop.default !== undefined) {
        defaults[prop.name] = prop.default;
      }
    });
    return defaults;
  }, [nodeDefinition]);

  // 🔥 Parámetros efectivos (con defaults)
  const effectiveParameters = useMemo(() => {
    return { ...defaultValues, ...parameters };
  }, [defaultValues, parameters]);

  // 🔥 ¿Necesita credenciales?
  const needsCredentials = (nodeDefinition?.credentials?.length || 0) > 0;
  const hasCredentials = hasCredentialsFor(serviceType);
  
  // ============ Visible Properties ============
  const visibleProperties = useMemo((): INodeProperties[] => {
    if (!nodeDefinition || !nodeDefinition.properties) return [];
    
    console.log('[visibleProperties] effectiveParameters:', effectiveParameters);
    
    return nodeDefinition.properties.filter(prop => {
      const displayOptions = prop.displayOptions;
      if (!displayOptions) return true;
      
      // 🔥 Evaluar condiciones "show"
      if (displayOptions.show) {
        for (const [key, conditions] of Object.entries(displayOptions.show)) {
          if (key.startsWith('@')) continue;
          
          // Usar valor efectivo (con default)
          const currentValue = effectiveParameters[key];
          const conditionsArray = conditions as any[];
          
          // Si no hay valor y hay condiciones, no mostrar
          if (currentValue === undefined && conditionsArray?.length > 0) {
            console.log(`[visibleProperties] ${prop.name}: HIDE (no value for ${key})`);
            return false;
          }
          
          // Si el valor actual no está en las condiciones, no mostrar
          if (!conditionsArray?.some(c => currentValue === c)) {
            console.log(`[visibleProperties] ${prop.name}: HIDE (${key}=${currentValue} not in [${conditionsArray}])`);
            return false;
          }
        }
      }
      
      // 🔥 Evaluar condiciones "hide"
      if (displayOptions.hide) {
        for (const [key, conditions] of Object.entries(displayOptions.hide)) {
          const currentValue = effectiveParameters[key];
          const conditionsArray = conditions as any[];
          
          if (conditionsArray?.some(c => currentValue === c)) {
            console.log(`[visibleProperties] ${prop.name}: HIDE (${key}=${currentValue} matches hide)`);
            return false;
          }
        }
      }
      
      console.log(`[visibleProperties] ${prop.name}: SHOW`);
      return true;
    });
  }, [nodeDefinition, effectiveParameters]);
  
  // ============ Handlers ============
  const handleParameterChange = useCallback((name: string, value: any) => {
    if (readOnly) return;
    const newParams = { ...effectiveParameters, [name]: value };
    onUpdateNode(node.id, { 
      parameters: newParams,
      params: newParams,
    });
  }, [node.id, effectiveParameters, onUpdateNode, readOnly]);
  
  // 🔥 EXECUTE NODE - Conectado al hook useNodeExecution
  const handleExecute = useCallback(async () => {
    // Verificar credenciales primero
    if (needsCredentials && !hasCredentials) {
      toast.error('Credentials required', {
        description: 'Please configure your credentials before testing.',
      });
      return;
    }

    // Ejecutar el nodo
    const result = await execute(node, previousNodeOutput);
    
    if (result.success) {
      toast.success('Execution successful!', {
        description: `Completed in ${result.executionTime}ms`,
      });
    } else {
      toast.error('Execution failed', {
        description: result.error || 'An error occurred',
      });
    }
  }, [node, previousNodeOutput, execute, needsCredentials, hasCredentials]);
  
  const handleDelete = useCallback(() => {
    onDeleteNode?.(node.id);
    onClose();
  }, [node.id, onDeleteNode, onClose]);
  
  const handleDuplicate = useCallback(() => {
    onDuplicateNode?.(node.id);
  }, [node.id, onDuplicateNode]);

  // 🔥 Callback cuando se guardan credenciales
  const handleCredentialsSaved = useCallback(() => {
    fetchCredentials(serviceType);
    toast.success('Credentials saved!', {
      description: 'You can now test this node.',
    });
  }, [fetchCredentials, serviceType]);
  
  // ============ Keyboard ============
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  // Reset execution state when node changes
  useEffect(() => {
    resetExecution();
  }, [node.id, resetExecution]);
  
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
                    isRunning={isExecuting}
                    darkMode={darkMode}
                  />
                ) : (
                  <InputPanel
                    data={executionState.inputData.length > 0 
                      ? executionState.inputData 
                      : previousNodeOutput}
                    isRunning={false}  // 🔥 Input NO muestra loading durante ejecución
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
                  parameters={effectiveParameters}
                  onParameterChange={handleParameterChange}
                  onExecute={handleExecute}
                  onDelete={handleDelete}
                  onDuplicate={handleDuplicate}
                  isRunning={isExecuting}
                  readOnly={readOnly}
                  darkMode={darkMode}
                  hasCredentials={hasCredentials}
                  onCredentialsSaved={handleCredentialsSaved}
                />
              </div>
            </div>
            
            {/* OUTPUT PANEL (Right) */}
            <div 
              className={`${styles.column} ${styles.dataColumn}`}
              style={{ width: `${panelWidths.right}%` }}
            >
              <OutputPanel
                data={executionState.outputData}
                status={executionState.status}
                error={executionState.result?.error}
                darkMode={darkMode}
              />
            </div>
          </main>
        </div>
      </motion.div>
    </div>
  );

  // 🔥 Usar Portal para renderizar en el body
  if (!mounted) return null;
  
  return createPortal(modalContent, document.body);
}

// 🔥 IMPORTANTE: Export default para que funcione la importación
export default NodePropertiesPanel; 