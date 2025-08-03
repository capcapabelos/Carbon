import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { DollarSign, BarChart, Calendar as CalendarIcon, XCircle, Info, ChevronDown } from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

interface ActionDetails {
  reportType?: string; // 'financial report', 'balance sheet'
  period?: string; // 'last month', 'Q1 2024'
  message?: string;
}

interface InitialArgs {
  reportType: string;
  period: string;
  includeDetails?: string; // Detalles específicos a incluir
}

interface FinancialReportGeneratorModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function FinancialReportGeneratorModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: FinancialReportGeneratorModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const [editedReportType, setEditedReportType] = useState(initialArgs?.reportType || '');
  const [editedPeriod, setEditedPeriod] = useState(initialArgs?.period || '');
  const [editedIncludeDetails, setEditedIncludeDetails] = useState(initialArgs?.includeDetails || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedReportType(initialArgs.reportType || '');
      setEditedPeriod(initialArgs.period || '');
      setEditedIncludeDetails(initialArgs.includeDetails || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      reportType: editedReportType.trim(),
      period: editedPeriod.trim(),
      includeDetails: editedIncludeDetails.trim() || undefined,
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>
        <div className={styles.modalHeader}>
          <DollarSign size={32} className={styles.headerIcon} />
          {/* Correction applied here: '||' outside t() function */}
          <h2 className={styles.modalTitle}>{t('financialReportGeneratorModal.title') || 'Generar Informe Financiero'}</h2>
        </div>
        <p className={styles.modalDescription}>
          {/* Correction applied here: '||' outside t() function */}
          {t('financialReportGeneratorModal.description') || 'Define los parámetros para el informe financiero que deseas generar.'}
        </p>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><BarChart size={16} /> {t('financialReportGeneratorModal.reportTypeLabel') || 'Tipo de Informe'}</span>
            <input type="text" value={editedReportType} onChange={(e) => setEditedReportType(e.target.value)} className={styles.inputField} placeholder="Informe de Resultados, Balance General" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><CalendarIcon size={16} /> {t('financialReportGeneratorModal.periodLabel') || 'Período'}</span>
            <input type="text" value={editedPeriod} onChange={(e) => setEditedPeriod(e.target.value)} className={styles.inputField} placeholder="Último trimestre, Año 2024" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Info size={16} /> {t('financialReportGeneratorModal.includeDetailsLabel') || 'Detalles a Incluir (Opcional)'}</span>
            <textarea value={editedIncludeDetails} onChange={(e) => setEditedIncludeDetails(e.target.value)} rows={3} className={styles.inputField} placeholder="Desglose por categoría, Proyecciones futuras" />
          </label>
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('financialReportGeneratorModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}><strong>{t('financialReportGeneratorModal.originalReportType')}:</strong> {actionDetails.reportType || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('financialReportGeneratorModal.originalPeriod')}:</strong> {actionDetails.period || t('common.notAvailable')}</p>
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