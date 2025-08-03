// src/components/dashboard/modals/ImageGenerationModal.tsx
import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { Image as ImageIcon, Sparkles, XCircle, Info, ChevronDown } from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css'; // Asegúrate de tener este CSS

interface ActionDetails {
  prompt?: string;
  style?: string;
  count?: number;
  message?: string;
}

interface InitialArgs {
  prompt: string;
  style?: string;
  count?: number;
}

interface ImageGenerationModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function ImageGenerationModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: ImageGenerationModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const [editedPrompt, setEditedPrompt] = useState(initialArgs?.prompt || '');
  const [editedStyle, setEditedStyle] = useState(initialArgs?.style || '');
  const [editedCount, setEditedCount] = useState(initialArgs?.count ? String(initialArgs.count) : '1');

  useEffect(() => {
    if (initialArgs) {
      setEditedPrompt(initialArgs.prompt || '');
      setEditedStyle(initialArgs.style || '');
      setEditedCount(initialArgs.count ? String(initialArgs.count) : '1');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      prompt: editedPrompt.trim(),
      style: editedStyle.trim() || undefined,
      count: parseInt(editedCount, 10) || 1,
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>
        <div className={styles.modalHeader}>
          <ImageIcon size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('imageGenerationModal.title') || 'Generar Imagen'}</h2>
        </div>
        <p className={styles.modalDescription}>
          {t('imageGenerationModal.description') || 'Confirma los detalles para generar la imagen.'}
        </p>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Sparkles size={16} /> {t('imageGenerationModal.promptLabel') || 'Descripción de la Imagen'}</span>
            <textarea
              value={editedPrompt}
              onChange={(e) => setEditedPrompt(e.target.value)}
              className={styles.inputField}
              placeholder={t('imageGenerationModal.promptPlaceholder') || 'Un perro astronauta en la luna'}
              rows={3}
            />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Sparkles size={16} /> {t('imageGenerationModal.styleLabel') || 'Estilo (Opcional)'}</span>
            <input
              type="text"
              value={editedStyle}
              onChange={(e) => setEditedStyle(e.target.value)}
              className={styles.inputField}
              placeholder={t('imageGenerationModal.stylePlaceholder') || 'fotorrealista, acuarela, dibujo animado'}
            />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Sparkles size={16} /> {t('imageGenerationModal.countLabel') || 'Cantidad de Imágenes'}</span>
            <input
              type="number"
              value={editedCount}
              onChange={(e) => setEditedCount(e.target.value)}
              className={styles.inputField}
              min="1"
              max="4"
            />
          </label>
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('imageGenerationModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}><strong>{t('imageGenerationModal.originalPrompt') || 'Prompt Original'}:</strong> {actionDetails.prompt || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('imageGenerationModal.originalStyle') || 'Estilo Original'}:</strong> {actionDetails.style || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('imageGenerationModal.originalCount') || 'Cantidad Original'}:</strong> {actionDetails.count || t('common.notAvailable')}</p>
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