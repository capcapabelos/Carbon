'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { DollarSign, BarChart, Calendar as CalendarIcon, XCircle, Info, ChevronDown } from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

interface ActionDetails {
  financial_data_source?: string;
  report_type?: string;
  start_date?: string;
  end_date?: string;
  key_metrics_to_highlight?: string[];
  message?: string;
}

interface InitialArgs {
  financial_data_source: string;
  report_type: string;
  start_date: string;
  end_date: string;
  key_metrics_to_highlight?: string[];
}

interface FinancialReporterModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function FinancialReporterModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: FinancialReporterModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const [editedDataSource, setEditedDataSource] = useState(initialArgs?.financial_data_source || '');
  const [editedReportType, setEditedReportType] = useState(initialArgs?.report_type || '');
  const [editedStartDate, setEditedStartDate] = useState(initialArgs?.start_date || '');
  const [editedEndDate, setEditedEndDate] = useState(initialArgs?.end_date || '');
  const [editedMetrics, setEditedMetrics] = useState(initialArgs?.key_metrics_to_highlight?.join('\n') || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedDataSource(initialArgs.financial_data_source || '');
      setEditedReportType(initialArgs.report_type || '');
      setEditedStartDate(initialArgs.start_date || '');
      setEditedEndDate(initialArgs.end_date || '');
      setEditedMetrics(initialArgs.key_metrics_to_highlight?.join('\n') || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      financial_data_source: editedDataSource.trim(),
      report_type: editedReportType.trim(),
      start_date: editedStartDate.trim(),
      end_date: editedEndDate.trim(),
      key_metrics_to_highlight: editedMetrics.split('\n').map(m => m.trim()).filter(m => m)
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
          <h2 className={styles.modalTitle}>{t('financialReporterModal.title') || 'Generar Informe Financiero'}</h2>
        </div>
        <p className={styles.modalDescription}>
          {t('financialReporterModal.description') || 'Define los parámetros para el informe financiero que deseas generar.'}
        </p>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Info size={16} /> {t('financialReporterModal.dataSourceLabel') || 'Fuente de Datos'}</span>
            <input type="text" value={editedDataSource} onChange={(e) => setEditedDataSource(e.target.value)} className={styles.inputField} placeholder="Ej: Hoja de cálculo de Google Sheets" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><BarChart size={16} /> {t('financialReporterModal.reportTypeLabel') || 'Tipo de Informe'}</span>
            <input type="text" value={editedReportType} onChange={(e) => setEditedReportType(e.target.value)} className={styles.inputField} placeholder="Ej: ingresos_gastos, flujo_caja, balance_general" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><CalendarIcon size={16} /> {t('financialReporterModal.startDateLabel') || 'Fecha de Inicio'}</span>
            <input type="text" value={editedStartDate} onChange={(e) => setEditedStartDate(e.target.value)} className={styles.inputField} placeholder="YYYY-MM-DD" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><CalendarIcon size={16} /> {t('financialReporterModal.endDateLabel') || 'Fecha de Fin'}</span>
            <input type="text" value={editedEndDate} onChange={(e) => setEditedEndDate(e.target.value)} className={styles.inputField} placeholder="YYYY-MM-DD" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Info size={16} /> {t('financialReporterModal.metricsLabel') || 'Métricas a Destacar (separadas por línea)'}</span>
            <textarea value={editedMetrics} onChange={(e) => setEditedMetrics(e.target.value)} rows={3} className={styles.inputField} placeholder="beneficio_neto&#10;margen_bruto" />
          </label>
        </div>
        <div className={styles.modalActions}>
          <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>{t('common.cancelButton')}</button>
          <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>{t('common.confirmButton')}</button>
        </div>
      </div>
    </div>
  );
}