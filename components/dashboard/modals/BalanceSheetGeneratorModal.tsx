'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { Scale, XCircle, Info, ChevronDown, Calendar as CalendarIcon, Wallet, ArrowDownCircle } from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

interface AssetOrLiability {
  name: string;
  value: number;
}

interface InitialArgs {
  assets_data: AssetOrLiability[];
  liabilities_data: AssetOrLiability[];
  report_date?: string;
}

interface BalanceSheetGeneratorModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

// Función auxiliar para convertir el texto en un array de objetos
const parseData = (text: string): AssetOrLiability[] => {
  return text.split('\n').map(line => {
    const [name, valueStr] = line.split(':').map(s => s.trim());
    const value = parseFloat(valueStr.replace(/[^0-9.]/g, ''));
    return { name, value: isNaN(value) ? 0 : value };
  }).filter(item => item.name);
};

// Función auxiliar para convertir el array de objetos en texto
const formatData = (items: AssetOrLiability[]): string => {
  return items.map(item => `${item.name}: ${item.value.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })}`).join('\n');
};

export default function BalanceSheetGeneratorModal({ isOpen, onConfirm, onCancel, initialArgs, t }: BalanceSheetGeneratorModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();

  const [editedAssets, setEditedAssets] = useState('');
  const [editedLiabilities, setEditedLiabilities] = useState('');
  const [editedReportDate, setEditedReportDate] = useState(initialArgs?.report_date || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedAssets(formatData(initialArgs.assets_data));
      setEditedLiabilities(formatData(initialArgs.liabilities_data));
      setEditedReportDate(initialArgs.report_date || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      assets_data: parseData(editedAssets),
      liabilities_data: parseData(editedLiabilities),
      report_date: editedReportDate.trim() || undefined,
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>

        <div className={styles.modalHeader}>
          <Scale size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('balanceSheetGeneratorModal.title') || 'Confirmar Balance General'}</h2>
        </div>
        
        <p className={styles.modalDescription}>
          {t('balanceSheetGeneratorModal.description') || 'Revisa y confirma los activos y pasivos para generar el balance.'}
        </p>

        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><CalendarIcon size={16} /> {t('balanceSheetGeneratorModal.reportDateLabel') || 'Fecha del Balance'}</span>
            <input type="text" value={editedReportDate} onChange={(e) => setEditedReportDate(e.target.value)} className={styles.inputField} placeholder="YYYY-MM-DD" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Wallet size={16} /> {t('balanceSheetGeneratorModal.assetsLabel') || 'Activos (Nombre: Valor)'}</span>
            <textarea value={editedAssets} onChange={(e) => setEditedAssets(e.target.value)} rows={5} className={styles.inputField} placeholder="Efectivo: 25000&#10;Cuentas por cobrar: 10000" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><ArrowDownCircle size={16} /> {t('balanceSheetGeneratorModal.liabilitiesLabel') || 'Pasivos (Nombre: Valor)'}</span>
            <textarea value={editedLiabilities} onChange={(e) => setEditedLiabilities(e.target.value)} rows={5} className={styles.inputField} placeholder="Cuentas por pagar: 15000&#10;Préstamos: 5000" />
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