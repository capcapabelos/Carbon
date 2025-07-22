import React, { useRef } from 'react'; // Eliminamos useEffect y useState si no hay estado editable
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  FolderPlus, // Icono principal para crear carpeta
  Folder, // Para la carpeta padre
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
  Info, // Para detalles
  Link as LinkIcon, // Para el enlace de la carpeta
  XCircle, // Para botón de cerrar
} from 'lucide-react';
import styles from '@/styles/modals/GoogleDriveCreateFolderModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  folder_id: string;
  folder_name: string;
  parent_folder_id?: string;
  parent_folder_name?: string;
  status?: string;
  message?: string;
  web_view_link?: string; // Enlace para ver la carpeta en Drive
}

interface InitialArgs {
  folder_name: string;
  parent_folder_id?: string;
}

interface GoogleDriveCreateFolderModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function GoogleDriveCreateFolderModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: GoogleDriveCreateFolderModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // No necesitamos estados locales ni useEffect para `initialArgs` ya que no hay campos editables.
  // La información se muestra directamente desde `actionDetails` e `initialArgs`.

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
          <FolderPlus size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('googleDriveCreateFolderModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('googleDriveCreateFolderModal.description')}
        </p>

        {/* Sección de detalles de la acción (no editable) */}
        <div className={styles.detailsSection}>
          <p className={styles.detailItem}>
            <FolderPlus size={16} className={styles.detailIcon} />
            <strong>{t('googleDriveCreateFolderModal.folderNameLabel')}:</strong> {actionDetails.folder_name || t('common.notAvailable')}
          </p>
          <p className={styles.detailItem}>
            <Info size={16} className={styles.detailIcon} />
            <strong>{t('googleDriveCreateFolderModal.folderIdLabel')}:</strong> {actionDetails.folder_id || t('common.notAvailable')}
          </p>
          <p className={styles.detailItem}>
            <Folder size={16} className={styles.detailIcon} />
            <strong>{t('googleDriveCreateFolderModal.parentFolderLabel')}:</strong>{' '}
            {actionDetails.parent_folder_name || initialArgs?.parent_folder_id || t('common.rootFolder')}
          </p>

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
              <strong>{t('googleDriveCreateFolderModal.viewFolder')}:</strong>{' '}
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