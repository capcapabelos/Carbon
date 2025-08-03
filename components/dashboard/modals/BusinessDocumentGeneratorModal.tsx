// src/components/dashboard/modals/BusinessDocumentGeneratorModal.tsx
import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { FileText, Briefcase, User, DollarSign, XCircle, Info, ChevronDown } from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

interface ActionDetails {
  documentType?: string; // 'proposal', 'sales contract'
  clientName?: string;
  projectName?: string;
  message?: string;
}

interface InitialArgs {
  documentType: string;
  clientName: string;
  projectName?: string;
  amount?: number;
  specificTerms?: string;
}

interface BusinessDocumentGeneratorModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function BusinessDocumentGeneratorModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: BusinessDocumentGeneratorModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const [editedDocumentType, setEditedDocumentType] = useState(initialArgs?.documentType || '');
  const [editedClientName, setEditedClientName] = useState(initialArgs?.clientName || '');
  const [editedProjectName, setEditedProjectName] = useState(initialArgs?.projectName || '');
  const [editedAmount, setEditedAmount] = useState(initialArgs?.amount ? String(initialArgs.amount) : '');
  const [editedSpecificTerms, setEditedSpecificTerms] = useState(initialArgs?.specificTerms || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedDocumentType(initialArgs.documentType || '');
      setEditedClientName(initialArgs.clientName || '');
      setEditedProjectName(initialArgs.projectName || '');
      setEditedAmount(initialArgs.amount ? String(initialArgs.amount) : '');
      setEditedSpecificTerms(initialArgs.specificTerms || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      documentType: editedDocumentType.trim(),
      clientName: editedClientName.trim(),
      projectName: editedProjectName.trim() || undefined,
      amount: editedAmount ? parseFloat(editedAmount) : undefined,
      specificTerms: editedSpecificTerms.trim() || undefined,
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>
        <div className={styles.modalHeader}>
          <FileText size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('businessDocumentGeneratorModal.title' || 'Generar Documento de Negocio')}</h2>
        </div>
        <p className={styles.modalDescription}>
          {t('businessDocumentGeneratorModal.description' || 'Define los parámetros para el documento que deseas generar.')}
        </p>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Briefcase size={16} /> {t('businessDocumentGeneratorModal.documentTypeLabel' || 'Tipo de Documento')}</span>
            <input type="text" value={editedDocumentType} onChange={(e) => setEditedDocumentType(e.target.value)} className={styles.inputField} placeholder="Propuesta, Contrato de Venta" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><User size={16} /> {t('businessDocumentGeneratorModal.clientNameLabel' || 'Nombre del Cliente')}</span>
            <input type="text" value={editedClientName} onChange={(e) => setEditedClientName(e.target.value)} className={styles.inputField} />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Briefcase size={16} /> {t('businessDocumentGeneratorModal.projectNameLabel' || 'Nombre del Proyecto (Opcional)')}</span>
            <input type="text" value={editedProjectName} onChange={(e) => setEditedProjectName(e.target.value)} className={styles.inputField} placeholder="Desarrollo de Software, Campaña de Marketing" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><DollarSign size={16} /> {t('businessDocumentGeneratorModal.amountLabel' || 'Monto (Opcional)')}</span>
            <input type="number" value={editedAmount} onChange={(e) => setEditedAmount(e.target.value)} className={styles.inputField} placeholder="10000" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Info size={16} /> {t('businessDocumentGeneratorModal.specificTermsLabel' || 'Términos Específicos (Opcional)')}</span>
            <textarea value={editedSpecificTerms} onChange={(e) => setEditedSpecificTerms(e.target.value)} rows={3} className={styles.inputField} placeholder="Cláusula de confidencialidad, Fechas de entrega" />
          </label>
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('businessDocumentGeneratorModal.originalDetails' || 'Ver detalles originales')}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}><strong>{t('businessDocumentGeneratorModal.originalDocumentType')}:</strong> {actionDetails.documentType || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('businessDocumentGeneratorModal.originalClientName')}:</strong> {actionDetails.clientName || t('common.notAvailable')}</p>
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