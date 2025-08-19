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

// ✅ ELIMINAMOS las funciones de parseo, ya que el LLM nos da el array de objetos directamente.

export default function BalanceSheetGeneratorModal({ isOpen, onConfirm, onCancel, initialArgs, t }: BalanceSheetGeneratorModalModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();

  // ✅ MODIFICAMOS el estado para manejar arrays de objetos.
  const [editedAssets, setEditedAssets] = useState<AssetOrLiability[]>([]);
  const [editedLiabilities, setEditedLiabilities] = useState<AssetOrLiability[]>([]);
  const [editedReportDate, setEditedReportDate] = useState(initialArgs?.report_date || '');

  useEffect(() => {
    if (initialArgs) {
      // ✅ ASIGNAMOS los arrays directamente desde initialArgs.
      setEditedAssets(initialArgs.assets_data || []);
      setEditedLiabilities(initialArgs.liabilities_data || []);
      setEditedReportDate(initialArgs.report_date || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      // ✅ PASAMOS los arrays directamente, ya que el LLM los ha generado.
      assets_data: editedAssets,
      liabilities_data: editedLiabilities,
      report_date: editedReportDate.trim() || undefined,
    });
  };

  // ✅ FUNCIONES para manejar los cambios en los campos de texto
  const handleAssetsChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      // ✅ Se necesita una función de parseo para los cambios en el frontend
      setEditedAssets(parseDataFromText(e.target.value));
  };

  const handleLiabilitiesChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      // ✅ Se necesita una función de parseo para los cambios en el frontend
      setEditedLiabilities(parseDataFromText(e.target.value));
  };
    
  // ✅ Nueva función auxiliar para el parseo del texto del modal (para cambios del usuario)
  const parseDataFromText = (text: string): AssetOrLiability[] => {
      return text.split('\n').map(line => {
          const [name, valueStr] = line.split(':').map(s => s.trim());
          const value = parseFloat(valueStr.replace(/[^0-9.]/g, ''));
          return { name, value: isNaN(value) ? 0 : value };
      }).filter(item => item.name);
  };

  const formatDataToText = (items: AssetOrLiability[]): string => {
    return items.map(item => `${item.name}: ${item.value.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })}`).join('\n');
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
            <textarea value={formatDataToText(editedAssets)} onChange={handleAssetsChange} rows={5} className={styles.inputField} placeholder="Efectivo: 25000&#10;Cuentas por cobrar: 10000" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><ArrowDownCircle size={16} /> {t('balanceSheetGeneratorModal.liabilitiesLabel') || 'Pasivos (Nombre: Valor)'}</span>
            <textarea value={formatDataToText(editedLiabilities)} onChange={handleLiabilitiesChange} rows={5} className={styles.inputField} placeholder="Cuentas por pagar: 15000&#10;Préstamos: 5000" />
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