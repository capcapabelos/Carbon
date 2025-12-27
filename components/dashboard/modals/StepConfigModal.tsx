"use client";

import React, { useState, useEffect, useRef } from 'react';
import styles from '@/styles/StepConfigModal.module.css'; // Asegúrate de actualizar los estilos abajo
import {
  X, Info, Calendar, Type, Hash, List, Mail,
  MessageSquare, ChevronDown, CheckCircle2, ToggleLeft, ToggleRight,
  DollarSign, Loader2, UploadCloud, FileText, Trash2, 
  Sparkles, Zap, ShieldCheck, ArrowRight
} from 'lucide-react';

interface StepConfigModalProps {
  steps: any[];
  onSave: (allStepsData: Record<string, any>) => void;
  onClose: () => void;
}

export default function StepConfigModal({ steps, onSave, onClose }: StepConfigModalProps) {
  const [allStepsFormData, setAllStepsFormData] = useState<Record<string, any>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    const initialData: Record<string, any> = {};
    steps.forEach((step, index) => {
      const stepKey = `step_${index}`;
      // Aquí conservamos TODO: lo que la IA rellenó y lo que no
      initialData[stepKey] = { ...step.params };
      
      // Limpiamos placeholders de la IA para que el usuario no vea el texto {{...}}
      Object.keys(initialData[stepKey]).forEach(k => {
        if (typeof initialData[stepKey][k] === 'string' && initialData[stepKey][k].includes('{{')) {
          initialData[stepKey][k] = '';
        }
      });
    });
    setAllStepsFormData(initialData);
  }, [steps]);

  const updateStepParam = (stepIndex: number, paramKey: string, value: any) => {
    setAllStepsFormData(prev => ({
      ...prev,
      [`step_${stepIndex}`]: { ...prev[`step_${stepIndex}`], [paramKey]: value }
    }));
  };

  const renderInput = (stepIndex: number, paramKey: string, isMissing: boolean, description: string, type: string, enumOptions?: string[]) => {
    const stepKey = `step_${stepIndex}`;
    const val = allStepsFormData[stepKey]?.[paramKey] || '';
    const keyLower = paramKey.toLowerCase();

    // Estilo dinámico si el campo es obligatorio y está vacío
    const inputStatusClass = isMissing && !val ? styles.inputRequired : val ? styles.inputValid : '';

    // 1. SELECTORES
    if (enumOptions && enumOptions.length > 0) {
      return (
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
    }

    // 2. TEXTAREAS
    if (keyLower.includes('body') || keyLower.includes('message')) {
      return (
        <div className={`${styles.neoInputWrapper} ${inputStatusClass}`}>
          <textarea 
            className={styles.neoTextarea}
            placeholder={description}
            value={val}
            onChange={(e) => updateStepParam(stepIndex, paramKey, e.target.value)}
          />
        </div>
      );
    }

    // 3. INPUTS ESTÁNDAR
    const isPrice = keyLower.includes('price');
    const isEmail = keyLower === 'to' || keyLower === 'email';

    return (
      <div className={`${styles.neoInputWrapper} ${inputStatusClass}`}>
        {isPrice ? <DollarSign size={14} className={styles.neoIcon} /> : 
         isEmail ? <Mail size={14} className={styles.neoIcon} /> : 
         <Type size={14} className={styles.neoIcon} />}
        <input 
          type={isPrice ? "number" : "text"}
          className={styles.neoInput}
          placeholder={description}
          value={val}
          onChange={(e) => updateStepParam(stepIndex, paramKey, e.target.value)}
        />
      </div>
    );
  };

  return (
    <div className={styles.neoOverlay} onClick={onClose}>
      <div className={styles.neoModal} onClick={e => e.stopPropagation()}>
        
        {/* HEADER VANGUARDISTA */}
        <header className={styles.neoHeader}>
          <div className="flex items-center gap-4">
            <div className={styles.iconBadge}><Zap size={24} className="text-yellow-400 fill-yellow-400" /></div>
            <div>
              <h2 className="text-2xl font-black tracking-tight text-white">Configuración de Estrategia</h2>
              <p className="text-gray-400 text-xs font-medium uppercase tracking-widest flex items-center gap-2">
                Workflow Activo <ArrowRight size={12} /> {steps.length} Pasos Detectados
              </p>
            </div>
          </div>
          <button onClick={onClose} className={styles.closeBtn}><X size={20} /></button>
        </header>

        <main className={styles.neoBody}>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {steps.map((step, idx) => (
              <section key={idx} className={styles.neoStepCard}>
                <div className={styles.stepHeader}>
                  <div className={styles.stepNumber}>{idx + 1}</div>
                  <div className="flex-1">
                    <h3 className="font-bold text-white text-sm">{step.display_title}</h3>
                    <div className="flex items-center gap-2 mt-1">
                      <span className={styles.techBadge}>{step.technical_action}</span>
                      {step.status === 'ready' ? 
                        <span className="flex items-center gap-1 text-[9px] text-green-400 font-bold"><ShieldCheck size={10}/> Sugerido por IA</span> :
                        <span className="flex items-center gap-1 text-[9px] text-blue-400 font-bold"><Sparkles size={10}/> Requiere Revisión</span>
                      }
                    </div>
                  </div>
                </div>

                <div className="space-y-4 mt-4">
                  {/* Combinamos missing y existentes para que el usuario vea TODO */}
                  {Object.keys(step.params || {}).map(paramKey => {
                    const isMissing = step.missing_params.some((mp: any) => mp.key === paramKey);
                    const paramDef = step.missing_params.find((mp: any) => mp.key === paramKey) || { description: `Validar ${paramKey}` };

                    return (
                      <div key={paramKey} className="group">
                        <label className="text-[10px] font-black text-gray-500 uppercase mb-1.5 block px-1 tracking-wider group-focus-within:text-blue-400 transition-colors">
                          {paramKey.replace('_', ' ')} {isMissing && <span className="text-blue-500">*</span>}
                        </label>
                        {renderInput(idx, paramKey, isMissing, paramDef.description, 'string', paramDef.enum)}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </main>

        <footer className={styles.neoFooter}>
          <div className="text-[11px] text-gray-500 font-medium">
            Al confirmar, el workflow pasará a estado <strong>Pending</strong> para su ejecución técnica.
          </div>
          <div className="flex gap-3">
            <button onClick={onClose} className={styles.btnSecondary}>Descartar</button>
            <button 
              onClick={() => { setIsSubmitting(true); onSave(allStepsFormData); }}
              className={styles.btnPrimary}
              disabled={isSubmitting}
            >
              {isSubmitting ? <Loader2 className="animate-spin" /> : <CheckCircle2 size={18} />}
              <span>Aprobar y Guardar Estrategia</span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}