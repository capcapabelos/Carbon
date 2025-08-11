// src/components/dashboard/modals/MarketingStrategyModal.tsx
import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { LineChart, Briefcase, Target, XCircle, Info, ChevronDown, Users, PenTool } from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

interface ActionDetails {
  strategyType?: string;
  business?: string;
  objective?: string;
  targetAudience?: string;
  generatedStrategy?: string; // ✅ AÑADIDO
  message?: string;
}

interface InitialArgs {
  strategyType: string;
  business: string;
  objective?: string;
  targetAudience?: string;
  generatedStrategy?: string; // ✅ AÑADIDO
}

interface MarketingStrategyModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function MarketingStrategyModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: MarketingStrategyModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const [editedStrategyType, setEditedStrategyType] = useState(initialArgs?.strategyType || '');
  const [editedBusiness, setEditedBusiness] = useState(initialArgs?.business || '');
  const [editedObjective, setEditedObjective] = useState(initialArgs?.objective || '');
  const [editedTargetAudience, setEditedTargetAudience] = useState(initialArgs?.targetAudience || '');
  const [editedStrategy, setEditedStrategy] = useState(initialArgs?.generatedStrategy || ''); // ✅ AÑADIDO

  useEffect(() => {
    if (initialArgs) {
      setEditedStrategyType(initialArgs.strategyType || '');
      setEditedBusiness(initialArgs.business || '');
      setEditedObjective(initialArgs.objective || '');
      setEditedTargetAudience(initialArgs.targetAudience || '');
      setEditedStrategy(initialArgs.generatedStrategy || ''); // ✅ AÑADIDO
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      strategyType: editedStrategyType.trim(),
      business: editedBusiness.trim(),
      objective: editedObjective.trim() || undefined,
      targetAudience: editedTargetAudience.trim() || undefined,
      generatedStrategy: editedStrategy, // ✅ AÑADIDO
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>
        <div className={styles.modalHeader}>
          <LineChart size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('marketingStrategyModal.title') || 'Confirmar Estrategia de Marketing'}</h2>
        </div>
        <p className={styles.modalDescription}>
          {t('marketingStrategyModal.description') || 'Define los parámetros para tu estrategia de marketing.'}
        </p>
        <div className={styles.formSection}>
          {/* Campos de entrada */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Briefcase size={16} /> {t('marketingStrategyModal.strategyTypeLabel') || 'Tipo de Estrategia'}</span>
            <input type="text" value={editedStrategyType} onChange={(e) => setEditedStrategyType(e.target.value)} className={styles.inputField} placeholder="Marketing General, Newsletter, Redes Sociales" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Briefcase size={16} /> {t('marketingStrategyModal.businessLabel') || 'Negocio/Producto'}</span>
            <input type="text" value={editedBusiness} onChange={(e) => setEditedBusiness(e.target.value)} className={styles.inputField} placeholder="Tienda de ropa, Software SaaS" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Target size={16} /> {t('marketingStrategyModal.objectiveLabel') || 'Objetivo (Opcional)'}</span>
            <input type="text" value={editedObjective} onChange={(e) => setEditedObjective(e.target.value)} className={styles.inputField} placeholder="Aumentar ventas, Mejorar reconocimiento" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Users size={16} /> {t('marketingStrategyModal.targetAudienceLabel') || 'Audiencia Objetivo (Opcional)'}</span>
            <input type="text" value={editedTargetAudience} onChange={(e) => setEditedTargetAudience(e.target.value)} className={styles.inputField} placeholder="Jóvenes, Pequeñas empresas" />
          </label>
          
          {/* ✅ AÑADIDO: Campo de texto grande para la estrategia generada */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><PenTool size={16} /> {t('marketingStrategyModal.generatedStrategyLabel') || 'Estrategia Generada'}</span>
            <textarea
              value={editedStrategy}
              onChange={(e) => setEditedStrategy(e.target.value)}
              rows={10}
              className={styles.inputField}
              placeholder={t('marketingStrategyModal.strategyPlaceholder') || 'La estrategia de marketing detallada aparecerá aquí...'}
              readOnly={true}
            />
          </label>
          
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('marketingStrategyModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}><strong>{t('marketingStrategyModal.originalStrategyType') || 'Tipo de Estrategia Original'}:</strong> {actionDetails.strategyType || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('marketingStrategyModal.originalBusiness') || 'Negocio/Producto Original'}:</strong> {actionDetails.business || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('common.message') || 'Mensaje'}:</strong> {actionDetails.message || t('common.notAvailable')}</p>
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