// components/dashboard/canvas/N8nNodeRenderer.tsx
// Renderizador de nodos custom para ReactFlow - Estilo n8n
// Nodo cuadrado con icono centrado y label debajo

'use client';

import { memo, useCallback, useMemo, useState } from 'react';
import { Handle, Position, type NodeProps, useReactFlow } from 'reactflow';
import { Settings, AlertCircle, Pin, Plus, CheckCircle, XCircle } from 'lucide-react';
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
// SERVICE DETECTION - Detecta servicios desde technical_action o nodeName
// ============================================================================

/**
 * Mapeo de servicios a sus iconos PNG
 */
const SERVICE_ICON_MAP: Record<string, string> = {
  // Google Services
  'gmail': '/logos/gmail.png',
  'googlecalendar': '/logos/google-calendar.png',
  'calendar': '/logos/google-calendar.png',
  'googledrive': '/logos/google-drive.png',
  'drive': '/logos/google-drive.png',
  'googlesheets': '/logos/google-sheets.png',
  'sheets': '/logos/google-sheets.png',
  'googledocs': '/logos/google-docs.png',
  'docs': '/logos/google-docs.png',
  'google': '/logos/google.png',
  
  // Productivity
  'notion': '/logos/notion.png',
  'slack': '/logos/slack.png',
  'discord': '/logos/discord.png',
  'trello': '/logos/trello.png',
  'asana': '/logos/asana.png',
  'airtable': '/logos/airtable.png',
  'linear': '/logos/linear.png',
  'todoist': '/logos/todoist.png',
  'clickup': '/logos/clickup.png',
  
  // AI Services
  'openai': '/logos/openai.png',
  'gpt': '/logos/openai.png',
  'chatgpt': '/logos/openai.png',
  'anthropic': '/logos/anthropic.png',
  'claude': '/logos/anthropic.png',
  'gemini': '/logos/google.png',
  'huggingface': '/logos/huggingface.png',
  'replicate': '/logos/replicate.png',
  
  // Dev Tools
  'github': '/logos/github.png',
  'gitlab': '/logos/gitlab.png',
  'bitbucket': '/logos/bitbucket.png',
  'jira': '/logos/jira.png',
  'vercel': '/logos/vercel.png',
  'netlify': '/logos/netlify.png',
  'supabase': '/logos/supabase.png',
  'firebase': '/logos/firebase.png',
  'mongodb': '/logos/mongodb.png',
  'postgres': '/logos/postgres.png',
  'mysql': '/logos/mysql.png',
  'redis': '/logos/redis.png',
  
  // Communication
  'twilio': '/logos/twilio.png',
  'sendgrid': '/logos/sendgrid.png',
  'mailchimp': '/logos/mailchimp.png',
  'telegram': '/logos/telegram.png',
  'whatsapp': '/logos/whatsapp.png',
  'email': '/logos/email.png',
  'mail': '/logos/email.png',
  'smtp': '/logos/email.png',
  
  // Payments
  'stripe': '/logos/stripe.png',
  'paypal': '/logos/paypal.png',
  'square': '/logos/square.png',
  
  // CRM
  'hubspot': '/logos/hubspot.png',
  'salesforce': '/logos/salesforce.png',
  'pipedrive': '/logos/pipedrive.png',
  'zoho': '/logos/zoho.png',
  
  // Storage
  'dropbox': '/logos/dropbox.png',
  'aws': '/logos/aws.png',
  's3': '/logos/aws.png',
  'azure': '/logos/azure.png',
  'gcs': '/logos/google-cloud.png',
  
  // Social
  'twitter': '/logos/twitter.png',
  'x': '/logos/x.png',
  'facebook': '/logos/facebook.png',
  'instagram': '/logos/instagram.png',
  'linkedin': '/logos/linkedin.png',
  'youtube': '/logos/youtube.png',
  'tiktok': '/logos/tiktok.png',
  'reddit': '/logos/reddit.png',
  
  // Automation / HTTP
  'webhook': '/logos/webhook.png',
  'http': '/logos/http.png',
  'api': '/logos/api.png',
  'rest': '/logos/api.png',
  'graphql': '/logos/graphql.png',
  'cron': '/logos/clock.png',
  'schedule': '/logos/clock.png',
  'trigger': '/logos/trigger.png',
  
  // Utilities
  'code': '/logos/code.png',
  'javascript': '/logos/javascript.png',
  'python': '/logos/python.png',
  'function': '/logos/function.png',
  'filter': '/logos/filter.png',
  'merge': '/logos/merge.png',
  'switch': '/logos/switch.png',
  'if': '/logos/if.png',
  'loop': '/logos/loop.png',
  'wait': '/logos/clock.png',
  'delay': '/logos/clock.png',
};

/**
 * Lista de servicios ordenados por longitud (más largos primero)
 */
const SERVICE_KEYWORDS = Object.keys(SERVICE_ICON_MAP).sort((a, b) => b.length - a.length);

/**
 * Extrae el servicio de un technical_action o nodeName
 */
function extractServiceFromName(name: string): string | null {
  if (!name) return null;
  
  const normalized = name.toLowerCase().replace(/[\s\-_]/g, '');
  
  for (const service of SERVICE_KEYWORDS) {
    if (normalized.includes(service)) {
      return service;
    }
  }
  
  return null;
}

/**
 * Obtiene la URL del icono PNG
 */
function getServiceIconUrl(nodeName: string): string | null {
  const service = extractServiceFromName(nodeName);
  
  if (service && SERVICE_ICON_MAP[service]) {
    return SERVICE_ICON_MAP[service];
  }
  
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
    // 1. PNG del servicio detectado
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
    
    // 2. URL de imagen desde prop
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
    
    // 3. React element
    if (icon !== null && typeof icon === 'object' && '$$typeof' in icon) {
      return icon;
    }
    
    // 4. Emoji
    if (typeof icon === 'string' && icon.length <= 2) {
      return <span className={styles.emojiIcon}>{icon}</span>;
    }
    
    // 5. Fallback: inicial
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
  const { getEdges } = useReactFlow();
  const [hoveredOutput, setHoveredOutput] = useState<string | null>(null);
  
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
    const edges = getEdges();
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
  }, [getEdges, id]);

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
      isDisabled ? styles.disabled : '',
      isTrigger ? styles.trigger : '',
      isConfiguration ? styles.configuration : '',
      isRunning || isWaitingForNext ? styles.running : '',
      isWaiting || executionStatus === 'waiting' ? styles.waiting : '',
      hasRunData && executionStatus === 'success' ? styles.success : '',
      executionStatus === 'error' ? styles.error : '',
      hasPinnedData ? styles.pinned : '',
      hasWarning ? styles.warning : '',
    ].filter(Boolean).join(' ');
  }, [selected, isDisabled, isTrigger, isConfiguration, isRunning, isWaitingForNext, isWaiting, executionStatus, hasRunData, hasPinnedData, hasWarning]);

  // Render
  return (
    <div 
      className={containerClasses} 
      data-node-id={id}
      onDoubleClick={handleDoubleClick}
      onContextMenu={(e) => e.preventDefault()}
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
      {!isDisabled && (hasPinnedData || hasIssues || hasRunData || executionStatus === 'error') && (
        <div className={styles.statusIcons}>
          {hasPinnedData && <Pin size={12} className={styles.pinnedIcon} />}
          {hasIssues && <AlertCircle size={12} className={styles.issueIcon} />}
          {hasRunData && executionStatus === 'success' && <CheckCircle size={12} className={styles.successIcon} />}
          {executionStatus === 'error' && <XCircle size={12} className={styles.errorIcon} />}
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
        const isHovered = hoveredOutput === handleId;
        
        return (
          <div 
            key={handleId} 
            className={styles.outputHandleWrapper}
            onMouseEnter={() => setHoveredOutput(handleId)}
            onMouseLeave={() => setHoveredOutput(null)}
          >
            <Handle
              id={handleId}
              type="source"
              position={Position.Right}
              className={styles.handleOutput}
              isConnectable={!isReadOnly}
            />
            
            {!isConnected && !isReadOnly && (
              <div 
                className={`${styles.plusButton} ${isHovered ? styles.visible : ''}`}
                onClick={(e) => { e.stopPropagation(); handleAddClick(handleId); }}
              >
                <div className={styles.plusLine} />
                <button className={styles.plusCircle}>
                  <Plus size={10} />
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