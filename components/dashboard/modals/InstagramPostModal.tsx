import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Instagram, // Icono principal de Instagram
  Image as ImageIcon, // Para imagen
  Video as VideoIcon, // Para video
  FileText, // Para caption
  Link as LinkIcon, // Para URL de medios
  Info, // Para detalles generales
  XCircle, // Para botón de cerrar
  ChevronDown, // Para detalles colapsables
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
} from 'lucide-react';
import styles from '@/styles/modals/InstagramPostModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  media_id?: string;
  post_url?: string; // Enlace al post publicado en Instagram (si lo devuelve tu API)
  status?: string;
  message?: string;
}

interface InitialArgs {
  facebook_page_id: string; // ID de la página FB vinculada a IG
  media_url?: string; // URL pública de la imagen/video (si no es Base64)
  image_base64?: string; // Contenido Base64 de la imagen/video
  caption: string;
  is_video?: boolean; // Indica si el medio es un video
}

interface InstagramPostModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function InstagramPostModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: InstagramPostModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const [editedCaption, setEditedCaption] = useState(initialArgs?.caption || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedCaption(initialArgs.caption || '');
    }
  }, [initialArgs]);

  // Se omite la lógica de cerrar al hacer clic fuera si no se desea ese comportamiento.

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      ...initialArgs!, // Mantener facebook_page_id, media_url, image_base64, is_video originales
      caption: editedCaption, // Solo modificar el caption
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
          <Instagram size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('instagramPostModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('instagramPostModal.description')}
        </p>

        <div className={styles.formSection}>
          {/* Sección de previsualización de medios */}
          {(initialArgs?.image_base64 || initialArgs?.media_url) && (
            <div className={styles.mediaPreview}>
              {initialArgs.image_base64 && (
                <img
                  src={initialArgs.image_base64}
                  alt="Media Preview"
                  className={styles.previewImage}
                />
              )}
              {initialArgs.media_url && !initialArgs.image_base64 && (
                <p className={styles.detailItem}>
                  {initialArgs.is_video ? (
                    <VideoIcon size={16} className={styles.detailIcon} />
                  ) : (
                    <ImageIcon size={16} className={styles.detailIcon} />
                  )}
                  <strong>{t('instagramPostModal.mediaUrl')}:</strong> {initialArgs.media_url}
                </p>
              )}
            </div>
          )}

          {/* CAMPO EDITABLE: Caption del post */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <FileText size={16} /> {t('instagramPostModal.captionLabel')}
            </span>
            <textarea
              value={editedCaption}
              onChange={(e) => setEditedCaption(e.target.value)}
              rows={4} /* Ajustar filas para caption */
              className={styles.inputField}
            />
          </label>

          {/* Detalles originales (colapsables) */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('instagramPostModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}>
                <strong>{t('instagramPostModal.originalCaption')}:</strong>{' '}
                {initialArgs?.caption || t('common.notAvailable')}
              </p>
              <p className={styles.detailItem}>
                <strong>{t('instagramPostModal.facebookPageId')}:</strong>{' '}
                {initialArgs?.facebook_page_id || t('common.notAvailable')}
              </p>
              {initialArgs?.media_url && (
                <p className={styles.detailItem}>
                  {initialArgs.is_video ? (
                    <VideoIcon size={16} className={styles.detailIcon} />
                  ) : (
                    <ImageIcon size={16} className={styles.detailIcon} />
                  )}
                  <strong>{t('instagramPostModal.mediaUrl')}:</strong> {initialArgs.media_url}
                </p>
              )}
              {actionDetails.media_id && (
                <p className={styles.detailItem}>
                  <strong>{t('instagramPostModal.mediaIdLabel')}:</strong> {actionDetails.media_id}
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
              {actionDetails.post_url && (
                <p className={styles.detailItem}>
                  <LinkIcon size={16} className={styles.detailIcon} />
                  <strong>{t('instagramPostModal.viewPost')}:</strong>{' '}
                  <a
                    href={actionDetails.post_url}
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