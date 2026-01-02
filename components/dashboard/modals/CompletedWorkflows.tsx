"use client";

import React, { useState } from 'react';
import styles from '@/styles/CompletedWorkflows.module.css';
import { 
  ChevronDown, CheckCircle2, XCircle, 
  Info, Terminal, Hash, Timer
} from 'lucide-react';

interface CompletedWorkflowsProps {
  workflows: any[];
}

export default function CompletedWorkflows({ workflows }: CompletedWorkflowsProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (workflows.length === 0) return null;

  const toggleExpand = (id: string) => {
    setExpandedId(expandedId === id ? null : id);
  };

  return (
    <div className={styles.historyList}>
      {workflows.map((wf) => {
        const isExpanded = expandedId === wf.id;
        const isSuccess = wf.status === 'completed';
        const executedAt = wf.metadata?.executed_at 
          ? new Date(wf.metadata.executed_at).toLocaleString('es-ES', {
              day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
            })
          : '—';

        return (
          <div 
            key={wf.id} 
            className={`${styles.historyCard} ${isExpanded ? styles.cardExpanded : ''}`}
          >
            {/* CABECERA DE LA TARJETA */}
            <div 
              className={styles.cardHeader} 
              onClick={() => toggleExpand(wf.id)}
            >
              <div className={styles.headerInfo}>
                <div className={isSuccess ? styles.statusIconSuccess : styles.statusIconError}>
                  {isSuccess ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
                </div>
                <div className="flex flex-col gap-0.5">
                    <span className={styles.workflowTitle}>{wf.title}</span>
                    <span className={styles.workflowId}>UID: {wf.id.slice(0, 8)}</span>
                </div>
              </div>
              
              <div className={styles.headerMeta}>
                <div className="flex items-center gap-2 mr-4 hidden md:flex">
                    <Timer size={12} className="text-[var(--text-color-secondary)] opacity-70" />
                    <span className={styles.dateText}>{executedAt}</span>
                </div>
                <div className={`${styles.chevron} ${isExpanded ? styles.chevronOpen : ''}`}>
                    <ChevronDown size={16} />
                </div>
              </div>
            </div>

            {/* CUERPO COLAPSABLE (CONTENEDOR DE ANIMACIÓN) */}
            <div className={`${styles.collapsibleBody} ${isExpanded ? styles.isExpanded : ''}`}>
              <div className={styles.cardBody}>
                
                {/* SECCIÓN DE RAZONAMIENTO / RESUMEN */}
                <div className={styles.reasoningSection}>
                  <div className="flex items-center gap-2 mb-2 text-[var(--text-color-secondary)]">
                    <Info size={12} />
                    <span className="text-[9px] font-bold uppercase tracking-widest">Resumen de ejecución</span>
                  </div>
                  <p className={styles.reasoningText}>{wf.reasoning}</p>
                </div>

                {/* LOGS TÉCNICOS DE CADA PASO */}
                <div className={styles.resultsSection}>
                  <div className="flex items-center gap-2 mb-3">
                    <Terminal size={14} className="text-[var(--primary)]" />
                    <h4 className={styles.sectionTitle}>Trazabilidad de la ejecución</h4>
                  </div>
                  
                  <div className={styles.stepsLog}>
                    {wf.metadata?.execution_results?.map((res: any, idx: number) => (
                      <div key={idx} className={styles.logItem}>
                        <div className={styles.logLineNumber}>{idx + 1}</div>
                        <div className={styles.logContent}>
                          <div className="flex justify-between items-center mb-1">
                            <span className={styles.actionName}>
                                {res.action.replace(/_/g, ' ')}
                            </span>
                            <div className="flex items-center gap-3">
                                <span className={styles.attemptsBadge}>
                                    <Hash size={9} /> {res.attempts} iter.
                                </span>
                                <span className={res.status === 'success' ? styles.statusSuccess : styles.statusError}>
                                    {res.status}
                                </span>
                            </div>
                          </div>
                          <p className={styles.detailText}>
                            {typeof res.detail === 'string' ? res.detail : JSON.stringify(res.detail)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}