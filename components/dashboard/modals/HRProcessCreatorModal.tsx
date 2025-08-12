'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Users,
  Briefcase,
  Target,
  FileText,
  XCircle,
  Info,
  ChevronDown,
} from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

interface InitialArgs {
  processType: string;
  team_role: string;
  department?: string;
  main_goal: string;
  incentive_types: string[];
  // 💡 Nuevo campo para el texto largo
  additional_details?: string;
}

interface ActionDetails {
  processType?: string;
  team_role?: string;
  department?: string;
  main_goal?: string;
  incentive_types?: string;
  // 💡 Nuevo campo para el texto largo
  additional_details?: string;
  message?: string;
}

interface HRProcessCreatorModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void; 
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function HRProcessCreatorModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
  t,
}: HRProcessCreatorModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();

  const [editedProcessType, setEditedProcessType] = useState(initialArgs?.processType || '');
  const [editedTeamRole, setEditedTeamRole] = useState(initialArgs?.team_role || '');
  const [editedDepartment, setEditedDepartment] = useState(initialArgs?.department || '');
  const [editedMainGoal, setEditedMainGoal] = useState(initialArgs?.main_goal || '');
  const [editedIncentiveTypes, setEditedIncentiveTypes] = useState(
    initialArgs?.incentive_types ? initialArgs.incentive_types.join(', ') : ''
  );
  // 💡 Nuevo estado para el campo de texto largo
  const [editedAdditionalDetails, setEditedAdditionalDetails] = useState(initialArgs?.additional_details || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedProcessType(initialArgs.processType || '');
      setEditedTeamRole(initialArgs.team_role || '');
      setEditedDepartment(initialArgs.department || '');
      setEditedMainGoal(initialArgs.main_goal || '');
      setEditedIncentiveTypes(initialArgs.incentive_types ? initialArgs.incentive_types.join(', ') : '');
      // 💡 Actualiza el estado del texto largo
      setEditedAdditionalDetails(initialArgs.additional_details || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    const incentiveTypesArray = editedIncentiveTypes
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item !== '');

    onConfirm({
      processType: editedProcessType.trim() || '',
      team_role: editedTeamRole.trim() || '',
      department: editedDepartment.trim() || undefined,
      main_goal: editedMainGoal.trim() || '',
      incentive_types: incentiveTypesArray,
      // 💡 Envía el contenido del campo de texto largo
      additional_details: editedAdditionalDetails.trim() || undefined,
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>

        <div className={styles.modalHeader}>
          <Users size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('hrProcessCreatorModal.title') || 'Confirmar Proceso de RRHH'}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('hrProcessCreatorModal.description') || 'Revisa y confirma los detalles para crear el proceso de RRHH.'}
        </p>

        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <FileText size={16} /> {t('hrProcessCreatorModal.processTypeLabel') || 'Tipo de Proceso'}
            </span>
            <input
              type="text"
              value={editedProcessType}
              onChange={(e) => setEditedProcessType(e.target.value)}
              className={styles.inputField}
              placeholder="Plan de Incentivos, Onboarding, Descripción de Puesto"
            />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Briefcase size={16} /> {t('hrProcessCreatorModal.roleLabel') || 'Rol del Equipo'}
            </span>
            <input
              type="text"
              value={editedTeamRole}
              onChange={(e) => setEditedTeamRole(e.target.value)}
              className={styles.inputField}
              placeholder="Ej: Equipo de Ventas, Desarrolladores"
            />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Users size={16} /> {t('hrProcessCreatorModal.departmentLabel') || 'Departamento'}
            </span>
            <input
              type="text"
              value={editedDepartment}
              onChange={(e) => setEditedDepartment(e.target.value)}
              className={styles.inputField}
              placeholder="Ej: Comercial, Ingeniería"
            />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Target size={16} /> {t('hrProcessCreatorModal.mainGoalLabel') || 'Objetivo Principal'}
            </span>
            <input
              type="text"
              value={editedMainGoal}
              onChange={(e) => setEditedMainGoal(e.target.value)}
              className={styles.inputField}
              placeholder="Ej: Aumentar ventas, Mejorar retención"
            />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Info size={16} /> {t('hrProcessCreatorModal.incentiveTypesLabel') || 'Tipos de Incentivos'}
            </span>
            <input
              type="text"
              value={editedIncentiveTypes}
              onChange={(e) => setEditedIncentiveTypes(e.target.value)}
              className={styles.inputField}
              placeholder="Ej: Bonos trimestrales, reconocimiento público"
            />
          </label>
          
          {/* 💡 Nuevo campo de texto largo */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Info size={16} /> {t('hrProcessCreatorModal.additionalDetailsLabel') || 'Detalles Adicionales'}
            </span>
            <textarea
              value={editedAdditionalDetails}
              onChange={(e) => setEditedAdditionalDetails(e.target.value)}
              className={styles.inputField}
              placeholder="Describe métricas, criterios de evaluación o cualquier otro contexto importante."
              rows={5} // Establece el número de filas visibles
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