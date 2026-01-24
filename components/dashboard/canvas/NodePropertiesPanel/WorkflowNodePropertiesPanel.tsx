// components/dashboard/canvas/NodePropertiesPanel/WorkflowNodePropertiesPanel.tsx
// Panel de propiedades para nodos de workflow
// 
// 🔥 SIMPLIFICADO: Solo muestra campos para editar parámetros
// Los datos fluyen automáticamente entre nodos - el usuario no necesita saberlo

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  X, 
  Settings, 
  ChevronDown, 
  Trash2,
  AlertCircle,
  Zap,
  Bot,
  Copy,
  Clock,
  Type,
  Save,
  Loader2,
  Workflow,
  HelpCircle,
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
  allNodes: Node[];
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

// ============================================================================
// HELPERS
// ============================================================================

const getLocalDateString = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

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
  
  // Inicializar parámetros locales
  useEffect(() => {
    const nodeParams = node.data?.parameters || node.data?.stepParams || node.data?.params || {};
    setLocalParams(nodeParams);
    setHasChanges(false);
  }, [node.id, node.data?.parameters, node.data?.stepParams, node.data?.params]);
  
  // Handler para cambios
  const handleParamChange = useCallback((key: string, value: any) => {
    setLocalParams(prev => ({ ...prev, [key]: value }));
    setHasChanges(true);
  }, []);
  
  // Guardar cambios
  const handleSave = useCallback(async () => {
    if (readOnly || !hasChanges) return;
    
    setIsSaving(true);
    
    try {
      // Actualizar el nodo local
      onUpdateNode(node.id, { 
        parameters: localParams,
        stepParams: localParams,
        params: localParams,
      });
      
      // Sincronizar con Supabase si es parte de un workflow
      if (workflowId && userId) {
        const workflowNodes = allNodes
          .filter(n => 
            n.data?.workflowOrigin?.workflowId === workflowId &&
            n.type === 'n8nNode'
          )
          .sort((a, b) => 
            (a.data?.workflowOrigin?.stepIndex || 0) - (b.data?.workflowOrigin?.stepIndex || 0)
          );
        
        const steps = workflowNodes.map(n => {
          const params = n.id === node.id 
            ? localParams 
            : (n.data?.parameters || n.data?.stepParams || n.data?.params || {});
          
          return {
            technical_action: n.data?.nodeName,
            display_title: n.data?.label,
            params,
            status: Object.keys(params).length > 0 ? 'configured' : 'incomplete',
          };
        });
        
        const response = await fetch('/api/workflows/update-params', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workflowId, steps, userId }),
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
      toast.error('Error al guardar', { description: error.message });
    } finally {
      setIsSaving(false);
    }
  }, [node.id, localParams, workflowId, userId, allNodes, onUpdateNode, readOnly, hasChanges]);
  
  // Keyboard shortcuts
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
  
  // Render field
  const renderField = (param: ParamDefinition) => {
    const value = localParams[param.key] ?? '';
    const keyLower = param.key.toLowerCase();
    
    const isDateTime = keyLower.includes('time') || keyLower.includes('date');
    const isLongText = keyLower.includes('body') || keyLower.includes('message') || keyLower.includes('content');
    const isAttachments = keyLower.includes('attachment') || keyLower.includes('file') || keyLower.includes('adjuntos');
    
    if (isAttachments) {
      return (
        <AppleDropZone
          value={Array.isArray(value) ? value : []}
          onChange={(newFiles) => handleParamChange(param.key, newFiles)}
        />
      );
    }
    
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
    
    if (isDateTime) {
      let displayTime = "";
      const parsed = chrono.es.parseDate(value);
      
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