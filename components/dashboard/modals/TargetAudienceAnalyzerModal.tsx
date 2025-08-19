'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { Target, Info, XCircle, FileText, ChevronDown } from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

interface ActionDetails {
  product_service_name?: string;
  current_customer_description?: string;
  industry_context?: string;
  message?: string;
}

interface InitialArgs {
  product_service_name: string;
  current_customer_description?: string;
  industry_context?: string;
}

interface TargetAudienceAnalyzerModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function TargetAudienceAnalyzerModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: TargetAudienceAnalyzerModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  
  const [editedProductName, setEditedProductName] = useState(initialArgs?.product_service_name || '');
  const [editedCustomerDescription, setEditedCustomerDescription] = useState(initialArgs?.current_customer_description || '');
  const [editedIndustryContext, setEditedIndustryContext] = useState(initialArgs?.industry_context || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedProductName(initialArgs.product_service_name || '');
      setEditedCustomerDescription(initialArgs.current_customer_description || '');
      setEditedIndustryContext(initialArgs.industry_context || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    const argsToConfirm: InitialArgs = {
      product_service_name: editedProductName.trim(),
      current_customer_description: editedCustomerDescription.trim() || undefined,
      industry_context: editedIndustryContext.trim() || undefined,
    };
    
    // Elimina los campos que quedan vacíos para evitar errores en la API
    Object.keys(argsToConfirm).forEach(key => {
      if (argsToConfirm[key as keyof InitialArgs] === null || argsToConfirm[key as keyof InitialArgs] === undefined || argsToConfirm[key as keyof InitialArgs] === '') {
        delete argsToConfirm[key as keyof InitialArgs];
      }
    });

    onConfirm(argsToConfirm);
  };
  
  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal', { defaultValue: 'Cerrar' })}>
          <XCircle size={20} />
        </button>
        <div className={styles.modalHeader}>
          <Target size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('targetAudienceAnalyzerModal.title', { defaultValue: 'Analizar Público Objetivo' })}</h2>
        </div>
        <p className={styles.modalDescription}>
          {t('targetAudienceAnalyzerModal.description', { defaultValue: 'Define los detalles del producto o servicio para obtener un análisis de audiencia preciso.' })}
        </p>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><FileText size={16} /> {t('targetAudienceAnalyzerModal.productNameLabel', { defaultValue: 'Nombre del Producto o Servicio' })}</span>
            <input
              type="text"
              value={editedProductName}
              onChange={(e) => setEditedProductName(e.target.value)}
              className={styles.inputField}
              placeholder={t('targetAudienceAnalyzerModal.productNamePlaceholder', { defaultValue: 'Ej: Marca de café premium, Software de gestión' })}
            />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Info size={16} /> {t('targetAudienceAnalyzerModal.customerDescriptionLabel', { defaultValue: 'Descripción del Cliente Ideal (Opcional)' })}</span>
            <textarea
              value={editedCustomerDescription}
              onChange={(e) => setEditedCustomerDescription(e.target.value)}
              rows={4}
              className={styles.inputField}
              placeholder={t('targetAudienceAnalyzerModal.customerDescriptionPlaceholder', { defaultValue: 'Ej: Millennials de 25-40 años, interesados en sostenibilidad y tecnología.' })}
            />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Info size={16} /> {t('targetAudienceAnalyzerModal.industryContextLabel', { defaultValue: 'Contexto de la Industria (Opcional)' })}</span>
            <textarea
              value={editedIndustryContext}
              onChange={(e) => setEditedIndustryContext(e.target.value)}
              rows={4}
              className={styles.inputField}
              placeholder={t('targetAudienceAnalyzerModal.industryContextPlaceholder', { defaultValue: 'Ej: Mercado de alimentos orgánicos, Industria del desarrollo de software.' })}
            />
          </label>

          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('common.originalDetails', { defaultValue: 'Ver detalles originales' })}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}><strong>{t('common.message', { defaultValue: 'Mensaje original' })}:</strong> {actionDetails.message || t('common.notAvailable', { defaultValue: 'No disponible' })}</p>
            </div>
          </details>
        </div>
        <div className={styles.modalActions}>
          <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>{t('common.cancelButton', { defaultValue: 'Cancelar' })}</button>
          <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>{t('common.confirmButton', { defaultValue: 'Confirmar' })}</button>
        </div>
      </div>
    </div>
  );
}