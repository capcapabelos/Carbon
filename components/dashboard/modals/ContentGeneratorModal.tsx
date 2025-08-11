import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { FileText, Type, XCircle, Info, ChevronDown, BookOpen, Target, Hash, PenTool } from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

// Interfaces actualizadas para incluir el campo principal de contenido
interface ActionDetails {
  contentType?: string;
  topic?: string;
  generatedContent?: string; // <-- AÑADIDO
  message?: string;
  length?: string;
  keywords?: string;
  tone?: string;
  product_or_brand_name?: string;
}

interface InitialArgs {
  contentType?: string;
  topic?: string;
  generatedContent?: string; // <-- AÑADIDO
  length?: string;
  keywords?: string;
  tone?: string;
  product_or_brand_name?: string;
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

  // Estados del formulario, incluyendo el nuevo campo de contenido
  const [editedContentType, setEditedContentType] = useState(initialArgs?.contentType || "");
  const [editedTopic, setEditedTopic] = useState(initialArgs?.topic || "");
  const [editedContent, setEditedContent] = useState(initialArgs?.generatedContent || ""); // <-- AÑADIDO
  const [editedLength, setEditedLength] = useState(initialArgs?.length || "");
  const [editedKeywords, setEditedKeywords] = useState(initialArgs?.keywords || "");
  const [editedTone, setEditedTone] = useState(initialArgs?.tone || "");
  const [editedProductName, setEditedProductName] = useState(initialArgs?.product_or_brand_name || "");

  useEffect(() => {
    if (initialArgs) {
      setEditedContentType(initialArgs.contentType || "");
      setEditedTopic(initialArgs.topic || "");
      setEditedContent(initialArgs.generatedContent || ""); // <-- AÑADIDO
      setEditedLength(initialArgs.length || "");
      setEditedKeywords(initialArgs.keywords || "");
      setEditedTone(initialArgs.tone || "");
      setEditedProductName(initialArgs.product_or_brand_name || "");
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      contentType: editedContentType.trim(),
      topic: editedTopic.trim(),
      generatedContent: editedContent.trim(), // <-- AÑADIDO
      length: editedLength.trim() || undefined,
      keywords: editedKeywords.trim() || undefined,
      tone: editedTone.trim() || undefined,
      product_or_brand_name: editedProductName.trim() || undefined,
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
          {t('contentGeneratorModal.description', { defaultValue: 'Revisa o ajusta los parámetros y el contenido generado antes de confirmar.' })}
        </p>
        <div className={styles.formSection}>
          {/* Campo para el Tema Principal */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><BookOpen size={16} /> {t('contentGeneratorModal.topicLabel', { defaultValue: 'Tema Principal / Título' })}</span>
            <input
              type="text"
              value={editedTopic}
              onChange={(e) => setEditedTopic(e.target.value)}
              className={styles.inputField}
              placeholder={t('contentGeneratorModal.topicPlaceholder', { defaultValue: 'Ej: Cómo elegir una cafetera, Consejos de marketing' })}
            />
          </label>

          {/* ⭐⭐ CAMPO PRINCIPAL AÑADIDO PARA TEXTO LARGO ⭐⭐ */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><PenTool size={16} /> {t('contentGeneratorModal.contentLabel', { defaultValue: 'Contenido Generado' })}</span>
            <textarea
              value={editedContent}
              onChange={(e) => setEditedContent(e.target.value)}
              rows={12} // Un buen tamaño para ver el contenido
              className={styles.inputField}
              placeholder={t('contentGeneratorModal.contentPlaceholder', { defaultValue: 'El contenido del artículo, email o guion aparecerá aquí...' })}
            />
          </label>
          
          {/* Resto de campos opcionales */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Type size={16} /> {t('contentGeneratorModal.contentTypeLabel', { defaultValue: 'Tipo de Contenido' })}</span>
            <input
              type="text"
              value={editedContentType}
              onChange={(e) => setEditedContentType(e.target.value)}
              className={styles.inputField}
            />
          </label>
          <label className={styles.formLabel}>
             <span className={styles.labelTitle}><Target size={16} /> {t('contentGeneratorModal.toneLabel', { defaultValue: 'Tono (Opcional)' })}</span>
            <input
              type="text"
              value={editedTone}
              onChange={(e) => setEditedTone(e.target.value)}
              className={styles.inputField}
            />
          </label>
          {/* ... puedes añadir los otros campos como 'keywords', 'length', etc. si los necesitas visibles */}
        </div>
        <div className={styles.modalActions}>
          <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>{t('common.cancelButton', { defaultValue: 'Cancelar' })}</button>
          <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>{t('common.confirmButton', { defaultValue: 'Confirmar' })}</button>
        </div>
      </div>
    </div>
  );
}