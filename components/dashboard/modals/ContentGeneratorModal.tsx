import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { FileText, Type, XCircle, Info, ChevronDown } from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

interface ActionDetails {
  contentType?: string; // ej. 'email', 'blog post', 'FAQ'
  topic?: string;
  generatedContent?: string;
  message?: string;
}

interface InitialArgs {
  contentType: string;
  topic: string;
  length?: string; // 'short', 'medium', 'long'
  keywords?: string;
  tone?: string;
}

interface ContentGeneratorModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function ContentGeneratorModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: ContentGeneratorModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const [editedContentType, setEditedContentType] = useState(initialArgs?.contentType || '');
  const [editedTopic, setEditedTopic] = useState(initialArgs?.topic || '');
  const [editedLength, setEditedLength] = useState(initialArgs?.length || '');
  const [editedKeywords, setEditedKeywords] = useState(initialArgs?.keywords || '');
  const [editedTone, setEditedTone] = useState(initialArgs?.tone || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedContentType(initialArgs.contentType || '');
      setEditedTopic(initialArgs.topic || '');
      setEditedLength(initialArgs.length || '');
      setEditedKeywords(initialArgs.keywords || '');
      setEditedTone(initialArgs.tone || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      contentType: editedContentType.trim(),
      topic: editedTopic.trim(),
      length: editedLength.trim() || undefined,
      keywords: editedKeywords.trim() || undefined,
      tone: editedTone.trim() || undefined,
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
          {/* Correction: The '||' operator should be outside the t() function. */}
          <h2 className={styles.modalTitle}>{t('contentGeneratorModal.title') || 'Generar Contenido'}</h2>
        </div>
        <p className={styles.modalDescription}>
          {/* Correction: The '||' operator should be outside the t() function. */}
          {t('contentGeneratorModal.description') || 'Define los parámetros para generar tu contenido.'}
        </p>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Type size={16} /> {t('contentGeneratorModal.contentTypeLabel') || 'Tipo de Contenido'}</span>
            <input type="text" value={editedContentType} onChange={(e) => setEditedContentType(e.target.value)} className={styles.inputField} placeholder="Artículo de Blog, Email, FAQ" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Type size={16} /> {t('contentGeneratorModal.topicLabel') || 'Tema Principal'}</span>
            <input type="text" value={editedTopic} onChange={(e) => setEditedTopic(e.target.value)} className={styles.inputField} />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Type size={16} /> {t('contentGeneratorModal.lengthLabel') || 'Extensión (Opcional)'}</span>
            <input type="text" value={editedLength} onChange={(e) => setEditedLength(e.target.value)} className={styles.inputField} placeholder="corto, medio, largo" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Type size={16} /> {t('contentGeneratorModal.keywordsLabel') || 'Palabras Clave (Opcional)'}</span>
            <input type="text" value={editedKeywords} onChange={(e) => setEditedKeywords(e.target.value)} className={styles.inputField} placeholder="SEO, marketing digital" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Type size={16} /> {t('contentGeneratorModal.toneLabel') || 'Tono (Opcional)'}</span>
            <input type="text" value={editedTone} onChange={(e) => setEditedTone(e.target.value)} className={styles.inputField} placeholder="formal, amigable, persuasivo" />
          </label>
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('contentGeneratorModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}><strong>{t('contentGeneratorModal.originalContentType')}:</strong> {actionDetails.contentType || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('contentGeneratorModal.originalTopic')}:</strong> {actionDetails.topic || t('common.notAvailable')}</p>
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