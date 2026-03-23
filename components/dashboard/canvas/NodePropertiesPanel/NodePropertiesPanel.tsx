// components/dashboard/canvas/NodePropertiesPanel/NodePropertiesPanel.tsx
// Panel de propiedades modular estilo n8n
// v4.0: Resuelve serviceType vía credential-map (fuente de verdad única)
//   Eliminado getServiceType() hardcodeado — ahora todo pasa por el credential-map

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { GripVertical } from 'lucide-react';
import { toast } from 'sonner';
import type { Node } from 'reactflow';

// 🔥 Imports del sistema n8n
import { NodeRegistry } from '@/lib/canvas';
import type {
  INodeProperties,
  TriggerPanelDefinition,
} from '@/lib/canvas/types/index';

// Inline type to avoid mismatch between NodeRegistry's inline INodeTypeDescription
// and the full type from lib/canvas/types/node.types
type INodeTypeDescription = any;

// 🔥 Credential resolution — lightweight client-safe module
// Imports from normalize.ts (NOT registry.ts) to avoid pulling
// Node.js-only executor deps (ioredis, mssql, pg, etc.) into the bundle
import { resolveServiceType } from '@/lib/executors/normalize';

// 🔥 Hooks de ejecución y credenciales
import { useNodeExecution } from '@/hooks/useNodeExecution';
import { useCredentials } from '@/hooks/useCredentials';

// Sub-components (dentro de ./components/)
import { NodePanelHeader } from './components/NodePanelHeader';
import { TriggerPanel } from './components/TriggerPanel';
import { InputPanel, OutputPanel } from './components/InputPanel';
import type { WorkflowContext } from './components/InputPanel';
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
  previousNodeOutput?: any[];
  /** Workflow-level context for execution variables ($workflow, $execution, etc.) */
  workflowContext?: WorkflowContext;
  /** Label of the upstream source node */
  triggerSourceLabel?: string;
  /** Display name of the workflow's trigger node (e.g. "Schedule Trigger", "Webhook") */
  workflowTriggerLabel?: string;
  /** Execute the full workflow starting from a trigger node */
  onExecuteWorkflow?: (triggerNodeId: string) => void;
}

type ActiveTab = 'input' | 'settings' | 'output';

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
  workflowContext,
  triggerSourceLabel,
  workflowTriggerLabel,
  onExecuteWorkflow,
}: NodePropertiesPanelProps) {
  // ============ State ============
  const [activeTab, setActiveTab] = useState<ActiveTab>('settings');
  const [isDragging, setIsDragging] = useState(false);
  const [mainPanelWidth, setMainPanelWidth] = useState(36);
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

  // ============ Service Type (via credential-map) ============
  //
  // resolveServiceType handles the full chain:
  //   'n8n-nodes-base.microsoftOutlook' → normalize → credential-map → 'outlook'
  //
  // Imported from normalize.ts (lightweight, no executor deps)
  // instead of registry.ts (which imports all executors with Node.js libs)
  //
  const serviceType = useMemo(() => {
    if (!nodeDefinition?.name) return '';
    return resolveServiceType(nodeDefinition.name);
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

  const defaultValues = useMemo(() => {
    if (!nodeDefinition?.properties) return {};

    const defaults: Record<string, any> = {};
    nodeDefinition.properties.forEach((prop: any) => {
      if (prop.default !== undefined) {
        defaults[prop.name] = prop.default;
      }
    });
    return defaults;
  }, [nodeDefinition]);

  const effectiveParameters = useMemo(() => {
    return { ...defaultValues, ...parameters };
  }, [defaultValues, parameters]);

  const needsCredentials = (nodeDefinition?.credentials?.length || 0) > 0;
  const hasCredentials = hasCredentialsFor(serviceType);

  // ============ Visible Properties ============
  const visibleProperties = useMemo((): INodeProperties[] => {
    if (!nodeDefinition || !nodeDefinition.properties) return [];

    return nodeDefinition.properties.filter((prop: any) => {
      const displayOptions = prop.displayOptions;
      if (!displayOptions) return true;

      if (displayOptions.show) {
        for (const [key, conditions] of Object.entries(displayOptions.show)) {
          if (key.startsWith('@')) continue;

          const currentValue = effectiveParameters[key];
          const conditionsArray = conditions as any[];

          if (currentValue === undefined && conditionsArray?.length > 0) {
            return false;
          }

          if (!conditionsArray?.some((c: any) => currentValue === c)) {
            return false;
          }
        }
      }

      if (displayOptions.hide) {
        for (const [key, conditions] of Object.entries(displayOptions.hide)) {
          const currentValue = effectiveParameters[key];
          const conditionsArray = conditions as any[];

          if (conditionsArray?.some((c: any) => currentValue === c)) {
            return false;
          }
        }
      }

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

  const handleExecute = useCallback(async () => {
    if (needsCredentials && !hasCredentials) {
      toast.error('Credentials required', {
        description: 'Please configure your credentials before testing.',
      });
      return;
    }

    const result = await execute(node, previousNodeOutput);

    if (result.success) {
      const outputData = Array.isArray(result.data) ? result.data : [result.data];
      // Persist output in node.data so it survives page refresh
      onUpdateNode(node.id, {
        lastOutput: outputData,
        lastOutputStatus: 'success',
        lastOutputError: undefined,
        lastOutputTimestamp: result.timestamp,
        execution: { status: 'success', running: false },
      });
      toast.success('Execution successful!', {
        description: `Completed in ${result.executionTime}ms`,
      });

      // For trigger nodes: execute the full workflow chain so downstream nodes get data
      if (isTriggerNode && onExecuteWorkflow) {
        onExecuteWorkflow(node.id);
      }
    } else {
      onUpdateNode(node.id, {
        lastOutput: [],
        lastOutputStatus: 'error',
        lastOutputError: result.error,
        lastOutputTimestamp: result.timestamp,
        execution: { status: 'error', running: false },
      });
      toast.error('Execution failed', {
        description: result.error || 'An error occurred',
      });
    }
  }, [node, previousNodeOutput, execute, needsCredentials, hasCredentials, onUpdateNode, isTriggerNode, onExecuteWorkflow]);

  const handleDelete = useCallback(() => {
    onDeleteNode?.(node.id);
    onClose();
  }, [node.id, onDeleteNode, onClose]);

  const handleDuplicate = useCallback(() => {
    onDuplicateNode?.(node.id);
  }, [node.id, onDuplicateNode]);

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
  // Trigger nodes: 2-column layout (settings left, output right) — no input panel
  // Action nodes: 3-column layout (input, settings, output)
  const panelWidths = useMemo(() => {
    if (isTriggerNode) {
      // Triggers: settings (left) + output (right), no input panel
      return { left: 0, main: 40, right: 60 };
    }
    if (!hasInputPanel) {
      return { left: 0, main: 34, right: 66 };
    }
    const mainFixed = 28; // Settings stays compact
    const side = (100 - mainFixed) / 2;
    return { left: side, main: mainFixed, right: side };
  }, [hasInputPanel, isTriggerNode]);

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
            {/* INPUT PANEL (Left) — only for non-trigger action nodes */}
            {!isTriggerNode && hasInputPanel && (
              <div
                className={`${styles.column} ${styles.dataColumn}`}
                style={{ width: `${panelWidths.left}%` }}
              >
                <InputPanel
                  data={
                    executionState.inputData.length > 0
                      ? executionState.inputData
                      : previousNodeOutput.length > 0
                        ? previousNodeOutput
                        : (node.data?.lastInput || [])
                  }
                  isRunning={false}
                  darkMode={darkMode}
                  workflowContext={workflowContext}
                  isTriggerNode={isTriggerNode}
                  triggerSourceLabel={triggerSourceLabel}
                  workflowTriggerLabel={workflowTriggerLabel}
                  onExecutePrevious={handleExecute}
                />
              </div>
            )}

            {/* SETTINGS PANEL — Left for triggers, Center for actions */}
            <div
              className={styles.column}
              style={{ width: `${panelWidths.main}%` }}
            >
              {/* Drag Handle — only between input and settings */}
              {!isTriggerNode && hasInputPanel && (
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
                data={
                  executionState.outputData.length > 0
                    ? executionState.outputData
                    : (node.data?.lastOutput || [])
                }
                status={
                  executionState.status !== 'idle'
                    ? executionState.status
                    : (node.data?.lastOutputStatus || 'idle')
                }
                error={executionState.result?.error || node.data?.lastOutputError}
                darkMode={darkMode}
              />
            </div>
          </main>
        </div>
      </motion.div>
    </div>
  );

  if (!mounted) return null;

  return createPortal(modalContent, document.body);
}

export default NodePropertiesPanel;