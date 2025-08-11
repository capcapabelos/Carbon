'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Calendar,
  ClipboardList,
  XCircle,
  List,
  Info,
} from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

// Interfaces actualizadas para coincidir con la herramienta scheduleCreator
interface ActionDetails {
  planType?: string;
  topic?: string;
  tasks?: Array<{ name: string; duration_minutes: number; priority: string; due_date?: string }>;
  start_date?: string;
  message?: string;
}

interface InitialArgs {
  planType?: string;
  topic?: string;
  tasks?: Array<{ name: string; duration_minutes: number; priority: string; due_date?: string }>;
  start_date?: string;
}

interface PlannerModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function PlannerModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
  t,
}: PlannerModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();

  const [editedPlanType, setEditedPlanType] = useState(initialArgs?.planType || '');
  const [editedTopic, setEditedTopic] = useState(initialArgs?.topic || '');
  const [editedTasks, setEditedTasks] = useState(initialArgs?.tasks || []);
  const [editedStartDate, setEditedStartDate] = useState(initialArgs?.start_date || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedPlanType(initialArgs.planType || '');
      setEditedTopic(initialArgs.topic || '');
      setEditedTasks(initialArgs.tasks || []);
      setEditedStartDate(initialArgs.start_date || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      planType: editedPlanType.trim(),
      topic: editedTopic.trim(),
      tasks: editedTasks,
      start_date: editedStartDate.trim() || undefined,
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>

        <div className={styles.modalHeader}>
          <Calendar size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('plannerModal.title') || 'Confirmar Planificación'}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('plannerModal.description') || 'Revisa los detalles para generar tu plan.'}
        </p>

        <div className={styles.formSection}>
          {/* CAMPO EDITABLE: Tipo de Plan */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <ClipboardList size={16} /> {t('plannerModal.planTypeLabel') || 'Tipo de Plan'}{' '}
            </span>
            <input
              type="text"
              value={editedPlanType}
              onChange={(e) => setEditedPlanType(e.target.value)}
              className={styles.inputField}
              placeholder="Ej: Horario de trabajo, Plan semanal"
            />
          </label>

          {/* CAMPO EDITABLE: Tema/Objetivo del Plan */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <ClipboardList size={16} /> {t('plannerModal.topicLabel') || 'Tema/Objetivo del Plan'}{' '}
            </span>
            <input
              type="text"
              value={editedTopic}
              onChange={(e) => setEditedTopic(e.target.value)}
              className={styles.inputField}
              placeholder="Ej: Planificación del proyecto X"
            />
          </label>
          
          {/* CAMPO NO EDITABLE: Tareas (ahora es una lista) */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <List size={16} /> {t('plannerModal.tasksLabel') || 'Tareas'}{' '}
            </span>
            <div className={styles.inputField} style={{ whiteSpace: 'pre-wrap', maxHeight: '200px', overflowY: 'auto' }}>
              {editedTasks.length > 0 ? (
                editedTasks.map((task, index) => (
                  <p key={index} className={styles.taskItem}>
                    • {task.name} ({task.duration_minutes} min, {t(`common.${task.priority}` || 'prioridad alta')})
                  </p>
                ))
              ) : (
                <p className={styles.placeholderText}>No hay tareas especificadas.</p>
              )}
            </div>
          </label>
          
          {/* CAMPO EDITABLE: Fecha de Inicio */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Calendar size={16} /> {t('plannerModal.startDateLabel') || 'Fecha de Inicio (Opcional)'}
            </span>
            <input
              type="text"
              value={editedStartDate}
              onChange={(e) => setEditedStartDate(e.target.value)}
              className={styles.inputField}
              placeholder="Ej: 2025-08-11"
            />
          </label>
        </div>

        {/* Botones de acción del modal */}
        <div className={styles.modalActions}>
          <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>
            {t('common.cancelButton')}
          </button>
          <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>
            {t('common.confirmButton')}
          </button>
        </div>
      </div>
    </div>
  );
}