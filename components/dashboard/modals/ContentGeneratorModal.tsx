// src/components/dashboard/modals/ContentGeneratorModal.tsx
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
  // Añadimos aquí cualquier otro detalle que la IA pueda enviar y que queramos mostrar en "original details"
  length?: string;
  keywords?: string;
  tone?: string;
}

interface InitialArgs {
  contentType?: string;
  topic?: string;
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

  // Definimos valores predeterminados más específicos aquí, o una lógica de mapeo
  // Si la IA no envía 'contentType', podemos establecer uno basado en el contexto más amplio si se sabe.
  // En este ejemplo, si no se recibe, asumimos "Artículo de Blog" si no hay nada.
  const defaultContentType = initialArgs?.contentType || actionDetails?.contentType || "Artículo de Blog";
  const defaultTopic = initialArgs?.topic || actionDetails?.topic || "";
  const defaultLength = initialArgs?.length || actionDetails?.length || "";
  const defaultKeywords = initialArgs?.keywords || actionDetails?.keywords || "";
  const defaultTone = initialArgs?.tone || actionDetails?.tone || "";


  const [editedContentType, setEditedContentType] = useState(defaultContentType);
  const [editedTopic, setEditedTopic] = useState(defaultTopic);
  const [editedLength, setEditedLength] = useState(defaultLength);
  const [editedKeywords, setEditedKeywords] = useState(defaultKeywords);
  const [editedTone, setEditedTone] = useState(defaultTone);

  useEffect(() => {
    if (initialArgs) {
      setEditedContentType(initialArgs.contentType || defaultContentType);
      setEditedTopic(initialArgs.topic || ""); // No uses defaultTopic aquí, ya que se inicializó arriba.
      setEditedLength(initialArgs.length || "");
      setEditedKeywords(initialArgs.keywords || "");
      setEditedTone(initialArgs.tone || "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialArgs]); // `t` ya no es una dependencia si no se usa directamente en `useState`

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
        <button className={styles.closeButton} onClick={onCancel} aria-label="Cerrar"> {/* Hardcoded for simplicity as requested */}
          <XCircle size={20} />
        </button>
        <div className={styles.modalHeader}>
          <FileText size={32} className={styles.headerIcon} />
          {/* Hardcoded strings for simplicity as requested, ignoring t() function here */}
          <h2 className={styles.modalTitle}>Generar Contenido</h2>
        </div>
        <p className={styles.modalDescription}>
          Define los parámetros para generar tu contenido.
        </p>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Type size={16} /> Tipo de Contenido</span>
            <input
              type="text"
              value={editedContentType}
              onChange={(e) => setEditedContentType(e.target.value)}
              className={styles.inputField}
              placeholder="Artículo de Blog, Email, FAQ"
            />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Type size={16} /> Tema Principal</span>
            <input
              type="text"
              value={editedTopic}
              onChange={(e) => setEditedTopic(e.target.value)}
              className={styles.inputField}
              placeholder="Ej: Cómo elegir una cafetera, Consejos de marketing"
            />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Type size={16} /> Extensión (Opcional)</span>
            <input
              type="text"
              value={editedLength}
              onChange={(e) => setEditedLength(e.target.value)}
              className={styles.inputField}
              placeholder="corto, medio, largo"
            />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Type size={16} /> Palabras Clave (Opcional)</span>
            <input
              type="text"
              value={editedKeywords}
              onChange={(e) => setEditedKeywords(e.target.value)}
              className={styles.inputField}
              placeholder="SEO, marketing digital"
            />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Type size={16} /> Tono (Opcional)</span>
            <input
              type="text"
              value={editedTone}
              onChange={(e) => setEditedTone(e.target.value)}
              className={styles.inputField}
              placeholder="formal, amigable, persuasivo"
            />
          </label>
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> Ver detalles originales
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}>
                <strong>Tipo de Contenido Original:</strong> {actionDetails.contentType || initialArgs?.contentType || 'No disponible'}
              </p>
              <p className={styles.detailItem}>
                <strong>Tema Original:</strong> {actionDetails.topic || initialArgs?.topic || 'No disponible'}
              </p>
              <p className={styles.detailItem}>
                <strong>Extensión Original:</strong> {actionDetails.length || initialArgs?.length || 'No disponible'}
              </p>
              <p className={styles.detailItem}>
                <strong>Palabras Clave Originales:</strong> {actionDetails.keywords || initialArgs?.keywords || 'No disponible'}
              </p>
              <p className={styles.detailItem}>
                <strong>Tono Original:</strong> {actionDetails.tone || initialArgs?.tone || 'No disponible'}
              </p>
              {actionDetails.message && <p className={styles.detailItem}><strong>Mensaje:</strong> {actionDetails.message}</p>}
            </div>
          </details>
        </div>
        <div className={styles.modalActions}>
          <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>Cancelar</button>
          <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>Confirmar</button>
        </div>
      </div>
    </div>
  );
}