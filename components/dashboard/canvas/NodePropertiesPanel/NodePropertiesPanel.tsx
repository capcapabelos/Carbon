// components/dashboard/canvas/NodePropertiesPanel/NodePropertiesPanel.tsx
// Panel de propiedades modular estilo n8n
// v4.0: Resuelve serviceType vía credential-map (fuente de verdad única)
//   Eliminado getServiceType() hardcodeado — ahora todo pasa por el credential-map

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import type { Node } from 'reactflow';
import { Sparkles, ArrowRight } from 'lucide-react';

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
import { WebhookPanel } from './components/WebhookPanel';
import { InputPanel, OutputPanel } from './components/InputPanel';
import type { WorkflowContext } from './components/InputPanel';
import { NodeSettings } from './components/NodeSettings';
import ActionTypePanel from './components/ActionTypePanel';
import ContractDiffModal from '@/components/workspace/tabs/modelmanager/actiontypes/detail/ContractDiffModal';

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
  /** Full chain of upstream node outputs, ordered trigger → previous node */
  inputChain?: { nodeId: string; label: string; data: any[] }[];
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
  inputChain = [],
}: NodePropertiesPanelProps) {
  // ============ State ============
  const [activeTab, setActiveTab] = useState<ActiveTab>('settings');
  const modalRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // ============ Action Type Record (for action_type nodes) ============
  const actionTypeId = useMemo((): string | null => {
    const nodeName: string = node.data?.nodeName || '';
    if (!nodeName.startsWith('actiontype.')) return null;
    return node.data?.parameters?.actionTypeId
      ?? node.data?.params?.actionTypeId
      ?? nodeName.slice('actiontype.'.length);
  }, [node.data?.nodeName, node.data?.parameters?.actionTypeId, node.data?.params?.actionTypeId]);

  const [actionTypeRecord, setActionTypeRecord] = useState<any | null>(null);
  useEffect(() => {
    if (!actionTypeId) { setActionTypeRecord(null); return; }
    let cancelled = false;
    fetch(`/api/actiontypes?id=${actionTypeId}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (!cancelled) setActionTypeRecord(d?.actionType || null); })
      .catch(() => { if (!cancelled) setActionTypeRecord(null); });
    return () => { cancelled = true; };
  }, [actionTypeId]);

  // ============ Fase 9.1.4.4 — Upgrade flow (staleness detection) ============
  // El node.data tiene el pinning (id/number); el actionTypeRecord cargado
  // arriba tiene el current. Si pinned < current → ofrecemos upgrade.
  // Reusamos el record ya en memoria (no hace falta el WorkflowVersionContext
  // hook aquí — el panel ya tiene el row entero, no solo el number).
  const pinnedVersionId     = typeof node.data?.actionTypeVersionId     === 'string' ? node.data.actionTypeVersionId     : null;
  const pinnedVersionNumber = typeof node.data?.actionTypeVersionNumber === 'number' ? node.data.actionTypeVersionNumber : null;
  const currentVersionId     = typeof actionTypeRecord?.current_version_id     === 'string' ? actionTypeRecord.current_version_id     : null;
  const currentVersionNumber = typeof actionTypeRecord?.current_version_number === 'number' ? actionTypeRecord.current_version_number : null;

  // Versioning UI is connector-only. Link/object action types are
  // ontological — their shape derives from the referenced OT/link_type
  // and re-saving simply replaces the definition. We treat them as
  // "always fresh" so the upgrade banner never shows.
  const isOntologicalActionType =
    actionTypeRecord?.kind === 'link' || actionTypeRecord?.kind === 'object';

  const isStale =
    !!actionTypeId
    && !isOntologicalActionType
    && pinnedVersionNumber !== null
    && currentVersionNumber !== null
    && pinnedVersionId !== currentVersionId
    && pinnedVersionNumber < currentVersionNumber;

  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const handleApplyUpgrade = useCallback(() => {
    if (!isStale || !currentVersionId || currentVersionNumber === null) return;
    onUpdateNode(node.id, {
      actionTypeVersionId:     currentVersionId,
      actionTypeVersionNumber: currentVersionNumber,
    });
    // Refresh local view del record para que el banner desaparezca
    // sin esperar al re-mount del panel (el record sigue siendo el
    // mismo, pero el node.data ya cambió → isStale se vuelve false).
  }, [isStale, currentVersionId, currentVersionNumber, node.id, onUpdateNode]);

  // ============ Node Definition ============
  const nodeDefinition = useMemo((): INodeTypeDescription | null => {
    // Action type: resolve via the stored sourceNodeName of the underlying service node
    if (actionTypeRecord?.config?.sourceNodeName) {
      const byService = NodeRegistry.getByName(actionTypeRecord.config.sourceNodeName);
      if (byService) return byService;
    }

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
  }, [actionTypeRecord, node.data?.nodeName, node.data?.type, node.type, node.data?.name]);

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

  // ============ Webhook Detection ============
  const isWebhookNode = useMemo(() => {
    const name = (nodeDefinition?.name || '').toLowerCase();
    return name.includes('webhook');
  }, [nodeDefinition]);

  // Webhook listening state
  const [isWebhookListening, setIsWebhookListening] = useState(false);
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const showTriggerPanel = isTriggerNode && triggerPanelConfig !== null && !isWebhookNode;
  const hasInputPanel = !isTriggerNode || showTriggerPanel;

  const parameters = useMemo(() => {
    return node.data?.parameters || node.data?.params || {};
  }, [node.data?.parameters, node.data?.params]);

  const defaultValues = useMemo(() => {
    if (!nodeDefinition?.properties) return {};

    const defaults: Record<string, any> = {};
    nodeDefinition.properties.forEach((prop: any) => {
      if (prop.default === undefined) return;
      // When multiple properties share the same name (e.g. httpMethod as
      // single-options vs multiOptions), only keep the one whose
      // displayOptions match the current defaults (first-visible wins).
      if (prop.name in defaults && prop.displayOptions) {
        const show = prop.displayOptions.show;
        if (show) {
          const visible = Object.entries(show).every(([key, conds]: [string, any]) => {
            const cur = defaults[key];
            return conds?.some((c: any) => cur === c);
          });
          if (!visible) return; // skip — this variant's condition isn't met
        }
      }
      defaults[prop.name] = prop.default;
    });
    return defaults;
  }, [nodeDefinition]);

  const effectiveParameters = useMemo(() => {
    const merged = { ...defaultValues, ...parameters };
    // Fix corrupted data: if httpMethod was saved as array (from old
    // multiOptions bug) but multipleMethods is false, normalize to string
    if (Array.isArray(merged.httpMethod) && !merged.multipleMethods) {
      merged.httpMethod = merged.httpMethod[0] || 'GET';
    }
    return merged;
  }, [defaultValues, parameters]);

  // ============ Webhook path & method (must be after effectiveParameters) ============
  const webhookPath = useMemo(() => {
    return effectiveParameters.path || '';
  }, [effectiveParameters]);

  useEffect(() => {
    if (isWebhookNode && !webhookPath) {
      const uuid = crypto.randomUUID();
      const newParams = { ...effectiveParameters, path: uuid };
      onUpdateNode(node.id, { parameters: newParams, params: newParams });
    }
  }, [isWebhookNode, webhookPath]); // eslint-disable-line react-hooks/exhaustive-deps

  const webhookHttpMethod = useMemo(() => {
    return effectiveParameters.httpMethod || 'GET';
  }, [effectiveParameters]);

  // Polling for test events when webhook is listening
  useEffect(() => {
    if (!isWebhookListening || !webhookPath) return;

    const poll = async () => {
      try {
        const res = await fetch(`/api/webhook-test/${webhookPath}?poll=true`);
        const data = await res.json();
        if (data.event) {
          setIsWebhookListening(false);

          // Store as node output → appears in OutputPanel (right column)
          const outputData = [data.event];
          onUpdateNode(node.id, {
            lastOutput: outputData,
            lastOutputStatus: 'success',
            lastOutputError: undefined,
            lastOutputTimestamp: Date.now(),
            execution: { status: 'success', running: false },
          });

          toast.success('Webhook event received!', {
            description: `${data.event.method} request captured`,
          });

          // Trigger the full workflow chain from this node
          if (onExecuteWorkflow) {
            onExecuteWorkflow(node.id);
          }
        }
      } catch {
        // Silent — poll will retry
      }
    };

    pollIntervalRef.current = setInterval(poll, 1500);
    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    };
  }, [isWebhookListening, webhookPath, node.id, onUpdateNode]);

  // Clean up polling on unmount
  useEffect(() => {
    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    };
  }, []);

  const handleStartListening = useCallback(() => {
    setIsWebhookListening(true);
  }, []);

  const handleStopListening = useCallback(() => {
    setIsWebhookListening(false);
    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
  }, []);

  // Filter credentials by displayOptions (same logic as NodeSettings)
  // so webhook with auth='none' doesn't block the Test button
  const activeCredentials = useMemo(() => {
    const allCreds = nodeDefinition?.credentials || [];
    return allCreds.filter((cred: any) => {
      const displayOpts = cred.displayOptions;
      if (!displayOpts) return true;
      if (displayOpts.show) {
        for (const [key, conditions] of Object.entries(displayOpts.show)) {
          const currentValue = effectiveParameters[key];
          const conditionsArray = conditions as any[];
          if (currentValue === undefined && conditionsArray?.length > 0) return false;
          if (!conditionsArray?.some((c: any) => currentValue === c)) return false;
        }
      }
      if (displayOpts.hide) {
        for (const [key, conditions] of Object.entries(displayOpts.hide)) {
          const currentValue = effectiveParameters[key];
          const conditionsArray = conditions as any[];
          if (conditionsArray?.some((c: any) => currentValue === c)) return false;
        }
      }
      return true;
    });
  }, [nodeDefinition, effectiveParameters]);
  const needsCredentials = activeCredentials.length > 0;
  const hasCredentials = hasCredentialsFor(serviceType);

  // ============ Visible Properties ============
  const visibleProperties = useMemo((): INodeProperties[] => {
    if (!nodeDefinition || !nodeDefinition.properties) return [];

    const seenNames = new Set<string>();

    return nodeDefinition.properties.filter((prop: any) => {
      const displayOptions = prop.displayOptions;

      if (displayOptions?.show) {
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

      if (displayOptions?.hide) {
        for (const [key, conditions] of Object.entries(displayOptions.hide)) {
          const currentValue = effectiveParameters[key];
          const conditionsArray = conditions as any[];

          if (conditionsArray?.some((c: any) => currentValue === c)) {
            return false;
          }
        }
      }

      // Deduplicate: when multiple properties share the same name
      // (e.g. httpMethod as options vs multiOptions), keep only the
      // first one that passes displayOptions filtering.
      if (seenNames.has(prop.name)) return false;
      seenNames.add(prop.name);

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

  // ============ Calculate Panel Widths ============
  // Trigger nodes: 2-column layout (settings left, output right) — no input panel
  // Action nodes: 3-column layout (input, settings, output)
  const panelWidths = useMemo(() => {
    if (isWebhookNode) {
      // Webhook: 3-column — WebhookPanel (left) + Settings (center) + Output (right)
      return { left: 32, main: 32, right: 36 };
    }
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
  }, [hasInputPanel, isTriggerNode, isWebhookNode]);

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
            {/* WEBHOOK PANEL (Left) — replaces InputPanel for webhook nodes */}
            {isWebhookNode && (
              <div
                className={`${styles.column} ${styles.dataColumn}`}
                style={{ width: `${panelWidths.left}%` }}
              >
                <WebhookPanel
                  node={node}
                  webhookPath={webhookPath}
                  httpMethod={webhookHttpMethod}
                  darkMode={darkMode}
                  isListening={isWebhookListening}
                  onStartListening={handleStartListening}
                  onStopListening={handleStopListening}
                />
              </div>
            )}

            {/* INPUT PANEL (Left) — only for non-trigger, non-webhook action nodes */}
            {!isTriggerNode && !isWebhookNode && hasInputPanel && (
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
                  inputChain={inputChain}
                />
              </div>
            )}

            {/* SETTINGS PANEL — Left for triggers, Center for actions */}
            <div
              className={styles.column}
              style={{ width: `${panelWidths.main}%` }}
            >
              <div className={styles.settingsWrapper}>
                {actionTypeRecord && (
                  <ActionTypePanel record={actionTypeRecord} darkMode={darkMode} />
                )}

                {/* Fase 9.1.4.4 — Upgrade banner. Solo cuando isStale.
                    Visualmente armoniza con el badge amber del nodo:
                    misma señal cromática, framing neutral ("disponible")
                    en vez de alarmante ("desactualizado"). El user ya vio
                    el badge amber; aquí se le invita a la acción. */}
                {isStale && currentVersionNumber !== null && pinnedVersionNumber !== null && !readOnly && (
                  <div style={upgradeBannerStyle}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                      <Sparkles size={16} style={{ color: '#9a6700', flexShrink: 0 }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: '#9a6700' }}>
                          Newer version available
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--ws-text-secondary, #57606a)', display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
                          <span style={{ fontFamily: 'var(--font-mono, ui-monospace, "SF Mono", monospace)', fontVariantNumeric: 'tabular-nums' }}>v{pinnedVersionNumber}</span>
                          <ArrowRight size={11} />
                          <span style={{ fontFamily: 'var(--font-mono, ui-monospace, "SF Mono", monospace)', fontVariantNumeric: 'tabular-nums', color: '#1a7f37', fontWeight: 500 }}>v{currentVersionNumber}</span>
                          <span style={{ marginLeft: 4 }}>· review changes before applying</span>
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => setUpgradeOpen(true)}
                      style={upgradeBannerCtaStyle}
                      type="button"
                    >
                      Review &amp; upgrade →
                    </button>
                  </div>
                )}
                <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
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
                    isWebhook={isWebhookNode}
                    webhookPath={webhookPath}
                    webhookHttpMethod={webhookHttpMethod}
                  />
                </div>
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

      {/* Fase 9.1.4.4 — Upgrade modal. Abierto desde el banner cuando
          isStale. Reusa ContractDiffModal (9.1.4.3) en mode='upgrade':
          versionA = pinned (older), versionB = current. Apply actualiza
          node.data atómicamente; el modal cierra solo al success. */}
      {upgradeOpen && actionTypeId && pinnedVersionId && pinnedVersionNumber !== null
        && currentVersionId && currentVersionNumber !== null && (
        <ContractDiffModal
          actionTypeId={actionTypeId}
          versionA={{ id: pinnedVersionId,  number: pinnedVersionNumber }}
          versionB={{ id: currentVersionId, number: currentVersionNumber }}
          mode="upgrade"
          onApply={handleApplyUpgrade}
          onClose={() => setUpgradeOpen(false)}
        />
      )}
    </div>
  );

  if (!mounted) return null;

  return createPortal(modalContent, document.body);
}

// ────────────────────────────────────────────────────────────────────
// Fase 9.1.4.4 — banner styles. Inline porque (1) es scope local muy
// pequeño, (2) sigue el patrón de los otros panels (VersionHistoryPanel,
// ContractDiffModal) que también stylean inline. Tinte amber matchea
// el `tone='null'` del badge stale del N8nNodeRenderer — narrativa
// cromática consistente entre badge y CTA.
// ────────────────────────────────────────────────────────────────────

const upgradeBannerStyle: React.CSSProperties = {
  display:        'flex',
  alignItems:     'center',
  gap:            12,
  padding:        '10px 14px',
  margin:         '0 0 12px 0',
  background:     'rgba(154, 103, 0, 0.06)',
  border:         '1px solid rgba(154, 103, 0, 0.2)',
  borderLeft:     '3px solid #9a6700',
  borderRadius:   6,
};

const upgradeBannerCtaStyle: React.CSSProperties = {
  flexShrink:   0,
  background:   '#9a6700',
  color:        '#ffffff',
  border:       'none',
  padding:      '6px 12px',
  borderRadius: 5,
  fontSize:     12,
  fontWeight:   600,
  cursor:       'pointer',
  letterSpacing: '0.01em',
};

export default NodePropertiesPanel;
