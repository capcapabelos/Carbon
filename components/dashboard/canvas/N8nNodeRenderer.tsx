// components/dashboard/canvas/N8nNodeRenderer.tsx
// 🔥 v4.2: Fix - Handles detectan conexiones correctamente con useStore
// - useStore para subscribirse a cambios de edges
// - El plus button desaparece cuando hay conexión

'use client';

import { memo, useCallback, useMemo, useState } from 'react';
import { Handle, Position, type NodeProps, useStore } from 'reactflow';
import { Settings, AlertCircle, Pin, Plus, CheckCircle, XCircle, AlertTriangle } from 'lucide-react';
import { NodeConnectionTypes } from './constants';
import { CanvasConnectionMode } from './types/canvas.types';
import { createCanvasConnectionHandleString } from './utils';
import type { CanvasConnectionPort, ExecutionStatus } from './types/canvas.types';
import styles from './N8nNodeRenderer.module.css';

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
// SERVICE DETECTION
// ============================================================================

const SERVICE_ICON_MAP: Record<string, string> = {
  'youtube': '/logos/youtube.png',
  'supabase': '/logos/supabase.svg',
  'whatsapp': '/logos/whatsapp.svg',
  'telegram': '/logos/telegram.svg',
  'facebook': '/logos/facebook.svg',
  'gmail': '/logos/gmail.svg',
  'googlecalendar': '/logos/calendar.svg',
  'calendar': '/logos/google-calendar.png',
  'googledrive': '/logos/drive.svg',
  'googlesheets': '/logos/googlesheets.svg',
  'sheets': '/logos/googlesheets.svg',
  'googledocs': '/logos/google-docs.png',
  'docs': '/logos/google-docs.png',
  'google': '/logos/google.png',
  'notion': '/logos/notion.png',
  'slack': '/logos/slack.png',
  'discord': '/logos/discord.svg',
  'trello': '/logos/trello.png',
  'asana': '/logos/asana.png',
  'airtable': '/logos/airtable.svg',
  'linear': '/logos/linear.png',
  'todoist': '/logos/todoist.png',
  'clickup': '/logos/clickup.png',
  'openai': '/logos/openai.png',
  'gpt': '/logos/openai.png',
  'chatgpt': '/logos/openai.png',
  'anthropic': '/logos/anthropic.png',
  'claude': '/logos/anthropic.png',
  'github': '/logos/github.svg',
  'gitlab': '/logos/gitlab.svg',
  'git': '/logos/git.svg',
  'jira': '/logos/jira.png',
  'firebase': '/logos/firebase.png',
  'mongodb': '/logos/mongodb.png',
  'postgres': '/logos/postgres.png',
  'twilio': '/logos/twilio.png',
  'sendgrid': '/logos/sendgrid.png',
  'email': '/logos/email.png',
  'mail': '/logos/email.png',
  'stripe': '/logos/stripe.png',
  'hubspot': '/logos/hubspot.png',
  'salesforce': '/logos/salesforce.png',
  'dropbox': '/logos/dropbox.svg',
  'webhook': '/logos/webhook.png',
  'http': '/logos/http.png',
  'api': '/logos/api.png',
  'cron': '/logos/clock.png',
  'schedule': '/logos/clock.png',
  'shopify': '/logos/shopify.svg',
  'code': '/logos/code.png',
  'javascript': '/logos/javascript.png',
  'python': '/logos/python.png',
  'kafka': '/logos/kafka.svg',
  'oracle': '/logos/oracle.svg',
};

const SERVICE_KEYWORDS = Object.keys(SERVICE_ICON_MAP).sort((a, b) => b.length - a.length);

function extractServiceFromName(name: string): string | null {
  if (!name) return null;
  const normalized = name.toLowerCase().replace(/[\s\-_]/g, '');
  for (const service of SERVICE_KEYWORDS) {
    if (normalized.includes(service)) return service;
  }
  return null;
}

function getServiceIconUrl(nodeName: string): string | null {
  const service = extractServiceFromName(nodeName);
  if (service && SERVICE_ICON_MAP[service]) return SERVICE_ICON_MAP[service];
  return null;
}

// ============================================================================
// NODE ICON COMPONENT
// ============================================================================

interface NodeIconProps {
  icon: React.ReactNode | string | undefined;
  nodeName: string;
  disabled?: boolean;
  isTrigger?: boolean;
  isConfiguration?: boolean;
}

function NodeIcon({ icon, nodeName, disabled, isTrigger, isConfiguration }: NodeIconProps) {
  const [imgError, setImgError] = useState(false);
  const serviceIconUrl = useMemo(() => getServiceIconUrl(nodeName), [nodeName]);

  const renderIconContent = () => {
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
          onError={(e) => {
            (e.target as HTMLImageElement).style.display = 'none';
          }}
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
// MAIN COMPONENT
// ============================================================================

function N8nNodeRenderer({ data, selected, id }: NodeProps<N8nNodeData>) {
  // 🔥 FIX: Usar useStore para subscribirse a cambios de edges
  // Esto hace que el componente se re-renderice cuando las edges cambian
  const edges = useStore((state) => state.edges);
  
  // 🔥 NUEVO: Estado de hover del NODO completo
  const [isNodeHovered, setIsNodeHovered] = useState(false);
  
  // Computed Values
  const isDisabled = data.disabled ?? false;
  const isTrigger = data.render?.options?.trigger ?? false;
  const isConfiguration = data.render?.options?.configuration ?? false;
  const hasWarning = data.render?.options?.dirtiness !== undefined;
  const isReadOnly = data.isReadOnly ?? false;
  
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
  
  // 🔥 FIX: Ahora connectionCounts se recalcula cuando edges cambian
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

  // Strikethrough visible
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
    ].filter(Boolean).join(' ');
  }, [
    selected, isNodeHovered, isDisabled, isTrigger, isConfiguration, 
    isRunning, isWaitingForNext, isWaiting, executionStatus, 
    hasRunData, hasPinnedData, hasWarning,
    hasValidationError, hasValidationSuccess, hasValidationWarning
  ]);

  // Render
  return (
    <div 
      className={containerClasses} 
      data-node-id={id}
      data-validation-state={validationState}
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

      {/* Output Handles - 🔥 SIEMPRE VISIBLE si no está conectado */}
      {outputs.map((output, idx) => {
        const handleId = createCanvasConnectionHandleString({
          mode: CanvasConnectionMode.Output,
          type: output.type,
          index: output.index ?? idx,
        });
        
        const isConnected = (connectionCounts.outputs[handleId] || 0) > 0;
        
        return (
          <div 
            key={handleId} 
            className={styles.outputHandleWrapper}
          >
            {/* Handle real de ReactFlow */}
            <Handle
              id={handleId}
              type="source"
              position={Position.Right}
              className={styles.handleOutput}
              isConnectable={!isReadOnly}
            />
            
            {/* 🔥 Plus button - SIEMPRE VISIBLE si no está conectado */}
            {!isConnected && !isReadOnly && (
              <div 
                className={`${styles.plusButton} ${styles.visible}`}
                onClick={(e) => { e.stopPropagation(); handleAddClick(handleId); }}
              >
                {/* Línea que conecta el dot con el botón + */}
                <div className={styles.plusLine} />
                
                {/* Botón circular con + */}
                <button 
                  className={styles.plusCircle}
                  type="button"
                  title="Add node"
                >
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
    </div>
  );
}

export default memo(N8nNodeRenderer);