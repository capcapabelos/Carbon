'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  ClipboardEdit,
  Building2,
  ListChecks,
  Target,
  Sparkles,
  XCircle,
} from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

// Interfaz que coincide con los parámetros de la herramienta 'jobDescriptionWriterTool'
interface InitialArgs {
  job_title: string;
  department: string;
  responsibilities: string[];
  requirements: string[];
  benefits?: string[]; // El '?' indica que es opcional
}

interface JobDescriptionWriterModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

// --- Funciones Auxiliares ---
// Convierte un array de strings en un solo string con saltos de línea para el <textarea>
const formatList = (items: string[] | undefined): string => {
  return items ? items.join('\n') : '';
};

// Convierte un string con saltos de línea en un array de strings
const parseList = (text: string): string[] => {
  return text.split('\n').map(item => item.trim()).filter(Boolean);
};


export default function JobDescriptionWriterModal({
  isOpen,
  onConfirm,
  onCancel,
  initialArgs,
  t,
}: JobDescriptionWriterModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();

  // Estados para cada campo del formulario
  const [editedJobTitle, setEditedJobTitle] = useState(initialArgs?.job_title || '');
  const [editedDepartment, setEditedDepartment] = useState(initialArgs?.department || '');
  const [editedResponsibilities, setEditedResponsibilities] = useState(formatList(initialArgs?.responsibilities));
  const [editedRequirements, setEditedRequirements] = useState(formatList(initialArgs?.requirements));
  const [editedBenefits, setEditedBenefits] = useState(formatList(initialArgs?.benefits));

  // Sincroniza el estado si los argumentos iniciales cambian
  useEffect(() => {
    if (initialArgs) {
      setEditedJobTitle(initialArgs.job_title || '');
      setEditedDepartment(initialArgs.department || '');
      setEditedResponsibilities(formatList(initialArgs.responsibilities));
      setEditedRequirements(formatList(initialArgs.requirements));
      setEditedBenefits(formatList(initialArgs.benefits));
    }
  }, [initialArgs]);

  // Función para confirmar y enviar los datos formateados
  const handleConfirm = () => {
    onConfirm({
      job_title: editedJobTitle.trim(),
      department: editedDepartment.trim(),
      responsibilities: parseList(editedResponsibilities),
      requirements: parseList(editedRequirements),
      benefits: parseList(editedBenefits),
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>

        <div className={styles.modalHeader}>
          <ClipboardEdit size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('jobDescriptionWriterModal.title') || 'Crear Descripción de Puesto'}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('jobDescriptionWriterModal.description') || 'Revisa y ajusta los detalles para la nueva oferta de trabajo.'}
        </p>

        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><ClipboardEdit size={16} /> {t('jobDescriptionWriterModal.jobTitleLabel') || 'Título del Puesto'}</span>
            <input
              type="text"
              value={editedJobTitle}
              onChange={(e) => setEditedJobTitle(e.target.value)}
              className={styles.inputField}
              placeholder="Ej: Desarrollador Frontend Senior"
            />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Building2 size={16} /> {t('jobDescriptionWriterModal.departmentLabel') || 'Departamento'}</span>
            <input
              type="text"
              value={editedDepartment}
              onChange={(e) => setEditedDepartment(e.target.value)}
              className={styles.inputField}
              placeholder="Ej: Ingeniería"
            />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><ListChecks size={16} /> {t('jobDescriptionWriterModal.responsibilitiesLabel') || 'Responsabilidades'}</span>
            <textarea
              value={editedResponsibilities}
              onChange={(e) => setEditedResponsibilities(e.target.value)}
              rows={5}
              className={styles.inputField}
              placeholder="Una responsabilidad por línea..."
            />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Target size={16} /> {t('jobDescriptionWriterModal.requirementsLabel') || 'Requisitos'}</span>
            <textarea
              value={editedRequirements}
              onChange={(e) => setEditedRequirements(e.g.target.value)}
              rows={5}
              className={styles.inputField}
              placeholder="Un requisito por línea..."
            />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Sparkles size={16} /> {t('jobDescriptionWriterModal.benefitsLabel') || 'Beneficios'}</span>
            <textarea
              value={editedBenefits}
              onChange={(e) => setEditedBenefits(e.target.value)}
              rows={4}
              className={styles.inputField}
              placeholder="Un beneficio por línea..."
            />
          </label>
        </div>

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