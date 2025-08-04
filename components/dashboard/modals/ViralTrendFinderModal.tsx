// src/components/dashboard/modals/ViralTrendFinderModal.tsx
import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  TrendingUp,
  Globe,
  Tag,
  List,
  Briefcase, // Nuevo icono para 'Industry'
  XCircle,
  Info,
  ChevronDown,
} from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

interface ActionDetails {
  platform?: string;
  category?: string;
  limit?: number;
  industry?: string; // Añadido aquí también
  message?: string;
}

interface InitialArgs {
  platform: string;
  category: string;
  limit: number;
  industry?: string; // Añadido aquí
}

interface ViralTrendFinderModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function ViralTrendFinderModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: ViralTrendFinderModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const [editedPlatform, setEditedPlatform] = useState(initialArgs?.platform || '');
  const [editedCategory, setEditedCategory] = useState(initialArgs?.category || '');
  const [editedLimit, setEditedLimit] = useState(initialArgs?.limit ? String(initialArgs.limit) : '');
  const [editedIndustry, setEditedIndustry] = useState(initialArgs?.industry || ''); // Nuevo estado

  useEffect(() => {
    if (initialArgs) {
      setEditedPlatform(initialArgs.platform || '');
      setEditedCategory(initialArgs.category || '');
      setEditedLimit(initialArgs.limit ? String(initialArgs.limit) : '');
      setEditedIndustry(initialArgs.industry || ''); // Inicializar nuevo estado
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      platform: editedPlatform.trim(),
      category: editedCategory.trim(),
      limit: parseInt(editedLimit, 10),
      industry: editedIndustry.trim() || undefined, // Ensure industry is included and can be undefined if empty
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>
        <div className={styles.modalHeader}>
          <TrendingUp size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('viralTrendFinderModal.title') || 'Confirmar Búsqueda de Tendencias'}</h2>
        </div>
        <p className={styles.modalDescription}>
          {t('viralTrendFinderModal.description') || 'Por favor, revisa y confirma los detalles para buscar tendencias virales.'}
        </p>
        <div className={styles.formSection}>
          {/* CAMPO EDITABLE: Plataforma */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Globe size={16} /> {t('viralTrendFinderModal.platformLabel') || 'Plataforma (ej. TikTok)'}</span>
            <input
              type="text"
              value={editedPlatform}
              onChange={(e) => setEditedPlatform(e.target.value)}
              className={styles.inputField}
              placeholder="TikTok, Instagram, X"
            />
          </label>

          {/* CAMPO EDITABLE: Categoría */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Tag size={16} /> {t('viralTrendFinderModal.categoryLabel') || 'Categoría (ej. moda)'}</span>
            <input
              type="text"
              value={editedCategory}
              onChange={(e) => setEditedCategory(e.target.value)}
              className={styles.inputField}
              placeholder="moda, tecnología, cocina"
            />
          </label>

          {/* NUEVO CAMPO EDITABLE: Industria */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Briefcase size={16} /> {t('viralTrendFinderModal.industryLabel') || 'Industria (Obligatorio)'}</span>
            <input
              type="text"
              value={editedIndustry}
              onChange={(e) => setEditedIndustry(e.target.value)}
              className={styles.inputField}
              placeholder="e-commerce, automotriz, fitness"
            />
          </label>

          {/* CAMPO EDITABLE: Límite */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><List size={16} /> {t('viralTrendFinderModal.limitLabel') || 'Número de tendencias a buscar'}</span>
            <input
              type="number"
              value={editedLimit}
              onChange={(e) => setEditedLimit(e.target.value)}
              className={styles.inputField}
              placeholder="3"
              min="1"
            />
          </label>

          {/* Detalles originales (colapsables) */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('viralTrendFinderModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}><strong>{t('viralTrendFinderModal.originalPlatform') || 'Plataforma Original'}:</strong> {actionDetails.platform || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('viralTrendFinderModal.originalCategory') || 'Categoría Original'}:</strong> {actionDetails.category || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('viralTrendFinderModal.originalIndustry') || 'Industria Original'}:</strong> {actionDetails.industry || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('viralTrendFinderModal.originalLimit') || 'Límite Original'}:</strong> {actionDetails.limit || t('common.notAvailable')}</p>
              {actionDetails.message && <p className={styles.detailItem}><strong>{t('common.message') || 'Mensaje'}:</strong> {actionDetails.message}</p>}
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