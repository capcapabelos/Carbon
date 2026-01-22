// components/dashboard/canvas/NodePropertiesPanel/WorkflowNodePropertiesPanel.tsx
// Panel de propiedades especializado para nodos que provienen de un workflow
// Sincroniza cambios con proposed_workflows via /api/workflows/update-params

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  X, 
  Settings, 
  ChevronDown, 
  ChevronRight, 
  Trash2,
  Info,
  AlertCircle,
  Zap,
  Bot,
  Copy,
  Check,
  Link2,
  Clock,
  Type,
  Save,
  Loader2,
  Workflow,
  HelpCircle,
  Unlink,
} from 'lucide-react';
import type { Node } from 'reactflow';
import { toast } from 'sonner';
import * as chrono from 'chrono-node';
import { allAvailableTools } from '@/lib/ai/tools/availableTools';
import AppleTimePicker from '@/components/dashboard/modals/AppleTimePicker';
import AppleDropZone from '@/components/dashboard/AppleDropZone';
import styles from './WorkflowNodePropertiesPanel.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface WorkflowNodePropertiesPanelProps {
  node: Node;
  allNodes: Node[]; // Todos los nodos del canvas para data chaining
  onClose: () => void;
  onUpdateNode: (nodeId: string, data: Partial<any>) => void;
  onDeleteNode?: (nodeId: string) => void;
  onDuplicateNode?: (nodeId: string) => void;
  darkMode?: boolean;
  readOnly?: boolean;
  userId?: string;
}

interface ParamDefinition {
  key: string;
  type: string;
  description: string;
  enum?: string[];
  required: boolean;
}

interface PreviousStepOutput {
  stepIndex: number;
  stepName: string;
  technicalAction: string;
  availableOutputs: string[];
}

// ============================================================================
// HELPERS
// ============================================================================

const getLocalDateString = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// Verificar si un valor es un token de data chaining
function isDataChainingToken(value: any): boolean {
  return typeof value === 'string' && value.includes('.output.');
}

// Obtener nombre legible de un token
function getReadableToken(token: string, previousSteps: PreviousStepOutput[]): string {
  const match = token.match(/step_(\d+)\.output\.(\w+)/);
  if (!match) return token;
  
  const stepIndex = parseInt(match[1]);
  const outputField = match[2];
  const step = previousSteps.find(s => s.stepIndex === stepIndex);
  
  if (step) {
    return `${step.stepName} → ${outputField}`;
  }
  return token;
}

// ============================================================================
// SUB-COMPONENTS
// ============================================================================

// Chip para mostrar conexión de data chaining
function ConnectionChip({ 
  token, 
  previousSteps, 
  onRemove 
}: { 
  token: string; 
  previousSteps: PreviousStepOutput[];
  onRemove: () => void;
}) {
  const readableText = getReadableToken(token, previousSteps);
  
  return (
    <div className={styles.connectionChip}>
      <Link2 size={14} className={styles.connectionIcon} />
      <span className={styles.connectionText}>{readableText}</span>
      <button 
        className={styles.connectionRemove}
        onClick={onRemove}
        type="button"
      >
        <Unlink size={12} />
      </button>
    </div>
  );
}

// Selector de conexiones con steps anteriores
function ConnectionPicker({
  previousSteps,
  onSelect,
  currentValue,
}: {
  previousSteps: PreviousStepOutput[];
  onSelect: (token: string) => void;
  currentValue: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  
  if (previousSteps.length === 0) return null;
  
  return (
    <div className={styles.connectionPicker}>
      <button
        type="button"
        className={styles.connectionPickerBtn}
        onClick={() => setIsOpen(!isOpen)}
      >
        <Link2 size={12} />
        <span>Conectar con paso anterior</span>
        <ChevronDown size={12} className={isOpen ? styles.rotated : ''} />
      </button>
      
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className={styles.connectionDropdown}
          >
            {previousSteps.map((step) => (
              <div key={step.stepIndex} className={styles.connectionStep}>
                <div className={styles.connectionStepHeader}>
                  <span className={styles.connectionStepNumber}>{step.stepIndex + 1}</span>
                  <span className={styles.connectionStepName}>{step.stepName}</span>
                </div>
                <div className={styles.connectionOutputs}>
                  {step.availableOutputs.map((output) => {
                    const token = `step_${step.stepIndex}.output.${output}`;
                    const isSelected = currentValue === token;
                    
                    return (
                      <button
                        key={output}
                        type="button"
                        className={`${styles.connectionOutput} ${isSelected ? styles.selected : ''}`}
                        onClick={() => {
                          onSelect(token);
                          setIsOpen(false);
                        }}
                      >
                        <span>{output}</span>
                        {isSelected && <Check size={12} />}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export function WorkflowNodePropertiesPanel({
  node,
  allNodes,
  onClose,
  onUpdateNode,
  onDeleteNode,
  onDuplicateNode,
  darkMode = false,
  readOnly = false,
  userId,
}: WorkflowNodePropertiesPanelProps) {
  const [isSaving, setIsSaving] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);
  const [localParams, setLocalParams] = useState<Record<string, any>>({});
  const modalRef = useRef<HTMLDivElement>(null);
  
  // Extraer info del workflow origin
  const workflowOrigin = node.data?.workflowOrigin;
  const workflowId = workflowOrigin?.workflowId;
  const workflowName = workflowOrigin?.workflowName;
  const stepIndex = workflowOrigin?.stepIndex ?? 0;
  
  // Obtener definición de la tool
  const technicalAction = node.data?.nodeName;
  const toolDef = useMemo(() => 
    allAvailableTools.find(t => t.function.name === technicalAction),
    [technicalAction]
  );
  
  // Generar definiciones de parámetros
  const paramDefinitions = useMemo((): ParamDefinition[] => {
    if (!toolDef) return [];
    
    const props = toolDef.function.parameters.properties || {};
    const required = toolDef.function.parameters.required || [];
    
    return Object.entries(props).map(([key, prop]: [string, any]) => ({
      key,
      type: prop.type || 'string',
      description: prop.description || '',
      enum: prop.enum,
      required: required.includes(key),
    }));
  }, [toolDef]);
  
  // Inicializar parámetros locales desde el nodo
  useEffect(() => {
    const nodeParams = node.data?.parameters || node.data?.stepParams || {};
    setLocalParams(nodeParams);
    setHasChanges(false);
  }, [node.id, node.data?.parameters, node.data?.stepParams]);
  
  // Obtener steps anteriores para data chaining
  const previousSteps = useMemo((): PreviousStepOutput[] => {
    if (!workflowId) return [];
    
    // Filtrar nodos del mismo workflow con stepIndex menor
    const workflowNodes = allNodes
      .filter(n => 
        n.data?.workflowOrigin?.workflowId === workflowId &&
        n.data?.workflowOrigin?.stepIndex < stepIndex &&
        n.type === 'n8nNode'
      )
      .sort((a, b) => 
        (a.data?.workflowOrigin?.stepIndex || 0) - (b.data?.workflowOrigin?.stepIndex || 0)
      );
    
    return workflowNodes.map(n => {
      const sIndex = n.data?.workflowOrigin?.stepIndex || 0;
      const tAction = n.data?.nodeName || '';
      
      // Determinar outputs disponibles según el tipo de acción
      let outputs = ['result', 'data', 'id'];
      
      if (tAction.includes('email') || tAction.includes('gmail')) {
        outputs = ['message_id', 'thread_id', 'subject', 'body'];
      } else if (tAction.includes('calendar')) {
        outputs = ['event_id', 'html_link', 'start', 'end'];
      } else if (tAction.includes('slack')) {
        outputs = ['message_ts', 'channel', 'text'];
      } else if (tAction.includes('notion')) {
        outputs = ['page_id', 'url', 'title'];
      }
      
      return {
        stepIndex: sIndex,
        stepName: n.data?.label || `Step ${sIndex + 1}`,
        technicalAction: tAction,
        availableOutputs: outputs,
      };
    });
  }, [allNodes, workflowId, stepIndex]);
  
  // Handler para cambios de parámetros
  const handleParamChange = useCallback((key: string, value: any) => {
    setLocalParams(prev => ({ ...prev, [key]: value }));
    setHasChanges(true);
  }, []);
  
  // Guardar cambios en el nodo y en Supabase
  const handleSave = useCallback(async () => {
    if (readOnly || !hasChanges) return;
    
    setIsSaving(true);
    
    try {
      // 1. Actualizar el nodo local
      onUpdateNode(node.id, { 
        parameters: localParams,
        stepParams: localParams, // Mantener compatibilidad
      });
      
      // 2. Si es parte de un workflow, sincronizar con Supabase
      if (workflowId && userId) {
        // Obtener todos los steps del workflow desde los nodos
        const workflowNodes = allNodes
          .filter(n => 
            n.data?.workflowOrigin?.workflowId === workflowId &&
            n.type === 'n8nNode'
          )
          .sort((a, b) => 
            (a.data?.workflowOrigin?.stepIndex || 0) - (b.data?.workflowOrigin?.stepIndex || 0)
          );
        
        const steps = workflowNodes.map(n => {
          const sIndex = n.data?.workflowOrigin?.stepIndex || 0;
          // Usar localParams para el nodo actual, params guardados para otros
          const params = n.id === node.id 
            ? localParams 
            : (n.data?.parameters || n.data?.stepParams || {});
          
          return {
            technical_action: n.data?.nodeName,
            display_title: n.data?.label,
            params,
            status: Object.keys(params).length > 0 ? 'configured' : 'incomplete',
          };
        });
        
        console.log('📤 Syncing workflow steps to Supabase:', { workflowId, steps });
        
        const response = await fetch('/api/workflows/update-params', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ 
            workflowId, 
            steps, 
            userId 
          }),
        });
        
        if (!response.ok) {
          const error = await response.json();
          throw new Error(error.error || 'Error al sincronizar');
        }
        
        const result = await response.json();
        
        if (result.isReady) {
          toast.success('¡Configuración completa!', {
            description: 'El workflow está listo para ejecutar',
            icon: '✅',
          });
        } else {
          toast.info('Progreso guardado', {
            description: 'Aún faltan campos por configurar',
            icon: '💾',
          });
        }
      }
      
      setHasChanges(false);
      
    } catch (error: any) {
      console.error('Error saving params:', error);
      toast.error('Error al guardar', {
        description: error.message,
      });
    } finally {
      setIsSaving(false);
    }
  }, [node.id, localParams, workflowId, userId, allNodes, onUpdateNode, readOnly, hasChanges]);
  
  // Close on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, handleSave]);
  
  // Render de campo según tipo
  const renderField = (param: ParamDefinition) => {
    const value = localParams[param.key] ?? '';
    const keyLower = param.key.toLowerCase();
    
    const isDateTime = keyLower.includes('time') || keyLower.includes('date');
    const isLongText = keyLower.includes('body') || keyLower.includes('message') || keyLower.includes('content');
    const isAttachments = keyLower.includes('attachment') || keyLower.includes('file') || keyLower.includes('adjuntos');
    
    // Si es un token de data chaining, mostrar chip
    if (isDataChainingToken(value)) {
      return (
        <ConnectionChip
          token={value}
          previousSteps={previousSteps}
          onRemove={() => handleParamChange(param.key, '')}
        />
      );
    }
    
    // 🎨 CASO: Attachments/Files - Usar AppleDropZone
    if (isAttachments) {
      return (
        <AppleDropZone
          value={Array.isArray(value) ? value : []}
          onChange={(newFiles) => handleParamChange(param.key, newFiles)}
        />
      );
    }
    
    // Input normal según tipo
    if (param.enum && param.enum.length > 0) {
      return (
        <div className={styles.selectWrapper}>
          <select
            className={styles.select}
            value={value}
            onChange={(e) => handleParamChange(param.key, e.target.value)}
            disabled={readOnly}
          >
            <option value="">Seleccionar...</option>
            {param.enum.map(opt => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
          <ChevronDown size={14} className={styles.selectIcon} />
        </div>
      );
    }
    
    // 🎨 CASO: DateTime - Usar AppleTimePicker
    if (isDateTime) {
      let displayTime = "";
      const parsed = chrono.es.parseDate(value);
      
      // Si no tiene hora específica, setear 9:00 por defecto
      if (parsed && !value.includes(':')) {
        parsed.setHours(9, 0, 0, 0);
      }
      
      if (parsed) {
        displayTime = parsed.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
      }
      
      return (
        <div className={styles.dateTimeField}>
          <div className={styles.inputWrapper}>
            <Clock size={14} className={styles.inputIcon} />
            <input
              type="text"
              className={styles.input}
              placeholder="Ej: 'mañana a las 9'"
              value={value}
              onChange={(e) => handleParamChange(param.key, e.target.value)}
              disabled={readOnly}
            />
            {displayTime && (
              <span className={styles.timeBadge}>{displayTime}</span>
            )}
          </div>
          {/* AppleTimePicker integrado */}
          <div className={styles.timePickerWrapper}>
            <AppleTimePicker 
              defaultValue={displayTime || "09:00"} 
              onChange={(t) => {
                const d = chrono.es.parseDate(value) || new Date();
                handleParamChange(param.key, `${getLocalDateString(d)} ${t}`);
              }} 
            />
          </div>
        </div>
      );
    }
    
    if (isLongText) {
      return (
        <textarea
          className={styles.textarea}
          placeholder={param.description}
          value={value}
          onChange={(e) => handleParamChange(param.key, e.target.value)}
          disabled={readOnly}
          rows={4}
        />
      );
    }
    
    // Input de texto normal
    return (
      <div className={styles.inputWrapper}>
        <Type size={14} className={styles.inputIcon} />
        <input
          type={param.type === 'number' ? 'number' : 'text'}
          className={styles.input}
          placeholder={param.description}
          value={value}
          onChange={(e) => handleParamChange(param.key, e.target.value)}
          disabled={readOnly}
        />
      </div>
    );
  };

  const isTrigger = technicalAction?.toLowerCase().includes('trigger');
  const isAI = technicalAction?.toLowerCase().includes('ai') || 
               technicalAction?.toLowerCase().includes('langchain');

  return (
    <AnimatePresence>
      <motion.div
        className={styles.overlay}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
      >
        <motion.div
          ref={modalRef}
          className={`${styles.modal} ${darkMode ? styles.dark : ''}`}
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          transition={{ type: 'spring', damping: 25, stiffness: 300 }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className={styles.header}>
            <div className={styles.headerIcon}>
              {node.data?.icon ? (
                <span className={styles.iconEmoji}>{node.data.icon}</span>
              ) : (
                <Settings size={24} />
              )}
            </div>
            
            <div className={styles.headerInfo}>
              <h2 className={styles.title}>{node.data?.label || 'Node'}</h2>
              <div className={styles.subtitleRow}>
                <span className={styles.techBadge}>{technicalAction}</span>
                {workflowName && (
                  <span className={styles.workflowBadge}>
                    <Workflow size={12} />
                    {workflowName}
                  </span>
                )}
              </div>
            </div>
            
            <div className={styles.headerBadges}>
              {isTrigger && (
                <span className={styles.badgeTrigger}>
                  <Zap size={12} />
                  Trigger
                </span>
              )}
              {isAI && (
                <span className={styles.badgeAI}>
                  <Bot size={12} />
                  AI
                </span>
              )}
              <span className={styles.stepBadge}>
                Paso {stepIndex + 1}
              </span>
            </div>
            
            <button className={styles.closeBtn} onClick={onClose}>
              <X size={20} />
            </button>
          </div>

          {/* Quick Actions */}
          <div className={styles.actions}>
            {onDuplicateNode && (
              <button 
                className={styles.actionBtn}
                onClick={() => onDuplicateNode(node.id)}
                disabled={readOnly}
              >
                <Copy size={16} />
                <span>Duplicar</span>
              </button>
            )}
            {onDeleteNode && (
              <button 
                className={`${styles.actionBtn} ${styles.danger}`}
                onClick={() => {
                  onDeleteNode(node.id);
                  onClose();
                }}
                disabled={readOnly}
              >
                <Trash2 size={16} />
                <span>Eliminar</span>
              </button>
            )}
          </div>

          {/* Content */}
          <div className={styles.content}>
            {paramDefinitions.length === 0 ? (
              <div className={styles.empty}>
                <div className={styles.emptyIcon}>
                  <Settings size={32} />
                </div>
                <p>Sin configuración necesaria</p>
                <span>Este nodo funciona sin parámetros adicionales</span>
              </div>
            ) : (
              <div className={styles.fields}>
                {paramDefinitions.map((param) => (
                  <div key={param.key} className={styles.field}>
                    <div className={styles.fieldHeader}>
                      <label className={styles.fieldLabel}>
                        {param.key.replace(/_/g, ' ')}
                        {param.required && <span className={styles.required}>*</span>}
                      </label>
                      {param.description && (
                        <button 
                          type="button"
                          className={styles.helpBtn}
                          title={param.description}
                        >
                          <HelpCircle size={14} />
                        </button>
                      )}
                    </div>
                    
                    {renderField(param)}
                    
                    {/* Connection Picker para data chaining */}
                    {previousSteps.length > 0 && !isDataChainingToken(localParams[param.key]) && (
                      <ConnectionPicker
                        previousSteps={previousSteps}
                        onSelect={(token) => handleParamChange(param.key, token)}
                        currentValue={localParams[param.key] || ''}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className={styles.footer}>
            <div className={styles.footerInfo}>
              {hasChanges && (
                <span className={styles.unsavedIndicator}>
                  <AlertCircle size={14} />
                  Cambios sin guardar
                </span>
              )}
            </div>
            
            <div className={styles.footerActions}>
              <button 
                className={styles.btnSecondary}
                onClick={onClose}
                disabled={isSaving}
              >
                Cancelar
              </button>
              <button 
                className={styles.btnPrimary}
                onClick={handleSave}
                disabled={isSaving || readOnly || !hasChanges}
              >
                {isSaving ? (
                  <>
                    <Loader2 size={16} className={styles.spinner} />
                    <span>Guardando...</span>
                  </>
                ) : (
                  <>
                    <Save size={16} />
                    <span>Guardar</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

export default WorkflowNodePropertiesPanel;