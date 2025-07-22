import React, { useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  UploadCloud, // Icono principal para subida
  File, // Para el nombre del archivo
  Tag, // Para el tipo MIME
  Folder, // Para la carpeta padre
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
  Link as LinkIcon, // Para el enlace al archivo
  Info, // Para detalles generales
  XCircle, // Para botón de cerrar
} from 'lucide-react';
import styles from '@/styles/modals/GoogleDriveUploadModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  file_id: string;
  file_name: string;
  mime_type: string;
  web_view_link?: string; // URL para ver el archivo en Google Drive
  status?: string;
  message?: string;
}

interface InitialArgs {
  filename: string;
  mime_type: string;
  content_base64: string; // El LLM no lo genera, pero se inyecta para la acción
  parent_folder_id?: string;
}

interface GoogleDriveUploadModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void; // Prop para confirmar (no hay edición aquí)
  onCancel: () => void; // Para cancelar el modal
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs; // Argumentos originales
}

export default function GoogleDriveUploadModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: GoogleDriveUploadModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // La función onConfirm simplemente pasa los initialArgs originales
  const handleConfirm = () => {
    onConfirm(initialArgs!); // Aseguramos que initialArgs no sea null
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
          <UploadCloud size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('googleDriveUploadModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('googleDriveUploadModal.description')}
        </p>

        {/* Sección de detalles de la acción (no editable) */}
        <div className={styles.detailsSection}>
          <p className={styles.detailItem}>
            <File size={16} className={styles.detailIcon} />
            <strong>{t('googleDriveUploadModal.fileNameLabel')}:</strong>{' '}
            {actionDetails.file_name || initialArgs?.filename || t('common.notAvailable')}
          </p>
          <p className={styles.detailItem}>
            <Info size={16} className={styles.detailIcon} />
            <strong>{t('googleDriveUploadModal.fileIdLabel')}:</strong>{' '}
            {actionDetails.file_id || t('common.notAvailable')}
          </p>
          <p className={styles.detailItem}>
            <Tag size={16} className={styles.detailIcon} />
            <strong>{t('googleDriveUploadModal.mimeTypeLabel')}:</strong>{' '}
            {actionDetails.mime_type || initialArgs?.mime_type || t('common.notAvailable')}
          </p>
          {initialArgs?.parent_folder_id && (
            <p className={styles.detailItem}>
              <Folder size={16} className={styles.detailIcon} />
              <strong>{t('googleDriveUploadModal.parentFolderLabel')}:</strong>{' '}
              {initialArgs.parent_folder_id}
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

          {actionDetails.web_view_link && (
            <p className={styles.detailItem}>
              <LinkIcon size={16} className={styles.detailIcon} />
              <strong>{t('googleDriveUploadModal.viewFile')}:</strong>{' '}
              <a
                href={actionDetails.web_view_link}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.actionLink}
              >
                {t('common.openLink')}
              </a>
            </p>
          )}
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