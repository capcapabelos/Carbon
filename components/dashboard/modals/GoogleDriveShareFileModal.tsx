import React, { useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Share2, // Icono principal para compartir (más genérico que FolderShare)
  File, // Para el archivo compartido
  Users, // Para los destinatarios
  UserCheck, // Para rol de lector
  UserPen, // Para rol de escritor
  MessageCircleDot, // ⭐⭐⭐ CORRECCIÓN: Usamos MessageCircleDot en lugar de UserVoicemail ⭐⭐⭐
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
  Link as LinkIcon, // Para el enlace al archivo
  Info, // Para detalles generales
  XCircle, // Para botón de cerrar
} from 'lucide-react';
import styles from '@/styles/modals/GoogleDriveShareFileModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  file_id: string;
  file_name?: string;
  shared_to: string[]; // Emails a los que se ha compartido
  role: string; // 'reader', 'writer', 'commenter'
  status?: string;
  message?: string;
  web_view_link?: string; // Enlace para ver el archivo
}

interface InitialArgs {
  file_id: string;
  emails: string[];
  role: string;
}

interface GoogleDriveShareFileModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function GoogleDriveShareFileModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: GoogleDriveShareFileModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const fileName = actionDetails.file_name || (initialArgs ? t('googleDriveShareFileModal.fileId') + ': ' + initialArgs.file_id : t('googleDriveModals.unknownFile'));

  // Helper para traducir roles con iconos
  const getRoleTranslation = (role: string) => {
    let icon;
    let translationKey;
    switch (role) {
      case 'reader':
        icon = <UserCheck size={16} className={styles.detailIcon} />;
        translationKey = 'googleDriveShareFileModal.roleReader';
        break;
      case 'writer':
        icon = <UserPen size={16} className={styles.detailIcon} />;
        translationKey = 'googleDriveShareFileModal.roleWriter';
        break;
      case 'commenter':
        icon = <MessageCircleDot size={16} className={styles.detailIcon} />; // ⭐⭐⭐ CAMBIO AQUÍ ⭐⭐⭐
        translationKey = 'googleDriveShareFileModal.roleCommenter';
        break;
      default:
        icon = <Info size={16} className={styles.detailIcon} />;
        translationKey = role; // Fallback al rol original si no hay traducción
    }
    return (
      <span className={styles.detailItemContent}>
        {icon} {t(translationKey)}
      </span>
    );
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
          <Share2 size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('googleDriveShareFileModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('googleDriveShareFileModal.description')}
        </p>

        {/* Sección de detalles de la acción (no editable) */}
        <div className={styles.detailsSection}>
          <p className={styles.detailItem}>
            <File size={16} className={styles.detailIcon} />
            <strong>{t('googleDriveShareFileModal.fileNameLabel')}:</strong> {fileName}
          </p>
          <p className={styles.detailItem}>
            <Info size={16} className={styles.detailIcon} />
            <strong>{t('googleDriveShareFileModal.fileIdLabel')}:</strong> {actionDetails.file_id || t('common.notAvailable')}
          </p>
          <p className={styles.detailItem}>
            <Users size={16} className={styles.detailIcon} />
            <strong>{t('googleDriveShareFileModal.sharedToLabel')}:</strong>{' '}
            {(actionDetails.shared_to && actionDetails.shared_to.length > 0
              ? actionDetails.shared_to.join(', ')
              : initialArgs?.emails?.join(', ') || t('common.notAvailable'))}
          </p>
          <p className={styles.detailItem}>
            <strong>{t('googleDriveShareFileModal.roleLabel')}:</strong>{' '}
            {actionDetails.role
              ? getRoleTranslation(actionDetails.role)
              : initialArgs?.role
              ? getRoleTranslation(initialArgs.role)
              : t('common.notAvailable')}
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
              <strong>{t('googleDriveShareFileModal.viewFile')}:</strong>{' '}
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
          <button onClick={() => onConfirm(initialArgs!)} className={`${styles.button} ${styles.confirmButton}`}>
            {t('common.confirmButton')}
          </button>
        </div>
      </div>
    </div>
  );
}