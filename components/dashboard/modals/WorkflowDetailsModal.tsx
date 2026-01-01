"use client";

import React, { useEffect, useState } from 'react';
import { 
  X, Calendar, Hash, BrainCircuit, 
  Activity, Copy, Check, Clock 
} from 'lucide-react';
import styles from '@/styles/WorkflowDetailsModal.module.css';
import { toast } from "sonner";

interface Step {
  display_title: string;
  technical_action: string;
}

interface Workflow {
  id: string;
  title: string;
  reasoning: string;
  created_at: string;
  status: string;
  steps: Step[];
}

interface WorkflowDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  workflow: Workflow | null;
}

export default function WorkflowDetailsModal({ isOpen, onClose, workflow }: WorkflowDetailsModalProps) {
  const [copied, setCopied] = useState(false);

  // Cerrar con tecla Escape
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  // Evitar scroll del body cuando el modal está abierto
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => { document.body.style.overflow = 'unset'; };
  }, [isOpen]);

  if (!isOpen || !workflow) return null;

  const handleCopyId = () => {
    navigator.clipboard.writeText(workflow.id);
    setCopied(true);
    toast.success("ID copiado al portapapeles");
    setTimeout(() => setCopied(false), 2000);
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleString('es-ES', {
      day: '2-digit', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  };

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div 
        className={styles.modal} 
        onClick={(e) => e.stopPropagation()}
      >
        {/* HEADER */}
        <div className={styles.header}>
          <div className="flex items-center gap-3">
            <div className={styles.iconWrapper}>
              <BrainCircuit size={20} />
            </div>
            <div>
              <h2 className={styles.title}>Detalles de Estrategia</h2>
              <p className={styles.subtitle}>Información técnica y metadatos</p>
            </div>
          </div>
          <button onClick={onClose} className={styles.closeBtn}>
            <X size={18} />
          </button>
        </div>

        {/* BODY */}
        <div className={styles.body}>
          
          {/* Título Principal del Workflow */}
          <div className="mb-6">
             <label className={styles.label}>Nombre del Flujo</label>
             <h1 className="text-xl font-semibold text-[var(--text-color-primary)] leading-tight">
               {workflow.title}
             </h1>
          </div>

          {/* Grid de Metadatos (ID, Fecha, Estado) */}
          <div className={styles.metaGrid}>
            
            {/* ID con Copiar */}
            <div className={styles.metaCard}>
              <div className="flex items-center gap-2 mb-1">
                <Hash size={14} className="text-[var(--primary)]" />
                <span className={styles.label}>Workflow ID</span>
              </div>
              <div className="flex items-center justify-between group cursor-pointer" onClick={handleCopyId}>
                <code className={styles.codeText}>{workflow.id}</code>
                <div className="text-[var(--text-color-secondary)] opacity-0 group-hover:opacity-100 transition-opacity">
                  {copied ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
                </div>
              </div>
            </div>

            {/* Fecha */}
            <div className={styles.metaCard}>
              <div className="flex items-center gap-2 mb-1">
                <Calendar size={14} className="text-[var(--primary)]" />
                <span className={styles.label}>Fecha de Creación</span>
              </div>
              <p className={styles.valueText}>{formatDate(workflow.created_at)}</p>
            </div>

            {/* Estado */}
            <div className={styles.metaCard}>
              <div className="flex items-center gap-2 mb-1">
                <Activity size={14} className="text-[var(--primary)]" />
                <span className={styles.label}>Estado Actual</span>
              </div>
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full ${
                  workflow.status === 'completed' ? 'bg-emerald-500' : 
                  workflow.status === 'processing' ? 'bg-blue-500 animate-pulse' : 
                  'bg-amber-500'
                }`} />
                <p className={`${styles.valueText} ${styles.capitalize}`}>
                  {workflow.status.replace('_', ' ')}
                </p>
              </div>
            </div>
          </div>

          {/* Análisis IA */}
          <div className={styles.section}>
            <div className="flex items-center gap-2 mb-3">
              <BrainCircuit size={16} className="text-[var(--primary)]" />
              <h3 className={styles.sectionTitle}>Análisis de Inteligencia Artificial</h3>
            </div>
            <div className={styles.reasoningBox}>
              <p className={styles.reasoningText}>
                {workflow.reasoning}
              </p>
            </div>
          </div>

          {/* Resumen de Pasos (Opcional, visualmente atractivo) */}
          {workflow.steps && workflow.steps.length > 0 && (
            <div className={styles.section}>
              <div className="flex items-center gap-2 mb-3">
                <Clock size={16} className="text-[var(--text-color-secondary)]" />
                <h3 className={styles.sectionTitle}>Secuencia ({workflow.steps.length} pasos)</h3>
              </div>
              <div className="flex flex-wrap gap-2">
                {workflow.steps.map((step, idx) => (
                  <span key={idx} className={styles.stepBadge}>
                    <span className="opacity-50 mr-1">{idx + 1}.</span> {step.display_title}
                  </span>
                ))}
              </div>
            </div>
          )}

        </div>

        {/* FOOTER */}
        <div className={styles.footer}>
          <button onClick={onClose} className={styles.btnSecondary}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}