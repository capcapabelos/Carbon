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

// ------------------------------------------------
// ⚠️ Interfaz corregida
// incentive_types ahora acepta un array de strings.
// Se recomienda también hacer opcional el departamento
// para coincidir con la lógica del handleConfirm
// ------------------------------------------------
interface InitialArgs {
  processType: string;
  team_role: string;
  department?: string; // Hacemos el departamento opcional
  main_goal: string;
  incentive_types: string[]; // 💡 Este es el cambio clave: ahora es un array de strings
}

interface ActionDetails {
  processType?: string;
  team_role?: string;
  department?: string;
  main_goal?: string;
  // Este tipo también debe reflejar que incentive_types podría ser un array.
  // Pero lo mantendremos como string para este caso, ya que es lo que viene del formulario.
  incentive_types?: string;
  message?: string;
}

interface HRProcessCreatorModalProps {
  isOpen: boolean;
  // ⚠️ La función onConfirm ahora espera InitialArgs que contiene un array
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

  // ------------------------------------------------
  // ⚠️ Estado corregido
  // editedIncentiveTypes ahora es un string[]
  // Se inicializa uniendo el array a un string para el input
  // ------------------------------------------------
  const [editedProcessType, setEditedProcessType] = useState(initialArgs?.processType || '');
  const [editedTeamRole, setEditedTeamRole] = useState(initialArgs?.team_role || '');
  const [editedDepartment, setEditedDepartment] = useState(initialArgs?.department || '');
  const [editedMainGoal, setEditedMainGoal] = useState(initialArgs?.main_goal || '');
  const [editedIncentiveTypes, setEditedIncentiveTypes] = useState(
    initialArgs?.incentive_types ? initialArgs.incentive_types.join(', ') : ''
  );

  useEffect(() => {
    if (initialArgs) {
      setEditedProcessType(initialArgs.processType || '');
      setEditedTeamRole(initialArgs.team_role || '');
      setEditedDepartment(initialArgs.department || '');
      setEditedMainGoal(initialArgs.main_goal || '');
      // ⚠️ Ajuste en el useEffect para manejar el tipo de datos correcto
      setEditedIncentiveTypes(initialArgs.incentive_types ? initialArgs.incentive_types.join(', ') : '');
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
      // ⚠️ Ya no es necesario el condicional, ya que el array vacío es un tipo válido.
      // Si la interfaz onConfirm requiere un array (string[]), se le pasa un array.
      incentive_types: incentiveTypesArray,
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