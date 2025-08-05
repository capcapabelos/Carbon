import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { FileText, Type, XCircle, Info, ChevronDown, BookOpen, Target, Hash } from 'lucide-react'; // Añadimos iconos para los nuevos campos
import styles from '@/styles/modals/GenericModal.module.css';

interface ActionDetails {
  contentType?: string;
  topic?: string;
  generatedContent?: string;
  message?: string;
  length?: string;
  keywords?: string;
  tone?: string;
  product_or_brand_name?: string; // <-- AÑADIDO
}

interface InitialArgs {
  contentType?: string;
  topic?: string;
  length?: string;
  keywords?: string;
  tone?: string;
  product_or_brand_name?: string; // <-- AÑADIDO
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

  const defaultContentType = initialArgs?.contentType || actionDetails?.contentType || t('contentGeneratorModal.defaultContentType', { defaultValue: "Artículo de Blog" });
  const defaultTopic = initialArgs?.topic || actionDetails?.topic || "";
  const defaultLength = initialArgs?.length || actionDetails?.length || "";
  const defaultKeywords = initialArgs?.keywords || actionDetails?.keywords || "";
  const defaultTone = initialArgs?.tone || actionDetails?.tone || "";
  const defaultProductName = initialArgs?.product_or_brand_name || actionDetails?.product_or_brand_name || ""; // <-- AÑADIDO

  const [editedContentType, setEditedContentType] = useState(defaultContentType);
  const [editedTopic, setEditedTopic] = useState(defaultTopic);
  const [editedLength, setEditedLength] = useState(defaultLength);
  const [editedKeywords, setEditedKeywords] = useState(defaultKeywords);
  const [editedTone, setEditedTone] = useState(defaultTone);
  const [editedProductName, setEditedProductName] = useState(defaultProductName); // <-- AÑADIDO

  useEffect(() => {
    if (initialArgs) {
      setEditedContentType(initialArgs.contentType || defaultContentType);
      setEditedTopic(initialArgs.topic || "");
      setEditedLength(initialArgs.length || "");
      setEditedKeywords(initialArgs.keywords || "");
      setEditedTone(initialArgs.tone || "");
      setEditedProductName(initialArgs.product_or_brand_name || ""); // <-- AÑADIDO
    }
  }, [initialArgs, defaultContentType]);

  const handleConfirm = () => {
    onConfirm({
      contentType: editedContentType.trim(),
      topic: editedTopic.trim(),
      length: editedLength.trim() || undefined,
      keywords: editedKeywords.trim() || undefined,
      tone: editedTone.trim() || undefined,
      product_or_brand_name: editedProductName.trim() || undefined, // <-- AÑADIDO
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal', { defaultValue: 'Cerrar' })}>
          <XCircle size={20} />
        </button>
        <div className={styles.modalHeader}>
          <FileText size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('contentGeneratorModal.title', { defaultValue: 'Generar Contenido' })}</h2>
        </div>
        <p className={styles.modalDescription}>
          {t('contentGeneratorModal.description', { defaultValue: 'Define los parámetros para generar tu contenido.' })}
        </p>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Type size={16} /> {t('contentGeneratorModal.contentTypeLabel', { defaultValue: 'Tipo de Contenido' })}</span>
            <input
              type="text"
              value={editedContentType}
              onChange={(e) => setEditedContentType(e.target.value)}
              className={styles.inputField}
              placeholder={t('contentGeneratorModal.contentTypePlaceholder', { defaultValue: 'Artículo de Blog, Email, FAQ' })}
            />
          </label>
          {/* ⭐⭐ CAMPO AÑADIDO ⭐⭐ */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><BookOpen size={16} /> {t('contentGeneratorModal.productNameLabel', { defaultValue: 'Nombre del Producto/Marca' })}</span>
            <input
              type="text"
              value={editedProductName}
              onChange={(e) => setEditedProductName(e.target.value)}
              className={styles.inputField}
              placeholder={t('contentGeneratorModal.productNamePlaceholder', { defaultValue: 'Ej: Kit de jardinería, EcoChic' })}
            />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><BookOpen size={16} /> {t('contentGeneratorModal.topicLabel', { defaultValue: 'Tema Principal' })}</span>
            <input
              type="text"
              value={editedTopic}
              onChange={(e) => setEditedTopic(e.target.value)}
              className={styles.inputField}
              placeholder={t('contentGeneratorModal.topicPlaceholder', { defaultValue: 'Ej: Cómo elegir una cafetera, Consejos de marketing' })}
            />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Type size={16} /> {t('contentGeneratorModal.lengthLabel', { defaultValue: 'Extensión (Opcional)' })}</span>
            <input
              type="text"
              value={editedLength}
              onChange={(e) => setEditedLength(e.target.value)}
              className={styles.inputField}
              placeholder={t('contentGeneratorModal.lengthPlaceholder', { defaultValue: 'corto, medio, largo' })}
            />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Hash size={16} /> {t('contentGeneratorModal.keywordsLabel', { defaultValue: 'Palabras Clave (Opcional)' })}</span>
            <input
              type="text"
              value={editedKeywords}
              onChange={(e) => setEditedKeywords(e.target.value)}
              className={styles.inputField}
              placeholder={t('contentGeneratorModal.keywordsPlaceholder', { defaultValue: 'SEO, marketing digital' })}
            />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Target size={16} /> {t('contentGeneratorModal.toneLabel', { defaultValue: 'Tono (Opcional)' })}</span>
            <input
              type="text"
              value={editedTone}
              onChange={(e) => setEditedTone(e.target.value)}
              className={styles.inputField}
              placeholder={t('contentGeneratorModal.tonePlaceholder', { defaultValue: 'formal, amigable, persuasivo' })}
            />
          </label>
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('contentGeneratorModal.originalDetailsSummary', { defaultValue: 'Ver detalles originales' })}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}>
                <strong>{t('contentGeneratorModal.originalContentType', { defaultValue: 'Tipo de Contenido Original' })}:</strong> {actionDetails.contentType || initialArgs?.contentType || 'No disponible'}
              </p>
              <p className={styles.detailItem}>
                <strong>{t('contentGeneratorModal.originalProductName', { defaultValue: 'Nombre de Producto/Marca Original' })}:</strong> {actionDetails.product_or_brand_name || initialArgs?.product_or_brand_name || 'No disponible'}
              </p>
              <p className={styles.detailItem}>
                <strong>{t('contentGeneratorModal.originalTopic', { defaultValue: 'Tema Original' })}:</strong> {actionDetails.topic || initialArgs?.topic || 'No disponible'}
              </p>
              <p className={styles.detailItem}>
                <strong>{t('contentGeneratorModal.originalLength', { defaultValue: 'Extensión Original' })}:</strong> {actionDetails.length || initialArgs?.length || 'No disponible'}
              </p>
              <p className={styles.detailItem}>
                <strong>{t('contentGeneratorModal.originalKeywords', { defaultValue: 'Palabras Clave Originales' })}:</strong> {actionDetails.keywords || initialArgs?.keywords || 'No disponible'}
              </p>
              <p className={styles.detailItem}>
                <strong>{t('contentGeneratorModal.originalTone', { defaultValue: 'Tono Original' })}:</strong> {actionDetails.tone || initialArgs?.tone || 'No disponible'}
              </p>
              {actionDetails.message && <p className={styles.detailItem}><strong>{t('common.message', { defaultValue: 'Mensaje' })}:</strong> {actionDetails.message}</p>}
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