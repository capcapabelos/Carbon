// src/components/dashboard/modals/PlannerModal.tsx
import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Calendar,
  ClipboardList, // <--- Icono corregido para 'Plan'
  XCircle,
  Info,
  ChevronDown,
} from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css'; // Asegúrate de tener este CSS

interface ActionDetails {
  planType?: string; // ej. 'horario', 'comidas', 'viaje'
  topic?: string; // ej. "Viaje a Roma", "Rutina de fuerza"
  duration?: string;
  details?: string;
  message?: string;
}

interface InitialArgs {
  planType: string;
  topic: string;
  duration?: string;
  specifics?: string; // Detalles adicionales para la IA
}

interface PlannerModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails; // Detalles proporcionados por el backend (ej. si ya hubo un intento)
  initialArgs?: InitialArgs; // Argumentos que el LLM propuso inicialmente
  t: (key: string, options?: Record<string, any>) => string; // Función de traducción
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
  const [editedDuration, setEditedDuration] = useState(initialArgs?.duration || '');
  const [editedSpecifics, setEditedSpecifics] = useState(initialArgs?.specifics || '');

  useEffect(() => {
    // Inicializar los estados editables cuando los initialArgs cambian
    if (initialArgs) {
      setEditedPlanType(initialArgs.planType || '');
      setEditedTopic(initialArgs.topic || '');
      setEditedDuration(initialArgs.duration || '');
      setEditedSpecifics(initialArgs.specifics || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      planType: editedPlanType.trim(),
      topic: editedTopic.trim(),
      duration: editedDuration.trim() || undefined,
      specifics: editedSpecifics.trim() || undefined,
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
              placeholder="Viaje, Comidas, Horario"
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
              placeholder="Viaje a Roma, Dieta Keto"
            />
          </label>

          {/* CAMPO EDITABLE: Duración */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Calendar size={16} /> {t('plannerModal.durationLabel') || 'Duración (Opcional)'}
            </span>
            <input
              type="text"
              value={editedDuration}
              onChange={(e) => setEditedDuration(e.target.value)}
              className={styles.inputField}
              placeholder="5 días, 2 semanas"
            />
          </label>

          {/* CAMPO EDITABLE: Detalles Específicos */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Info size={16} /> {t('plannerModal.specificsLabel') || 'Detalles Específicos (Opcional)'}
            </span>
            <textarea
              value={editedSpecifics}
              onChange={(e) => setEditedSpecifics(e.target.value)}
              rows={3}
              className={styles.inputField}
              placeholder="Incluir visitas a museos, 1800 calorías diarias"
            />
          </label>

          {/* Detalles originales (colapsables) */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('plannerModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}>
                <strong>{t('plannerModal.originalPlanType') || 'Tipo de Plan Original'}:</strong>{' '}
                {actionDetails.planType || t('common.notAvailable')}
              </p>
              <p className={styles.detailItem}>
                <strong>{t('plannerModal.originalTopic') || 'Tema/Objetivo Original'}:</strong>{' '}
                {actionDetails.topic || t('common.notAvailable')}
              </p>
              <p className={styles.detailItem}>
                <strong>{t('plannerModal.originalDuration') || 'Duración Original'}:</strong>{' '}
                {actionDetails.duration || t('common.notAvailable')}
              </p>
              {actionDetails.message && (
                <p className={styles.detailItem}>
                  <strong>{t('common.message') || 'Mensaje'}:</strong> {actionDetails.message}
                </p>
              )}
            </div>
          </details>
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