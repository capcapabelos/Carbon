"use client";

import React, { useEffect, useState } from 'react';
import { 
  X, Calendar, Hash, Zap, // <--- Nuevo icono Zap
  Activity, Copy, Check, ChevronRight, Layers 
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

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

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
    toast.success("ID copiado");
    setTimeout(() => setCopied(false), 2000);
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleString('es-ES', {
      day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  };

  // Usamos clases helper para colorear los estados basándonos en tus variables
  const getStatusClass = (status: string) => {
    switch(status) {
      case 'completed': return styles.statusSuccess;
      case 'processing': return styles.statusProcessing;
      default: return styles.statusPending;
    }
  };

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div 
        className={styles.window} 
        onClick={(e) => e.stopPropagation()}
      >
        {/* WINDOW HEADER */}
        <div className={styles.titleBar}>
          <div className={styles.windowControls}>
            <button onClick={onClose} className={styles.closeButton} aria-label="Cerrar">
              <X size={14} />
            </button>
          </div>
          <span className={styles.windowTitle}>Detalles de Estrategia</span>
          <div className={styles.windowActions} />
        </div>

        {/* SCROLLABLE CONTENT */}
        <div className={styles.content}>
          
          {/* HERO SECTION */}
          <div className={styles.heroSection}>
            <div className={styles.iconContainer}>
              {/* Usamos ZAP como pediste */}
              <Zap size={32} strokeWidth={1.5} fill="currentColor" className="opacity-90" />
            </div>
            <div className="flex flex-col gap-2 items-center text-center">
              <h1 className={styles.mainTitle}>{workflow.title}</h1>
              <div className="flex items-center gap-2">
                <span className={`${styles.statusBadge} ${getStatusClass(workflow.status)}`}>
                  {workflow.status.replace('_', ' ')}
                </span>
                <span className={styles.dateLabel}>{formatDate(workflow.created_at)}</span>
              </div>
            </div>
          </div>

          {/* BENTO GRID */}
          <div className={styles.bentoGrid}>
            
            {/* Card ID */}
            <div className={styles.card} onClick={handleCopyId}>
              <div className={styles.cardHeader}>
                <Hash size={14} className="text-[var(--text-color-secondary)] opacity-70" />
                <span className={styles.cardLabel}>Identificador</span>
              </div>
              <div className="flex items-center justify-between mt-2">
                <code className={styles.idCode}>{workflow.id}</code>
                <div className={`transition-all duration-300 ${copied ? 'text-[var(--color-success)] scale-110' : 'text-[var(--text-color-secondary)]'}`}>
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                </div>
              </div>
            </div>

            {/* Card Pasos */}
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <Layers size={14} className="text-[var(--text-color-secondary)] opacity-70" />
                <span className={styles.cardLabel}>Pasos Totales</span>
              </div>
              <div className="mt-2 text-2xl font-bold text-[var(--text-color-primary)]">
                {workflow.steps?.length || 0}
              </div>
            </div>
          </div>

          {/* ANÁLISIS IA */}
          <div className={styles.section}>
            <h3 className={styles.sectionHeader}>Análisis de IA</h3>
            <div className={styles.notePaper}>
              <p className={styles.textBody}>
                {workflow.reasoning}
              </p>
            </div>
          </div>

          {/* LISTA DE PASOS */}
          {workflow.steps && workflow.steps.length > 0 && (
            <div className={styles.section}>
              <h3 className={styles.sectionHeader}>Secuencia de Ejecución</h3>
              <div className={styles.listGroup}>
                {workflow.steps.map((step, idx) => (
                  <div key={idx} className={styles.listItem}>
                    <div className={styles.stepIndex}>{idx + 1}</div>
                    <div className="flex-1 min-w-0">
                      <p className={styles.stepTitle}>{step.display_title}</p>
                      <p className={styles.stepSubtitle}>{step.technical_action}</p>
                    </div>
                    <ChevronRight size={14} className="text-[var(--text-color-secondary)] opacity-50" />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        
        {/* FOOTER */}
        <div className={styles.footer}>
          <button onClick={onClose} className={styles.primaryButton}>
            Hecho
          </button>
        </div>
      </div>
    </div>
  );
}