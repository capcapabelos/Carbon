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
import styles from '@/styles/modals/CalendarEventModal.module.css';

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

  // === REPLICACIÓN DE VARIABLES DE ESTILO ===
  const textColor = darkMode ? '#ffffff' : '#222222';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
  // ==========================================

  // Traducciones fijas para el componente:
  const T_TITULO = 'Confirmar Planificación';
  const T_CERRAR_MODAL = 'Cerrar Modal';
  const T_TIPO_PLAN = 'Tipo de Plan';
  const T_TEMA_OBJETIVO = 'Tema/Objetivo del Plan';
  const T_TAREAS = 'Tareas';
  const T_FECHA_INICIO = 'Fecha de Inicio (Opcional)';
  const T_CONFIRMAR = 'Confirmar';
  const T_CANCELAR = 'Cancelar';
  const T_NO_TAREAS = 'No hay tareas especificadas.';
  const T_NO_DISPONIBLE = 'No Disponible';

  // Placeholders y Ejemplos
  const P_TIPO_PLAN = 'Ej: Horario de trabajo, Plan semanal';
  const P_TEMA = 'Ej: Planificación del proyecto X';
  const P_FECHA_INICIO = 'Ej: YYYY-MM-DD';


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
        <button className={styles.closeButton} onClick={onCancel} aria-label={T_CERRAR_MODAL}>
          <XCircle size={20} />
        </button>

        {/* MODIFICACIÓN: Centrar título y eliminar icono */}
        <div className={styles.modalHeader} style={{ justifyContent: 'center', textAlign: 'center' }}>
          {/* ICONO ELIMINADO */}
          <h2 className={styles.modalTitle}>{T_TITULO}</h2>
        </div>

        {/* ELIMINACIÓN: Se elimina la descripción del modal (plannerModal.description) */}

        <div className={styles.formSection}>
          {/* CAMPO EDITABLE: Tipo de Plan (traducido) */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <ClipboardList size={16} /> {T_TIPO_PLAN}{' '}
            </span>
            <input
              type="text"
              value={editedPlanType}
              onChange={(e) => setEditedPlanType(e.target.value)}
              className={styles.inputField}
              placeholder={P_TIPO_PLAN}
            />
          </label>

          {/* CAMPO EDITABLE: Tema/Objetivo del Plan (traducido) */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <ClipboardList size={16} /> {T_TEMA_OBJETIVO}{' '}
            </span>
            <input
              type="text"
              value={editedTopic}
              onChange={(e) => setEditedTopic(e.target.value)}
              className={styles.inputField}
              placeholder={P_TEMA}
            />
          </label>
          
          {/* CAMPO NO EDITABLE: Tareas (lista traducida) */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <List size={16} /> {T_TAREAS}{' '}
            </span>
            <div className={styles.inputField} style={{ whiteSpace: 'pre-wrap', maxHeight: '200px', overflowY: 'auto' }}>
              {editedTasks.length > 0 ? (
                editedTasks.map((task, index) => (
                  <p key={index} className={styles.taskItem}>
                    • {task.name} ({task.duration_minutes} min, {t(`common.${task.priority}`) || T_NO_DISPONIBLE})
                  </p>
                ))
              ) : (
                <p className={styles.placeholderText}>{T_NO_TAREAS}</p>
              )}
            </div>
          </label>
          
          {/* CAMPO EDITABLE: Fecha de Inicio (traducido) */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Calendar size={16} /> {T_FECHA_INICIO}
            </span>
            <input
              type="text"
              value={editedStartDate}
              onChange={(e) => setEditedStartDate(e.target.value)}
              className={styles.inputField}
              placeholder={P_FECHA_INICIO}
            />
          </label>
        </div>

        {/* Sección de acciones del modal (botones traducidos) */}
        <div 
            style={{ 
                display: 'flex', 
                flexDirection: 'column', 
                justifyContent: 'center', 
                gap: '1rem', 
                marginTop: '1.5rem', 
                minHeight: '46px' 
            }}
        >
            {/* BOTÓN PRIMARIO: CONFIRMAR */}
            <button
                onClick={handleConfirm}
                style={{
                    padding: '0.75rem 1.5rem', 
                    background: saveButtonColor, 
                    color: '#ffffff', 
                    border: 'none',
                    borderRadius: '0.5rem', 
                    cursor: 'pointer',
                    transition: 'background 0.2s',
                    minWidth: '120px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                }}
            >
                {T_CONFIRMAR}
            </button>

            {/* BOTÓN SECUNDARIO: CANCELAR */}
            <button
                onClick={onCancel}
                style={{
                    padding: '0.75rem 1.5rem', 
                    background: 'transparent', 
                    color: textColor, 
                    border: 'none',
                    borderRadius: '0.5rem',
                    cursor: 'pointer',
                    transition: 'background 0.2s',
                }}
            >
                {T_CANCELAR}
            </button>
        </div>
      </div>
    </div>
  );
}