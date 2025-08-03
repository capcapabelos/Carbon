import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { Users, FileText, Gift, XCircle, Info, ChevronDown, Briefcase } from 'lucide-react'; // Added Briefcase import
import styles from '@/styles/modals/GenericModal.module.css';

interface ActionDetails {
  processType?: string; // 'onboarding', 'job description', 'incentive plan'
  role?: string;
  department?: string;
  message?: string;
}

interface InitialArgs {
  processType: string;
  role?: string;
  department?: string;
  details?: string; // Especificaciones adicionales
}

interface HRProcessCreatorModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function HRProcessCreatorModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: HRProcessCreatorModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const [editedProcessType, setEditedProcessType] = useState(initialArgs?.processType || '');
  const [editedRole, setEditedRole] = useState(initialArgs?.role || '');
  const [editedDepartment, setEditedDepartment] = useState(initialArgs?.department || '');
  const [editedDetails, setEditedDetails] = useState(initialArgs?.details || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedProcessType(initialArgs.processType || '');
      setEditedRole(initialArgs.role || '');
      setEditedDepartment(initialArgs.department || '');
      setEditedDetails(initialArgs.details || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      processType: editedProcessType.trim(),
      role: editedRole.trim() || undefined,
      department: editedDepartment.trim() || undefined,
      details: editedDetails.trim() || undefined,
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
          {/* Correction: The '||' operator should be outside the t() function. */}
          <h2 className={styles.modalTitle}>{t('hrProcessCreatorModal.title') || 'Crear Proceso de RRHH'}</h2>
        </div>
        <p className={styles.modalDescription}>
          {/* Correction: The '||' operator should be outside the t() function. */}
          {t('hrProcessCreatorModal.description') || 'Define los parámetros para el proceso de Recursos Humanos que deseas generar.'}
        </p>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><FileText size={16} /> {t('hrProcessCreatorModal.processTypeLabel') || 'Tipo de Proceso'}</span>
            <input type="text" value={editedProcessType} onChange={(e) => setEditedProcessType(e.target.value)} className={styles.inputField} placeholder="Onboarding, Descripción de Puesto, Plan de Incentivos" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Users size={16} /> {t('hrProcessCreatorModal.roleLabel') || 'Puesto/Rol (Opcional)'}</span>
            <input type="text" value={editedRole} onChange={(e) => setEditedRole(e.target.value)} className={styles.inputField} placeholder="Gerente de Marketing, Desarrollador Junior" />
          </label>
          <label className={styles.formLabel}>
            {/* Added Briefcase icon as it was missing from the import for this line */}
            <span className={styles.labelTitle}><Briefcase size={16} /> {t('hrProcessCreatorModal.departmentLabel') || 'Departamento (Opcional)'}</span>
            <input type="text" value={editedDepartment} onChange={(e) => setEditedDepartment(e.target.value)} className={styles.inputField} placeholder="Ventas, Desarrollo" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Info size={16} /> {t('hrProcessCreatorModal.detailsLabel') || 'Detalles Específicos (Opcional)')}</span>
            <textarea value={editedDetails} onChange={(e) => setEditedDetails(e.target.value)} rows={3} className={styles.inputField} placeholder="Tareas de bienvenida, Métricas de rendimiento" />
          </label>
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('hrProcessCreatorModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}><strong>{t('hrProcessCreatorModal.originalProcessType')}:</strong> {actionDetails.processType || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('hrProcessCreatorModal.originalRole')}:</strong> {actionDetails.role || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('common.message')}:</strong> {actionDetails.message || t('common.notAvailable')}</p>
            </div>
          </details>
        </div>
        <div className={styles.modalActions}>
          <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>{t('common.cancelButton')}</button>
          <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>{t('common.confirmButton')}</button>
        </div>
      </div>
    </div>
  );
}