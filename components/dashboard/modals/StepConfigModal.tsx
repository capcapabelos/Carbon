"use client";

import React, { useState, useEffect, useCallback } from 'react';
import styles from '@/styles/StepConfigModal.module.css';
import ToolSelector from './ToolSelector';
import AppleTimePicker from './AppleTimePicker';
import AppleDropZone from '@/components/dashboard/AppleDropZone';
import FidgetSpinner from '@/components/dashboard/FidgetSpinner';
// IMPORTACIÓN NUEVA: El modal de ayuda que creaste
import DataChainingHelpModal from '@/components/dashboard/modals/DataChainingHelpModal'; 
import * as chrono from 'chrono-node';
import { allAvailableTools } from '@/lib/ai/tools/availableTools';
import {
  X, Type, ChevronDown, CheckCircle2,
  Trash2, Zap, ArrowRight, Clock,
  Link2, Unlink, Info, Sparkles // Añadido Sparkles para feedback visual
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

export default function StepConfigModal({ steps: initialSteps, onSave, onClose }: StepConfigModalProps) {
  const [workflowSteps, setWorkflowSteps] = useState<any[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  
  // ESTADO NUEVO: Controla la visibilidad del modal de ayuda
  const [showHelpModal, setShowHelpModal] = useState(false);

  // MEJORA: Buffer de respaldo para no perder el texto manual del usuario
  const [paramBackups, setParamBackups] = useState<Record<string, string>>({});

  useEffect(() => {
    const hydrated = initialSteps.map((step) => {
      const cleanParams = { ...step.params };

      if (cleanParams.start_time && !cleanParams.end_time) {
        const startDate = chrono.es.parseDate(cleanParams.start_time) || new Date();
        const endDate = new Date(startDate.getTime() + (60 * 60 * 1000));
        cleanParams.end_time = endDate.toISOString();
      }

      Object.keys(cleanParams).forEach(key => {
        const val = cleanParams[key];
        if (typeof val === 'string') {
          if (val.includes('{{REQUIRES_INPUT}}') || val.includes('{{MISSING}}') || val.includes('your_workspace_id')) {
            cleanParams[key] = '';
          }
          else if (val.includes('{{') && !val.includes('.output.')) {
            cleanParams[key] = val.replace(/\{\{|\}\}/g, '').trim();
          }
        }
      });
      return { ...step, params: cleanParams };
    });
    setWorkflowSteps(hydrated);
  }, [initialSteps]);

  /**
   * MEJORA: Aprendizaje Inteligente Filtrado
   * Evita que el sistema aprenda archivos Base64 o datos pesados.
   */
  const learnUserPreferences = async (steps: any[]) => {
    try {
      const preferences = steps.flatMap(step =>
        Object.entries(step.params)
          .filter(([key, val]) => {
            const k = key.toLowerCase();
            // Filtramos explícitamente adjuntos y valores masivos para no saturar el contexto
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
          }))
      );

      if (preferences.length === 0) return;

      await fetch('/api/worklows/user/learn-context', {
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

    const newStep = {
      display_title: toolName.replace(/([A-Z])/g, ' $1').trim(),
      human_description: toolDef.function.description,
      technical_action: toolName,
      status: 'incomplete',
      params: {},
      missing_params: Object.entries(toolDef.function.parameters.properties).map(([key, prop]: [string, any]) => ({
        key,
        type: prop.type,
        description: prop.description,
        enum: prop.enum || null
      }))
    };
    setWorkflowSteps(prev => [...prev, newStep]);
  };

  const handleRemoveStep = (index: number) => {
    setWorkflowSteps(prev => prev.filter((_, i) => i !== index));
  };

  // MEJORA: Lógica de actualización con memoria de respaldo
  const updateStepParam = useCallback((stepIndex: number, paramKey: string, value: any) => {
    setWorkflowSteps(prev => {
      const currentStep = prev[stepIndex];
      const currentValue = currentStep?.params[paramKey] || '';
      const backupKey = `${stepIndex}-${paramKey}`;

      // Si estamos conectando una variable dinámica, guardamos el texto manual actual
      if (typeof value === 'string' && value.includes('.output.')) {
        if (typeof currentValue === 'string' && !currentValue.includes('.output.') && currentValue !== '') {
          setParamBackups(pb => ({ ...pb, [backupKey]: currentValue }));
        }
      }

      // Si estamos desconectando (valor vacío), restauramos el backup si existe
      let finalValue = value;
      if (finalValue === '' || finalValue === null) {
        if (paramBackups[backupKey]) {
          finalValue = paramBackups[backupKey];
        }
      }

      if (currentStep?.params[paramKey] === finalValue) return prev;
      const newSteps = [...prev];
      newSteps[stepIndex] = {
        ...newSteps[stepIndex],
        params: { ...newSteps[stepIndex].params, [paramKey]: finalValue }
      };
      return newSteps;
    });
  }, [paramBackups]);

  const handleFinalSave = async () => {
    setIsSubmitting(true);
    try {
      const stepsToSave = workflowSteps.map(step => {
          const processedParams = { ...step.params };
          
          // Procesamiento de fechas
          if (processedParams.start_time && processedParams.end_time) {
            const start = chrono.es.parseDate(processedParams.start_time);
            const end = chrono.es.parseDate(processedParams.end_time);
            if (start && end && end < start) {
              const correctedEnd = new Date(start.getTime() + (60 * 60 * 1000));
              processedParams.end_time = correctedEnd.toISOString();
            }
          }

          Object.keys(processedParams).forEach(key => {
              const val = processedParams[key];
              // Si es una fecha y no es dinámica, la convertimos a ISO
              if (val && typeof val === 'string' && !val.includes('{{')) {
                if (key.toLowerCase().includes('time') || key.toLowerCase().includes('date')) {
                    const parsed = chrono.es.parseDate(val);
                    if (parsed) processedParams[key] = parsed.toISOString();
                }
              }
          });
          return { ...step, params: processedParams };
      });

      // Ejecutamos el aprendizaje y el guardado en paralelo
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

  const getReadableToken = (token: string, previousSteps: any[]) => {
    try {
        const clean = token.replace(/{{|}}/g, '');
        const parts = clean.split('.output.');
        if (parts.length === 2) {
            const stepIdx = parseInt(parts[0].replace('step_', ''));
            const key = parts[1];
            const stepTitle = previousSteps[stepIdx]?.display_title || `Paso ${stepIdx + 1}`;
            
            const friendlyKeyMap: Record<string, string> = {
                'id': 'ID del Resultado',
                'url': 'Enlace Generado',
                'text': 'Contenido de Texto',
                'file_url': 'Archivo Adjunto'
            };

            return {
                title: stepTitle,
                subtitle: friendlyKeyMap[key] || key,
                stepIndex: stepIdx + 1
            };
        }
    } catch (e) { return null; }
    return null;
  };

  const renderInput = (stepIndex: number, paramKey: string, description: string, enumOptions?: string[]) => {
    const step = workflowSteps[stepIndex];
    const val = step.params?.[paramKey] || '';
    const keyLower = paramKey.toLowerCase();
    const isRequired = step.missing_params?.some((m: any) => m.key === paramKey);
    const previousSteps = workflowSteps.slice(0, stepIndex);
    
    // MEJORA: Detección de Archivos Adjuntos
    const isAttachments = keyLower.includes('attachments') || keyLower.includes('files') || keyLower.includes('adjuntos');
    const isDateTime = keyLower.includes('time') || keyLower.includes('date');
    const isDynamic = typeof val === 'string' && val.includes('.output.');
    const readableToken = isDynamic ? getReadableToken(val, previousSteps) : null;
    const inputStatusClass = isRequired && !val ? styles.inputRequired : val ? styles.inputValid : '';

    // 1. RENDER DE DATO VINCULADO (CHIP) - Mejorado con backup info
    if (isDynamic && readableToken) {
        const hasBackup = !!paramBackups[`${stepIndex}-${paramKey}`];
        return (
            <div className={styles.dynamicChipWrapper}>
                <div className={styles.dynamicChipIcon}><Sparkles size={14} className="text-purple-400" /></div>
                <div className="flex flex-col flex-1 min-w-0">
                    <span className="text-[10px] text-purple-300 font-bold uppercase tracking-wider">Conexión Inteligente Activa</span>
                    <span className="text-sm font-semibold text-white truncate">
                        {readableToken.title} <span className="text-gray-500 mx-1">/</span> {readableToken.subtitle}
                    </span>
                    {hasBackup && (
                        <span className="text-[9px] text-gray-500 italic mt-0.5"></span>
                    )}
                </div>
                <button onClick={() => updateStepParam(stepIndex, paramKey, '')} className={styles.dynamicChipRemove} title="Restaurar valor manual">
                    <Unlink size={14} />
                </button>
            </div>
        );
    }

    // 2. RENDER DE SELECTOR DE VARIABLES (Modificado con Botón de Ayuda Apple Style)
    const variableSelector = previousSteps.length > 0 && !isAttachments && (
      <div className={styles.variableSelectorContainer}>
        {/* Contenedor Flex para separar el link del botón de ayuda */}
        <div className={styles.helpRow}> 
            
            {/* Parte A: El selector funcional */}
            <div className="flex items-center gap-1.5 text-[10px] text-gray-500 font-medium hover:text-purple-400 transition-colors cursor-pointer relative group">
                <Link2 size={12} />
                <span>Conectar dato de paso anterior...</span>
                <select
                    className={styles.variableSelectOverlay}
                    value=""
                    onChange={(e) => updateStepParam(stepIndex, paramKey, e.target.value)}
                >
                    <option value="" disabled>Seleccionar origen de dato...</option>
                    {previousSteps.map((prev, pIdx) => (
                        <optgroup key={pIdx} label={`${pIdx + 1}. ${prev.display_title}`}>
                            <option value={`{{step_${pIdx}.output.id}}`}>🔗 ID (Identificador)</option>
                            <option value={`{{step_${pIdx}.output.url}}`}>🔗 URL (Enlace web)</option>
                            <option value={`{{step_${pIdx}.output.text}}`}>🔗 Texto / Resumen</option>
                        </optgroup>
                    ))}
                </select>
            </div>

            {/* Parte B: El Botón de Ayuda "Apple Disclaimer" */}
            <button 
                onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowHelpModal(true);
                }}
                className={styles.appleDisclaimerBtn}
                title="Aprender sobre Chaining"
            >
                <Info size={10} className={styles.appleDisclaimerIcon}/>
                <span>¿Cómo funciona?</span>
            </button>
         </div>
      </div>
    );

    // 3. RENDER DE COMPONENTE SEGÚN TIPO
    let inputComponent = null;

    if (isAttachments) {
        // MEJORA: Apple Style Drag & Drop
        inputComponent = (
            <AppleDropZone
                value={Array.isArray(val) ? val : []}
                onChange={(newFiles) => updateStepParam(stepIndex, paramKey, newFiles)}
            />
        );
    } else if (enumOptions && enumOptions.length > 0) {
       inputComponent = (
          <div className={`${styles.neoInputWrapper} ${inputStatusClass}`}>
             <select className={styles.neoSelect} value={val} onChange={(e) => updateStepParam(stepIndex, paramKey, e.target.value)}>
                <option value="">Seleccionar...</option>
                {enumOptions.map(opt => <option key={opt} value={opt}>{opt}</option>)}
             </select>
             <ChevronDown className={styles.neoIconRight} size={14} />
          </div>
       );
    } else if (isDateTime) {
       let displayTime = "";
       const parsed = chrono.es.parseDate(val);
       if (parsed && !val.includes(':')) parsed.setHours(9,0,0,0);
       if (parsed) displayTime = parsed.toLocaleTimeString('es-ES', {hour:'2-digit', minute:'2-digit'});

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
                <AppleTimePicker defaultValue={displayTime || "09:00"} onChange={(t) => {
                    const d = chrono.es.parseDate(val) || new Date();
                    updateStepParam(stepIndex, paramKey, `${getLocalDateString(d)} ${t}`);
                }} />
            </div>
        </div>
       );
    } else {
        const isLongText = keyLower.includes('body') || keyLower.includes('message');
        inputComponent = (
            <div className={`${styles.neoInputWrapper} ${inputStatusClass}`}>
                {isLongText ? (
                    <textarea className={styles.neoTextarea} placeholder={description} value={val} onChange={(e) => updateStepParam(stepIndex, paramKey, e.target.value)} />
                ) : (
                    <>
                    <Type size={14} className={styles.neoIcon} />
                    <input type="text" className={styles.neoInput} placeholder={description} value={val} onChange={(e) => updateStepParam(stepIndex, paramKey, e.target.value)} />
                    </>
                )}
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-2">
            {inputComponent}
            {variableSelector}
        </div>
    );
  };

  return (
    <>
        <div className={styles.neoOverlay} onClick={onClose}>
        <div className={styles.neoModal} onClick={e => e.stopPropagation()}>
            <header className={styles.neoHeader}>
            <div className="flex items-center gap-4">
                <div className={styles.iconBadge}><Zap size={24} className="text-yellow-400 fill-yellow-400" /></div>
                <div>
                <h2 className="text-2xl font-black tracking-tight text-white">Editor de Estrategia</h2>
                <p className="text-gray-400 text-xs font-medium uppercase tracking-widest flex items-center gap-2">
                    Sincronización <ArrowRight size={12} /> {workflowSteps.length} Pasos
                </p>
                </div>
            </div>
            <button onClick={onClose} className={styles.closeBtn}><X size={20} /></button>
            </header>

            <main className={styles.neoBody}>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {workflowSteps.map((step, idx) => {
                const toolDef = allAvailableTools.find(t => t.function.name === step.technical_action);
                const allParamKeys = toolDef ? Object.keys(toolDef.function.parameters.properties) : Object.keys(step.params || {});

                return (
                    <section key={idx} className={styles.neoStepCard}>
                    <button onClick={() => handleRemoveStep(idx)} className={styles.stepDeleteBtn}><Trash2 size={16} /></button>
                    <div className={styles.stepHeader}>
                        <div className={styles.stepNumber}>{idx + 1}</div>
                        <div className="flex-1 pr-8">
                        <h3 className="font-bold text-white text-sm truncate">{step.display_title}</h3>
                        <div className="flex items-center gap-2 mt-1">
                            <span className={styles.techBadge}>{step.technical_action}</span>
                        </div>
                        </div>
                    </div>
                    <div className="space-y-4 mt-4">
                        {allParamKeys.map(paramKey => {
                        const paramInfo = toolDef?.function.parameters.properties[paramKey];
                        const isRequired = step.missing_params?.some((m: any) => m.key === paramKey);
                        return (
                            <div key={paramKey} className="group">
                            <label className={styles.neoLabel}>{paramKey.replace(/_/g, ' ')} {isRequired && <span className="text-red-500">*</span>}</label>
                            {renderInput(idx, paramKey, paramInfo?.description || `Ingrese ${paramKey}`, paramInfo?.enum)}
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
                <button onClick={onClose} className={styles.btnSecondary} disabled={isSubmitting}>Cancelar</button>
                <button onClick={handleFinalSave} className={styles.btnPrimary} disabled={isSubmitting || workflowSteps.length === 0}>
                {isSubmitting ? <FidgetSpinner size={18} color="#ffffff" duration={2} /> : <CheckCircle2 size={18} />}
                <span>{isSubmitting ? 'Guardando...' : 'Confirmar'}</span>
                </button>
            </div>
            </footer>
        </div>
        </div>

        {/* INTEGRACIÓN DEL SUB-MODAL DE AYUDA */}
        {showHelpModal && (
            <DataChainingHelpModal 
                isOpen={true} 
                onClose={() => setShowHelpModal(false)} 
            />
        )}
    </>
  );
}