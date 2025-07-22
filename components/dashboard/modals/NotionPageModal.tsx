import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Notebook, // Icono principal de Notion
  Heading1, // Para el título de la página
  FileText, // Para el contenido de la página
  Folder, // Para el parent_id (página o base de datos padre)
  Database, // Para is_database_item (si es un ítem de base de datos)
  Key, // Para propiedades de base de datos
  Info, // Para detalles generales
  Link as LinkIcon, // Para la URL de la página
  XCircle, // Para botón de cerrar
  ChevronDown, // Para detalles colapsables
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
} from 'lucide-react';
import styles from '@/styles/modals/NotionPageModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  page_id?: string;
  page_title?: string;
  page_url?: string; // URL de la página creada en Notion
  status?: string;
  message?: string;
}

interface InitialArgs {
  title: string;
  content?: string;
  parent_id?: string; // ID de la página o base de datos padre
  is_database_item?: boolean; // Si es un ítem de base de datos
  properties?: { [key: string]: any }; // Propiedades si es un ítem de base de datos
}

interface NotionPageModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function NotionPageModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: NotionPageModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const [editedTitle, setEditedTitle] = useState(initialArgs?.title || '');
  const [editedContent, setEditedContent] = useState(initialArgs?.content || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedTitle(initialArgs.title || '');
      setEditedContent(initialArgs.content || '');
    }
  }, [initialArgs]);

  // Se omite la lógica de cerrar al hacer clic fuera si no se desea ese comportamiento.

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      ...initialArgs!, // Mantener parent_id, is_database_item, properties originales
      title: editedTitle,
      content: editedContent,
    };
    onConfirm(modifiedArgs);
  };

  const statusIcon = actionDetails.status === 'success' ? (
    <CheckCircle size={18} className={styles.successIcon} />
  ) : actionDetails.status === 'error' ? (
    <ErrorCircle size={18} className={styles.errorIcon} />
  ) : null;

  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalContent} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>

        <div className={styles.modalHeader}>
          <Notebook size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('notionPageModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('notionPageModal.description')}
        </p>

        <div className={styles.formSection}>
          {/* CAMPO EDITABLE: Título */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Heading1 size={16} /> {t('notionPageModal.titleLabel')}
            </span>
            <input
              type="text"
              value={editedTitle}
              onChange={(e) => setEditedTitle(e.target.value)}
              className={styles.inputField}
            />
          </label>

          {/* CAMPO EDITABLE: Contenido */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <FileText size={16} /> {t('notionPageModal.contentLabel')}
            </span>
            <textarea
              value={editedContent}
              onChange={(e) => setEditedContent(e.target.value)}
              rows={8} /* Más filas para el contenido de la página */
              className={styles.inputField}
            />
          </label>

          {/* Detalles originales (colapsables) */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('notionPageModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}>
                <strong>{t('notionPageModal.originalTitle')}:</strong>{' '}
                {initialArgs?.title || t('common.notAvailable')}
              </p>
              {initialArgs?.content && (
                <p className={styles.detailItem}>
                  <FileText size={16} className={styles.detailIcon} />
                  <strong>{t('notionPageModal.originalContentSnippet')}:</strong>{' '}
                  {initialArgs.content.substring(0, 150)}
                  {initialArgs.content.length > 150 ? '...' : ''}
                </p>
              )}
              {initialArgs?.parent_id && (
                <p className={styles.detailItem}>
                  <Folder size={16} className={styles.detailIcon} />
                  <strong>{t('notionPageModal.parentIdLabel')}:</strong> {initialArgs.parent_id}
                </p>
              )}
              {initialArgs?.is_database_item !== undefined && (
                <p className={styles.detailItem}>
                  <Database size={16} className={styles.detailIcon} />
                  <strong>{t('notionPageModal.isDatabaseItemLabel')}:</strong>{' '}
                  {initialArgs.is_database_item ? t('common.yes') : t('common.no')}
                </p>
              )}
              {initialArgs?.properties && Object.keys(initialArgs.properties).length > 0 && (
                <p className={styles.detailItem}>
                  <Key size={16} className={styles.detailIcon} />
                  <strong>{t('notionPageModal.propertiesLabel')}:</strong>{' '}
                  {JSON.stringify(initialArgs.properties, null, 2)}
                </p>
              )}

              {actionDetails.page_id && (
                <p className={styles.detailItem}>
                  <Info size={16} className={styles.detailIcon} />
                  <strong>{t('notionPageModal.pageIdLabel')}:</strong> {actionDetails.page_id}
                </p>
              )}
              {actionDetails.status && (
                <p className={styles.detailItem}>
                  {statusIcon}
                  <strong>{t('common.statusLabel')}:</strong>{' '}
                  {actionDetails.status === 'success' ? t('common.success') : t('common.error')}
                </p>
              )}
              {actionDetails.message && (
                <p className={styles.detailItem}>
                  <strong>{t('common.messageLabel')}:</strong> {actionDetails.message}
                </p>
              )}
              {actionDetails.page_url && (
                <p className={styles.detailItem}>
                  <LinkIcon size={16} className={styles.detailIcon} />
                  <strong>{t('notionPageModal.viewPage')}:</strong>{' '}
                  <a
                    href={actionDetails.page_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.actionLink}
                  >
                    {t('common.openLink')}
                  </a>
                </p>
              )}
            </div>
          </details>
        </div>

        {/* Botones de acción del modal */}
        <div className={styles.modalActions}>
          <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>
            {t('common.cancelButton')}
          </button>
          <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>
            {t('common.confirmButton')}
          </button>
        </div>
      </div>
    </div>
  );
}