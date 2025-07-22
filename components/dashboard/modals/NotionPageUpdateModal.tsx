import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  FileEdit, // Icono principal para actualizar página (editar documento)
  Notebook, // Para el título de la página
  FileText, // Para el contenido a actualizar
  Key, // Para propiedades actualizadas
  Info, // Para detalles generales
  Link as LinkIcon, // Para la URL de la página
  XCircle, // Para botón de cerrar
  ChevronDown, // Para detalles colapsables
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
} from 'lucide-react';
import styles from '@/styles/modals/NotionPageUpdateModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  page_id: string;
  page_title?: string;
  page_url?: string;
  status?: string;
  message?: string;
}

interface InitialArgs {
  page_id: string;
  properties?: { [key: string]: any }; // Propiedades que se intentaron actualizar
  new_content?: string; // Contenido que se intentó añadir o actualizar
}

interface NotionPageUpdateModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function NotionPageUpdateModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: NotionPageUpdateModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const [editedNewContent, setEditedNewContent] = useState(initialArgs?.new_content || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedNewContent(initialArgs.new_content || '');
    }
  }, [initialArgs]);

  // Se omite la lógica de cerrar al hacer clic fuera si no se desea ese comportamiento.

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      page_id: initialArgs?.page_id!, // Mantiene el ID original (no debe ser null aquí si se está actualizando)
      properties: initialArgs?.properties, // Mantiene propiedades originales si no se editan
      new_content: editedNewContent, // Solo modifica el contenido
    };
    onConfirm(modifiedArgs);
  };

  const pageTitle = actionDetails.page_title || initialArgs?.page_id || t('notionModals.unknownPage');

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
          <FileEdit size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('notionPageUpdateModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('notionPageUpdateModal.description')}
        </p>

        <div className={styles.formSection}>
          {/* Información de la página a actualizar */}
          <p className={styles.detailItem}>
            <Notebook size={16} className={styles.detailIcon} />
            <strong>{t('notionPageUpdateModal.pageTitleLabel')}:</strong> {pageTitle}
          </p>
          <p className={styles.detailItem}>
            <Info size={16} className={styles.detailIcon} />
            <strong>{t('notionPageUpdateModal.pageIdLabel')}:</strong> {actionDetails.page_id || t('common.notAvailable')}
          </p>

          {/* CAMPO EDITABLE: Contenido a añadir/actualizar */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <FileText size={16} /> {t('notionPageUpdateModal.contentToUpdateLabel')}
            </span>
            <textarea
              value={editedNewContent}
              onChange={(e) => setEditedNewContent(e.target.value)}
              rows={8} /* Altura generosa para contenido */
              className={styles.inputField}
            />
          </label>

          {/* Detalles originales y propiedades */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('notionPageUpdateModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              {initialArgs?.properties && Object.keys(initialArgs.properties).length > 0 && (
                <p className={styles.detailItem}>
                  <Key size={16} className={styles.detailIcon} />
                  <strong>{t('notionPageUpdateModal.propertiesUpdatedLabel')}:</strong>{' '}
                  {JSON.stringify(initialArgs.properties, null, 2)}
                </p>
              )}
              {initialArgs?.new_content && (
                <p className={styles.detailItem}>
                  <FileText size={16} className={styles.detailIcon} />
                  <strong>{t('notionPageUpdateModal.originalContentSnippet')}:</strong>{' '}
                  {initialArgs.new_content.substring(0, 150)}
                  {initialArgs.new_content.length > 150 ? '...' : ''}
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
                  <strong>{t('notionPageUpdateModal.viewPage')}:</strong>{' '}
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