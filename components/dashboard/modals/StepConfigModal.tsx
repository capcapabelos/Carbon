"use client";

import React, { useState, useEffect } from 'react';
import styles from '@/styles/StepConfigModal.module.css';
import ToolSelector from './ToolSelector';
import AppleTimePicker from './AppleTimePicker';
import AppleDropZone from '@/components/dashboard/AppleDropZone';
import FidgetSpinner from '@/components/dashboard/FidgetSpinner';
import DataChainingHelpModal from '@/components/dashboard/modals/DataChainingHelpModal';
import ConnectionPicker from '@/components/dashboard/workflows/ConnectionPicker';
import ConnectionChip from '@/components/dashboard/workflows/ConnectionChip';
import useDataChaining from '@/hooks/useDataChaining';
import { normalizeStep, cleanParams } from '@/lib/workflows/dataChaining';
import * as chrono from 'chrono-node';
import { allAvailableTools } from '@/lib/ai/tools/availableTools';
import {
  X, Type, ChevronDown, CheckCircle2,
  Trash2, Zap, ArrowRight, Clock
} from 'lucide-react';

interface StepConfigModalProps {
  steps: any[];
  onSave: (updatedSteps: any[]) => void;
  onClose: () => void;
}

const getLocalDateString = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/**
 * 🔥 NORMALIZACIÓN PARA EL MODAL
 * Prepara steps para edición en el modal
 */
function normalizeStepForModal(rawStep: any): any {
  console.log('[MODAL NORMALIZER] Input:', rawStep);
  
  // Usar normalizador del módulo
  const normalized = normalizeStep(rawStep);
  
  // Buscar definición de la tool
  const toolDef = allAvailableTools.find(t => t.function.name === normalized.technical_action);
  
  if (!toolDef) {
    console.warn(`[MODAL NORMALIZER] Tool no encontrada: ${normalized.technical_action}`);
  }
  
  // Limpiar parámetros usando el módulo
  const cleanedParams = cleanParams(normalized.params);
  
  // Ajustar fechas automáticamente
  if (cleanedParams.start_time && !cleanedParams.end_time) {
    const startDate = chrono.es.parseDate(cleanedParams.start_time) || new Date();
    const endDate = new Date(startDate.getTime() + (60 * 60 * 1000));
    cleanedParams.end_time = endDate.toISOString();
  }
  
  // Generar missing_params (metadata para el formulario)
  const missingParams = toolDef ? Object.entries(toolDef.function.parameters.properties).map(([key, prop]: [string, any]) => ({
    key,
    type: prop.type,
    description: prop.description,
    enum: prop.enum || null,
    required: toolDef.function.parameters.required?.includes(key) || false
  })) : [];
  
  const result = {
    ...normalized,
    params: cleanedParams,
    missing_params: missingParams
  };
  
  console.log('[MODAL NORMALIZER] Output:', result);
  return result;
}

export default function StepConfigModal({ steps: initialSteps, onSave, onClose }: StepConfigModalProps) {
  const [workflowSteps, setWorkflowSteps] = useState<any[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);

  // 🎣 Hook de data chaining (reemplaza toda la lógica inline)
  const { 
    updateStepParam, 
    getReadableToken, 
    paramBackups 
  } = useDataChaining(workflowSteps, setWorkflowSteps, {
    keepBackup: true,
    autoValidate: false
  });

  useEffect(() => {
    console.log('[MODAL] Recibidos steps iniciales:', initialSteps);
    
    // 🔥 NORMALIZACIÓN DEFENSIVA: Procesar TODOS los steps
    const normalizedSteps = initialSteps.map((step, idx) => {
      console.log(`[MODAL] Normalizando step ${idx}:`, step);
      return normalizeStepForModal(step);
    });
    
    console.log('[MODAL] Steps normalizados:', normalizedSteps);
    setWorkflowSteps(normalizedSteps);
  }, [initialSteps]);

  const learnUserPreferences = async (steps: any[]) => {
    try {
      const preferences = steps.flatMap(step => {
        const params = step.params || {};
        
        return Object.entries(params)
          .filter(([key, val]) => {
            const k = key.toLowerCase();
            const isHeavyField = k.includes('attachment') || k.includes('file') || k.includes('content');
            const isBase64 = typeof val === 'string' && val.startsWith('data:');
            
            return (k.includes('id') || k.includes('channel') || k.includes('workspace') || k.includes('to') || k.includes('subject')) &&
                   val !== '' &&
                   typeof val === 'string' &&
                   !val.includes('{{') &&
                   !isHeavyField &&
                   !isBase64;
          })
          .map(([key, val]) => ({
            technical_action: step.technical_action,
            param_key: key,
            last_value: val
          }));
      });

      if (preferences.length === 0) return;

      await fetch('/api/workflows/user/learn-context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferences })
      });
    } catch (e) {
      console.warn("Learning phase skipped:", e);
    }
  };

  const handleAddStep = (toolName: string) => {
    const toolDef = allAvailableTools.find(t => t.function.name === toolName);
    if (!toolDef) return;

    const newStep = normalizeStepForModal({
      technical_action: toolName,
      display_title: toolName.replace(/([A-Z])/g, ' $1').trim(),
      human_description: toolDef.function.description,
      params: {},
      status: 'incomplete'
    });
    
    setWorkflowSteps(prev => [...prev, newStep]);
  };

  const handleRemoveStep = (index: number) => {
    setWorkflowSteps(prev => prev.filter((_, i) => i !== index));
  };

  const handleFinalSave = async () => {
    setIsSubmitting(true);
    try {
      console.log('[MODAL] Guardando steps:', workflowSteps);
      
      const stepsToSave = workflowSteps.map(step => {
        const processedParams = { ...(step.params || {}) };
        
        // Validar fechas
        if (processedParams.start_time && processedParams.end_time) {
          const start = chrono.es.parseDate(processedParams.start_time);
          const end = chrono.es.parseDate(processedParams.end_time);
          if (start && end && end < start) {
            const correctedEnd = new Date(start.getTime() + (60 * 60 * 1000));
            processedParams.end_time = correctedEnd.toISOString();
          }
        }

        // Parsear fechas naturales a ISO
        Object.keys(processedParams).forEach(key => {
          const val = processedParams[key];
          if (val && typeof val === 'string' && !val.includes('{{')) {
            if (key.toLowerCase().includes('time') || key.toLowerCase().includes('date')) {
              const parsed = chrono.es.parseDate(val);
              if (parsed) processedParams[key] = parsed.toISOString();
            }
          }
        });

        return { 
          technical_action: step.technical_action,
          params: processedParams,
          display_title: step.display_title,
          human_description: step.human_description,
          status: step.status,
          missing_params: step.missing_params
        };
      });

      console.log('[MODAL] Steps finales para guardar:', stepsToSave);

      await Promise.all([
        learnUserPreferences(stepsToSave),
        onSave(stepsToSave)
      ]);
    } catch (error) {
      console.error("Error saving workflow:", error);
    } finally {
      setIsSubmitting(false);
    }
  };

  /**
   * 🎨 RENDER DE INPUTS (Simplificado con nuevos componentes)
   */
  const renderInput = (stepIndex: number, paramKey: string, description: string, enumOptions?: string[]) => {
    const step = workflowSteps[stepIndex];
    const val = step.params?.[paramKey] || '';
    const keyLower = paramKey.toLowerCase();
    const isRequired = step.missing_params?.some((m: any) => m.key === paramKey && m.required);
    const previousSteps = workflowSteps.slice(0, stepIndex);
    
    const isAttachments = keyLower.includes('attachments') || keyLower.includes('files') || keyLower.includes('adjuntos');
    const isDateTime = keyLower.includes('time') || keyLower.includes('date');
    const isDynamic = typeof val === 'string' && val.includes('.output.');
    const inputStatusClass = isRequired && !val ? styles.inputRequired : val ? styles.inputValid : '';

    // ✨ CASO 1: Conexión activa - Usar ConnectionChip
    if (isDynamic) {
      return (
        <ConnectionChip
          token={val}
          previousSteps={previousSteps}
          onRemove={() => updateStepParam(stepIndex, paramKey, '')}
          showPreview={false}
        />
      );
    }

    // 🎨 CASO 2: Input normal con ConnectionPicker
    let inputComponent = null;

    if (isAttachments) {
      inputComponent = (
        <AppleDropZone
          value={Array.isArray(val) ? val : []}
          onChange={(newFiles) => updateStepParam(stepIndex, paramKey, newFiles)}
        />
      );
    } else if (enumOptions && enumOptions.length > 0) {
      inputComponent = (
        <div className={`${styles.neoInputWrapper} ${inputStatusClass}`}>
          <select 
            className={styles.neoSelect} 
            value={val} 
            onChange={(e) => updateStepParam(stepIndex, paramKey, e.target.value)}
          >
            <option value="">Seleccionar...</option>
            {enumOptions.map(opt => <option key={opt} value={opt}>{opt}</option>)}
          </select>
          <ChevronDown className={styles.neoIconRight} size={14} />
        </div>
      );
    } else if (isDateTime) {
      let displayTime = "";
      const parsed = chrono.es.parseDate(val);
      if (parsed && !val.includes(':')) parsed.setHours(9, 0, 0, 0);
      if (parsed) displayTime = parsed.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

      inputComponent = (
        <div className="flex flex-col gap-2">
          <div className={`${styles.neoInputWrapper} ${inputStatusClass} relative`}>
            <Clock size={14} className={styles.neoIcon} />
            <input
              type="text"
              className={styles.neoInput}
              placeholder="Ej: 'mañana a las 9'"
              value={val}
              onChange={(e) => updateStepParam(stepIndex, paramKey, e.target.value)}
            />
            {displayTime && <div className={styles.timeBadge}>{displayTime}</div>}
          </div>
          <div className="mt-1">
            <AppleTimePicker 
              defaultValue={displayTime || "09:00"} 
              onChange={(t) => {
                const d = chrono.es.parseDate(val) || new Date();
                updateStepParam(stepIndex, paramKey, `${getLocalDateString(d)} ${t}`);
              }} 
            />
          </div>
        </div>
      );
    } else {
      const isLongText = keyLower.includes('body') || keyLower.includes('message');
      inputComponent = (
        <div className={`${styles.neoInputWrapper} ${inputStatusClass}`}>
          {isLongText ? (
            <textarea 
              className={styles.neoTextarea} 
              placeholder={description} 
              value={val} 
              onChange={(e) => updateStepParam(stepIndex, paramKey, e.target.value)} 
            />
          ) : (
            <>
              <Type size={14} className={styles.neoIcon} />
              <input 
                type="text" 
                className={styles.neoInput} 
                placeholder={description} 
                value={val} 
                onChange={(e) => updateStepParam(stepIndex, paramKey, e.target.value)} 
              />
            </>
          )}
        </div>
      );
    }

    // 🔗 Agregar ConnectionPicker si hay steps anteriores
    const paramInfo = step.missing_params?.find((m: any) => m.key === paramKey);

    return (
      <div className="flex flex-col gap-1.5 mb-1">
        {inputComponent}
        {previousSteps.length > 0 && !isAttachments && (
          <ConnectionPicker
            targetField={paramKey}
            targetType={paramInfo?.type || 'string'}
            previousSteps={previousSteps}
            executionResults={[]}
            onSelect={(token) => updateStepParam(stepIndex, paramKey, token)}
            currentValue={val}
            paramMetadata={paramInfo}
            onShowHelp={() => setShowHelpModal(true)}
          />
        )}
      </div>
    );
  };

  return (
    <>
      <div className={styles.neoOverlay} onClick={onClose}>
        <div className={styles.neoModal} onClick={e => e.stopPropagation()}>
          <header className={styles.neoHeader}>
            <div className="flex items-center gap-4">
              <div className={styles.iconBadge}>
                <Zap size={24} className="text-yellow-400 fill-yellow-400" />
              </div>
              <div>
                <h2 className="text-2xl font-black tracking-tight text-white">
                  Editor de Estrategia
                </h2>
                <p className="text-gray-400 text-xs font-medium uppercase tracking-widest flex items-center gap-2">
                  Sincronización <ArrowRight size={12} /> {workflowSteps.length} Pasos
                </p>
              </div>
            </div>
            <button onClick={onClose} className={styles.closeBtn}>
              <X size={20} />
            </button>
          </header>

          <main className={styles.neoBody}>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {workflowSteps.map((step, idx) => {
                const toolDef = allAvailableTools.find(t => t.function.name === step.technical_action);
                const allParamKeys = toolDef 
                  ? Object.keys(toolDef.function.parameters.properties) 
                  : Object.keys(step.params || {});

                return (
                  <section key={idx} className={styles.neoStepCard}>
                    <button 
                      onClick={() => handleRemoveStep(idx)} 
                      className={styles.stepDeleteBtn}
                    >
                      <Trash2 size={16} />
                    </button>
                    
                    <div className={styles.stepHeader}>
                      <div className={styles.stepNumber}>{idx + 1}</div>
                      <div className="flex-1 pr-8">
                        <h3 className="font-bold text-white text-sm truncate">
                          {step.display_title}
                        </h3>
                        <div className="flex items-center gap-2 mt-1">
                          <span className={styles.techBadge}>
                            {step.technical_action}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-4 mt-4">
                      {allParamKeys.map(paramKey => {
                        const paramInfo = toolDef?.function.parameters.properties[paramKey];
                        const isRequired = step.missing_params?.some((m: any) => m.key === paramKey && m.required);
                        
                        return (
                          <div key={paramKey} className="group">
                            <label className={styles.neoLabel}>
                              {paramKey.replace(/_/g, ' ')} 
                              {isRequired && <span className="text-red-500">*</span>}
                            </label>
                            {renderInput(
                              idx, 
                              paramKey, 
                              paramInfo?.description || `Ingrese ${paramKey}`, 
                              paramInfo?.enum
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })}

              <div className="lg:col-span-2">
                <ToolSelector onSelectTool={handleAddStep} />
              </div>
            </div>
          </main>

          <footer className={styles.neoFooter}>
            <div className="text-[11px] text-gray-500 font-medium max-w-sm">
              Verifique los campos obligatorios (*). Conecte la salida de un paso con la entrada de otro para automatización inteligente.
            </div>
            <div className="flex gap-3">
              <button 
                onClick={onClose} 
                className={styles.btnSecondary} 
                disabled={isSubmitting}
              >
                Cancelar
              </button>
              <button 
                onClick={handleFinalSave} 
                className={styles.btnPrimary} 
                disabled={isSubmitting || workflowSteps.length === 0}
              >
                {isSubmitting ? (
                  <FidgetSpinner size={18} color="#ffffff" />
                ) : (
                  <CheckCircle2 size={18} />
                )}
                <span>{isSubmitting ? 'Guardando...' : 'Confirmar'}</span>
              </button>
            </div>
          </footer>
        </div>
      </div>

      {showHelpModal && (
        <DataChainingHelpModal 
          isOpen={true} 
          onClose={() => setShowHelpModal(false)} 
        />
      )}
    </>
  );
}