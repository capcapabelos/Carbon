// components/dashboard/canvas/N8nNodeRenderer.tsx
// 🔥 v5.0: Trigger nodes become workflow orchestrators
// - OrchestratorOverlay replaces WorkflowCompleteNode
// - Triggers with workflowOrigin get validate/complete/error UI
// - Isolated component avoids context subscription for non-triggers
// - useStore for edge changes, plus button visibility

'use client';

import { memo, useCallback, useMemo, useState, useRef } from 'react';
import { Handle, Position, type NodeProps, useStore } from 'reactflow';
import {
  Settings, AlertCircle, Pin, Plus, CheckCircle, XCircle,
  AlertTriangle, Rocket, RefreshCw, Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { NodeConnectionTypes } from './constants';
import { CanvasConnectionMode } from './types/canvas.types';
import { createCanvasConnectionHandleString } from './utils';
import type { CanvasConnectionPort, ExecutionStatus } from './types/canvas.types';
import styles from './N8nNodeRenderer.module.css';

import {
  extractServiceFromNodeName as extractServiceFromName,
  getServiceIconUrl,
} from '@/lib/nodes/service-utils';
import { renderInSuiteIcon } from '@/lib/nodes/insuite/icons';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import VersionBadge from '@/components/workspace/tabs/modelmanager/actiontypes/detail/VersionBadge';
import { useCurrentActionTypeVersion } from './context/WorkflowVersionContext';

// ============================================================================
// TYPES
// ============================================================================

export interface N8nNodeData {
  label: string;
  nodeName: string;
  subtitle?: string;
  icon?: React.ReactNode | string;
  description?: string;
  parameters?: Record<string, any>;
  params?: Record<string, any>;
  disabled?: boolean;

  inputs?: CanvasConnectionPort[];
  outputs?: CanvasConnectionPort[];

  execution?: {
    status?: ExecutionStatus;
    running?: boolean;
    waiting?: boolean;
    waitingForNext?: boolean;
  };

  pinnedData?: {
    count: number;
    visible: boolean;
  };

  issues?: {
    items: string[];
    visible: boolean;
  };

  validationState?: 'idle' | 'validating' | 'error' | 'success' | 'warning';
  validationErrors?: string[];

  workflowOrigin?: {
    workflowId: string;
    workflowName: string;
    stepIndex: number;
    originalStep?: any;
  };

  // 🔥 NEW: Orchestrator flag — set by CanvasBody for the first trigger in a workflow
  isWorkflowOrchestrator?: boolean;

  // Fase 9.1.3 — version pinning UI metadata. Solo se setea para
  // nodos action-type (CanvasBody.createNode garantiza la cardinalidad).
  // El renderer aplica un doble guard antes de mostrar el badge:
  //   nodeName.startsWith('actiontype.') && actionTypeVersionNumber !== undefined
  // El versionId es el safety pinning runtime (cargado por el wrapper);
  // el number es cosmetic-only para el VersionBadge.
  actionTypeVersionId?: string;
  actionTypeVersionNumber?: number;

  render?: {
    type: string;
    options?: {
      trigger?: boolean;
      configuration?: boolean;
      tooltip?: string;
      dirtiness?: number;
    };
  };

  isConnecting?: boolean;
  isReadOnly?: boolean;

  onAddNode?: (handleId: string, nodeId: string) => void;
  onOpenSettings?: (nodeId: string) => void;
  onActivate?: (nodeId: string) => void;
}

// ============================================================================
// DEFAULT PORTS
// ============================================================================

const DEFAULT_INPUT: CanvasConnectionPort = {
  type: NodeConnectionTypes.Main,
  index: 0,
  label: undefined,
};

const DEFAULT_OUTPUT: CanvasConnectionPort = {
  type: NodeConnectionTypes.Main,
  index: 0,
  label: undefined,
};

// ============================================================================
// NODE ICON COMPONENT
// ============================================================================

interface NodeIconProps {
  icon: React.ReactNode | string | undefined;
  nodeName: string;
  parameters?: Record<string, any>;
  disabled?: boolean;
  isTrigger?: boolean;
  isConfiguration?: boolean;
}

function NodeIcon({ icon, nodeName, parameters, disabled, isTrigger, isConfiguration }: NodeIconProps) {
  const [imgError, setImgError] = useState(false);
  const serviceIconUrl = useMemo(() => getServiceIconUrl(nodeName), [nodeName]);

  const renderIconContent = () => {
    // Action type nodes: use the action type's icon + color (from parameters)
    if (nodeName.startsWith('actiontype.')) {
      const atIcon = (parameters?.icon as string) || 'take-action';
      const atColor = (parameters?.color as string) || 'currentColor';
      const el = renderIconByName(atIcon, 22, atColor);
      if (el) return el;
    }

    // In-suite nodes: use BpIcon from workspace shell
    const inSuiteEl = renderInSuiteIcon(nodeName, 22);
    if (inSuiteEl) return inSuiteEl;

    if (serviceIconUrl && !imgError) {
      return (
        <img
          src={serviceIconUrl}
          alt={nodeName}
          className={styles.serviceIcon}
          onError={() => setImgError(true)}
        />
      );
    }
    if (typeof icon === 'string' && (icon.startsWith('http') || icon.startsWith('/'))) {
      return (
        <img
          src={icon}
          alt={nodeName}
          className={styles.serviceIcon}
          onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
        />
      );
    }
    if (icon !== null && typeof icon === 'object' && '$$typeof' in icon) {
      return icon;
    }
    if (typeof icon === 'string' && icon.length <= 2) {
      return <span className={styles.emojiIcon}>{icon}</span>;
    }
    const service = extractServiceFromName(nodeName);
    const initial = service
      ? service.charAt(0).toUpperCase()
      : nodeName.charAt(0).toUpperCase();
    return <span className={styles.initialIcon}>{initial}</span>;
  };

  const iconClasses = [
    styles.nodeIcon,
    disabled ? styles.iconDisabled : '',
    isTrigger ? styles.iconTrigger : '',
    isConfiguration ? styles.iconConfiguration : '',
  ].filter(Boolean).join(' ');

  return (
    <div className={iconClasses}>
      {renderIconContent()}
    </div>
  );
}

// ============================================================================
// 🔥 ORCHESTRATOR OVERLAY — Replaces WorkflowCompleteNode
// Only rendered for trigger nodes with workflowOrigin.
// Isolated component = only THIS subscribes to WorkflowValidationContext.
// ============================================================================

interface OrchestratorOverlayProps {
  workflowId: string;
  workflowName: string;
  nodeId: string;
  isCompleted?: boolean;
}

function OrchestratorOverlay({
  workflowId,
  workflowName,
  nodeId,
  isCompleted: dataCompleted,
}: OrchestratorOverlayProps) {
  // Dynamic import to avoid breaking when context not available
  let ctx: any = null;
  try {
    const { useWorkflowValidation } = require('@/components/dashboard/canvas/context/WorkflowValidationContext');
    ctx = useWorkflowValidation();
  } catch {
    return null; // Context not available — silent fallback
  }

  const {
    validateWorkflow,
    completeWorkflow,
    highlightErrors,
    clearErrors,
    processingWorkflowId,
    setProcessingWorkflowId,
  } = ctx;

  const [localErrors, setLocalErrors] = useState<Array<{
    nodeId: string;
    nodeName: string;
    stepIndex: number;
    missingParams: string[];
    message: string;
  }>>([]);
  const [localCompleted, setLocalCompleted] = useState(false);
  const isProcessingRef = useRef(false);

  const isProcessing = processingWorkflowId === workflowId;
  const isCompleted = dataCompleted || localCompleted;
  const hasErrors = localErrors.length > 0;

  const handleLaunch = useCallback(async (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();

    if (isProcessingRef.current) return;
    if (processingWorkflowId && processingWorkflowId !== workflowId) {
      toast.info('Wait for the other workflow to finish');
      return;
    }
    if (isCompleted) {
      toast.info('This workflow is ready to execute', { icon: '✅' });
      return;
    }

    isProcessingRef.current = true;
    setLocalErrors([]);
    clearErrors(workflowId);
    setProcessingWorkflowId(workflowId);

    try {
      const errors = await validateWorkflow(workflowId);

      if (errors && errors.length > 0) {
        setLocalErrors(errors);
        highlightErrors(errors, workflowId);
        toast.error('Incomplete configuration', {
          description: `${errors.length} step(s) need attention`,
          icon: '⚠️',
          duration: 5000,
        });
        return;
      }

      const success = await completeWorkflow(workflowId);
      if (success) {
        setLocalCompleted(true);
        toast.success('Workflow ready to execute!', { icon: '🚀', duration: 4000 });
      } else {
        throw new Error('Error completing configuration');
      }
    } catch (error: any) {
      console.error(`[Orchestrator ${nodeId}] Error:`, error);
      toast.error('Processing error', { description: error.message });
    } finally {
      isProcessingRef.current = false;
      setProcessingWorkflowId(null);
    }
  }, [
    workflowId, nodeId, isCompleted, processingWorkflowId,
    validateWorkflow, completeWorkflow, highlightErrors, clearErrors, setProcessingWorkflowId,
  ]);

  const handleRetry = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setLocalErrors([]);
    clearErrors(workflowId);
    handleLaunch(e);
  }, [handleLaunch, clearErrors, workflowId]);

  const handleDismissErrors = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setLocalErrors([]);
    clearErrors(workflowId);
  }, [clearErrors, workflowId]);

  return (
    <>
      {/* Launch button — always visible on orchestrator triggers */}
      {!isCompleted && !hasErrors && (
        <button
          className={`${styles.orchestratorLaunch} ${isProcessing ? styles.orchestratorProcessing : ''}`}
          onClick={handleLaunch}
          disabled={isProcessing}
          title={isProcessing ? 'Validating...' : 'Validate & Launch Workflow'}
        >
          {isProcessing ? (
            <span className={styles.orchestratorSpinner} />
          ) : (
            <Rocket size={12} />
          )}
        </button>
      )}

      {/* Completed badge */}
      {isCompleted && (
        <div className={styles.orchestratorComplete}>
          <Sparkles size={11} />
        </div>
      )}

      {/* Error list overlay */}
      {hasErrors && !isProcessing && (
        <div className={styles.orchestratorErrors} onClick={e => e.stopPropagation()}>
          <div className={styles.orchestratorErrorHeader}>
            <AlertTriangle size={14} />
            <span className={styles.orchestratorErrorTitle}>Errors found</span>
            <span className={styles.orchestratorErrorCount}>{localErrors.length} step(s)</span>
            <button
              className={styles.orchestratorRetryBtn}
              onClick={handleRetry}
              title="Retry validation"
            >
              <RefreshCw size={12} />
            </button>
          </div>
          <div className={styles.orchestratorErrorList}>
            {localErrors.slice(0, 4).map((err, idx) => (
              <div key={idx} className={styles.orchestratorErrorItem}>
                <span className={styles.orchestratorErrorStep}>Step {err.stepIndex + 1}</span>
                <span className={styles.orchestratorErrorParams}>{err.missingParams.join(', ')}</span>
              </div>
            ))}
            {localErrors.length > 4 && (
              <div className={styles.orchestratorErrorMore}>+{localErrors.length - 4} more...</div>
            )}
          </div>
        </div>
      )}

      {/* Processing ring animation */}
      {isProcessing && <div className={styles.orchestratorRing} />}

      {/* Completed ring */}
      {isCompleted && <div className={styles.orchestratorCompleteRing} />}
    </>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

function N8nNodeRenderer({ data, selected, id }: NodeProps<N8nNodeData>) {
  const edges = useStore((state) => state.edges);
  const [isNodeHovered, setIsNodeHovered] = useState(false);

  // Computed Values
  const isDisabled = data.disabled ?? false;
  const isTrigger = data.render?.options?.trigger ?? false;
  const isConfiguration = data.render?.options?.configuration ?? false;
  const hasWarning = data.render?.options?.dirtiness !== undefined;
  const isReadOnly = data.isReadOnly ?? false;

  // 🔥 Orchestrator detection: trigger + has workflowOrigin + explicitly marked
  const isWorkflowOrchestrator = !!(
    data.isWorkflowOrchestrator ||
    (isTrigger && data.workflowOrigin)
  );

  // Execution states
  const executionStatus = data.execution?.status;
  const isRunning = data.execution?.running ?? false;
  const isWaiting = data.execution?.waiting ?? false;
  const isWaitingForNext = data.execution?.waitingForNext ?? false;

  // Data states
  const hasPinnedData = (data.pinnedData?.count ?? 0) > 0;
  const hasIssues = data.issues?.visible && (data.issues?.items?.length ?? 0) > 0;
  const hasRunData = executionStatus === 'success';

  // Validation states
  const validationState = data.validationState || 'idle';
  const hasValidationError = validationState === 'error';
  const hasValidationSuccess = validationState === 'success';
  const hasValidationWarning = validationState === 'warning';
  const showValidationBadge = hasValidationError || hasValidationSuccess || hasValidationWarning;

  // Fase 9.1.4.1 — Version metadata (staleness detection)
  // Solo aplica a nodos action-type. El currentVersion viene del
  // WorkflowVersionContext (bulk-fetch a nivel canvas), no del node.data
  // — porque es estado del action_type aguas arriba que puede cambiar
  // sin que el workflow cambie.
  const isActionTypeNode = (data.nodeName ?? '').toLowerCase().startsWith('actiontype.');
  const pinnedVersionNumber = data.actionTypeVersionNumber;
  const actionTypeParams = (data.parameters ?? data.params ?? {}) as Record<string, any>;
  const actionTypeIdForVersion = isActionTypeNode
    ? actionTypeParams.actionTypeId as string | undefined
    : undefined;
  const currentVersionNumber = useCurrentActionTypeVersion(actionTypeIdForVersion);

  // Versioning is connector-only. Ontological action types
  // (kind='link' | 'object') don't surface version badges — their
  // shape is determined by the OT/link_type they reference and
  // re-saving simply replaces the latest definition. The kind
  // travels in the canvas params (set at node creation time from
  // the action_type record).
  const actionTypeKind = (actionTypeParams.kind ?? '') as string;
  const isOntologicalActionType =
    isActionTypeNode && (actionTypeKind === 'link' || actionTypeKind === 'object');

  const showVersionBadge =
    isActionTypeNode &&
    !isOntologicalActionType &&
    typeof pinnedVersionNumber === 'number';

  // Status tri-state:
  //   · 'fresh'   → pinned === current → tone='historic' (gris, en orden)
  //   · 'stale'   → pinned <  current  → tone='null' (amber, upgrade disponible)
  //   · 'unknown' → currentVersion === null (fetch pendiente, fallido o anomalía
  //                 pinned > current). Default seguro: tone='historic' sin claim.
  const versionStatus: 'fresh' | 'stale' | 'unknown' =
    !showVersionBadge || currentVersionNumber === null
      ? 'unknown'
      : pinnedVersionNumber === currentVersionNumber ? 'fresh'
      : pinnedVersionNumber  <  currentVersionNumber ? 'stale'
      : 'unknown';
  const versionTone: 'historic' | 'null' = versionStatus === 'stale' ? 'null' : 'historic';
  const versionTitle =
    versionStatus === 'stale'
      ? `Pinned to v${pinnedVersionNumber} — current is v${currentVersionNumber} (upgrade available)`
      : versionStatus === 'fresh'
        ? `Pinned to v${pinnedVersionNumber} — this is the current version`
        : `Pinned to v${pinnedVersionNumber}`;

  // Inputs/outputs
  const inputs = useMemo(() => {
    if (data.inputs && data.inputs.length > 0) return data.inputs;
    if (isTrigger) return [];
    return [DEFAULT_INPUT];
  }, [data.inputs, isTrigger]);

  const outputs = useMemo(() => {
    if (data.outputs && data.outputs.length > 0) return data.outputs;
    return [DEFAULT_OUTPUT];
  }, [data.outputs]);

  // Connection counts
  const connectionCounts = useMemo(() => {
    const counts = { inputs: {} as Record<string, number>, outputs: {} as Record<string, number> };
    edges.forEach(edge => {
      if (edge.target === id && edge.targetHandle) {
        counts.inputs[edge.targetHandle] = (counts.inputs[edge.targetHandle] || 0) + 1;
      }
      if (edge.source === id && edge.sourceHandle) {
        counts.outputs[edge.sourceHandle] = (counts.outputs[edge.sourceHandle] || 0) + 1;
      }
    });
    return counts;
  }, [edges, id]);

  // Strikethrough
  const isStrikethroughVisible = useMemo(() => {
    const inputConns = Object.values(connectionCounts.inputs).reduce((a, b) => a + b, 0);
    const outputConns = Object.values(connectionCounts.outputs).reduce((a, b) => a + b, 0);
    return isDisabled && inputs.length === 1 && outputs.length === 1 && inputConns <= 1 && outputConns <= 1;
  }, [isDisabled, inputs.length, outputs.length, connectionCounts]);

  // Handlers
  const handleAddClick = useCallback((handleId: string) => {
    data.onAddNode?.(handleId, id);
  }, [id, data]);

  const handleDoubleClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    data.onActivate?.(id);
  }, [id, data]);

  const handleSettingsClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    data.onOpenSettings?.(id);
  }, [id, data]);

  // Classes
  const containerClasses = useMemo(() => {
    return [
      styles.node,
      selected ? styles.selected : '',
      isNodeHovered ? styles.hovered : '',
      isDisabled ? styles.disabled : '',
      isTrigger ? styles.trigger : '',
      isConfiguration ? styles.configuration : '',
      isRunning || isWaitingForNext ? styles.running : '',
      isWaiting || executionStatus === 'waiting' ? styles.waiting : '',
      hasRunData && executionStatus === 'success' ? styles.success : '',
      executionStatus === 'error' ? styles.error : '',
      hasPinnedData ? styles.pinned : '',
      hasWarning ? styles.warning : '',
      hasValidationError ? styles.validationError : '',
      hasValidationSuccess ? styles.validationSuccess : '',
      hasValidationWarning ? styles.validationWarning : '',
      isWorkflowOrchestrator ? styles.orchestrator : '',
    ].filter(Boolean).join(' ');
  }, [
    selected, isNodeHovered, isDisabled, isTrigger, isConfiguration,
    isRunning, isWaitingForNext, isWaiting, executionStatus,
    hasRunData, hasPinnedData, hasWarning,
    hasValidationError, hasValidationSuccess, hasValidationWarning,
    isWorkflowOrchestrator,
  ]);

  return (
    <div
      className={containerClasses}
      data-node-id={id}
      data-validation-state={validationState}
      data-orchestrator={isWorkflowOrchestrator || undefined}
      onDoubleClick={handleDoubleClick}
      onContextMenu={(e) => e.preventDefault()}
      onMouseEnter={() => setIsNodeHovered(true)}
      onMouseLeave={() => setIsNodeHovered(false)}
    >
      {/* Animated Border */}
      {(isRunning || isWaitingForNext || isWaiting || executionStatus === 'waiting') && (
        <div className={styles.animatedBorder} />
      )}

      {/* Input Handles */}
      {inputs.map((input, idx) => {
        const handleId = createCanvasConnectionHandleString({
          mode: CanvasConnectionMode.Input,
          type: input.type,
          index: input.index ?? idx,
        });
        return (
          <Handle
            key={handleId}
            id={handleId}
            type="target"
            position={Position.Left}
            className={styles.handleInput}
            isConnectable={!isReadOnly}
          />
        );
      })}

      {/* Node Icon - CENTERED */}
      <NodeIcon
        icon={data.icon}
        nodeName={data.nodeName}
        parameters={data.parameters || data.params}
        disabled={isDisabled}
        isTrigger={isTrigger}
        isConfiguration={isConfiguration}
      />

      {/* Settings Button */}
      {!isConfiguration && !isDisabled && !hasPinnedData && (
        <button className={styles.settingsButton} onClick={handleSettingsClick} title="Settings">
          <Settings size={14} />
        </button>
      )}

      {/* Fase 9.1.3.2 + 9.1.4.1 — Version Badge (top-left). Mirror visual
          del settingsButton (top-right): "controls right, identity left".
          Tone dinámico:
            · 'historic' (gris) — fresh o desconocido (default seguro)
            · 'null'     (amber) — stale (upgrade disponible)
          La staleness se computa contra WorkflowVersionContext que
          bulk-fetcha el current de cada action_type aguas arriba. */}
      {showVersionBadge && (
        <div className={styles.versionBadgeWrapper}>
          <VersionBadge
            versionNumber={pinnedVersionNumber}
            tone={versionTone}
            size="sm"
            title={versionTitle}
          />
        </div>
      )}

      {/* Strikethrough */}
      {isStrikethroughVisible && (
        <svg className={styles.strikethrough} viewBox="0 0 100 100" preserveAspectRatio="none">
          <line x1="0" y1="50" x2="100" y2="50" stroke="currentColor" strokeWidth="2" />
        </svg>
      )}

      {/* Status Icons */}
      {!showValidationBadge && !isDisabled && (hasPinnedData || hasIssues || hasRunData || executionStatus === 'error') && (
        <div className={styles.statusIcons}>
          {hasPinnedData && <Pin size={12} className={styles.pinnedIcon} />}
          {hasIssues && <AlertCircle size={12} className={styles.issueIcon} />}
          {hasRunData && executionStatus === 'success' && <CheckCircle size={12} className={styles.successIcon} />}
          {executionStatus === 'error' && <XCircle size={12} className={styles.errorIcon} />}
        </div>
      )}

      {/* Validation Badge */}
      {showValidationBadge && (
        <div className={`${styles.validationBadge} ${
          hasValidationError ? styles.validationBadgeError :
          hasValidationSuccess ? styles.validationBadgeSuccess :
          styles.validationBadgeWarning
        }`}>
          {hasValidationError ? (
            <AlertTriangle size={12} />
          ) : hasValidationSuccess ? (
            <CheckCircle size={12} />
          ) : (
            <AlertCircle size={12} />
          )}
        </div>
      )}

      {/* Output Handles */}
      {outputs.map((output, idx) => {
        const handleId = createCanvasConnectionHandleString({
          mode: CanvasConnectionMode.Output,
          type: output.type,
          index: output.index ?? idx,
        });
        const isConnected = (connectionCounts.outputs[handleId] || 0) > 0;
        return (
          <div key={handleId} className={styles.outputHandleWrapper}>
            <Handle
              id={handleId}
              type="source"
              position={Position.Right}
              className={styles.handleOutput}
              isConnectable={!isReadOnly}
            />
            {!isConnected && !isReadOnly && (
              <div
                className={`${styles.plusButton} ${styles.visible}`}
                onClick={(e) => { e.stopPropagation(); handleAddClick(handleId); }}
              >
                <div className={styles.plusLine} />
                <button className={styles.plusCircle} type="button" title="Add node">
                  <Plus size={10} strokeWidth={2.5} />
                </button>
              </div>
            )}
          </div>
        );
      })}

      {/* LABEL - BELOW THE NODE */}
      <div className={styles.labelContainer}>
        <div className={styles.label}>{data.label}</div>
        {isDisabled && <div className={styles.disabledLabel}>(Disabled)</div>}
        {data.subtitle && <div className={styles.subtitle}>{data.subtitle}</div>}
      </div>

      {/* 🔥 ORCHESTRATOR OVERLAY — Only for trigger nodes with workflowOrigin */}
      {isWorkflowOrchestrator && data.workflowOrigin && (
        <OrchestratorOverlay
          workflowId={data.workflowOrigin.workflowId}
          workflowName={data.workflowOrigin.workflowName}
          nodeId={id}
          isCompleted={data.validationState === 'success'}
        />
      )}
    </div>
  );
}

export default memo(N8nNodeRenderer);
