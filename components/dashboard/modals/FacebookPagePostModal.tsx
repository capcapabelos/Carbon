import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Facebook as FacebookIcon, // Icono principal del modal
  MessageSquare, // Para el mensaje
  Link as LinkIcon, // Para el enlace
  Image as ImageIcon, // Para la URL de la imagen
  Video as VideoIcon, // Para la URL del video
  FileText, // Para la base64 (contenido del archivo)
  Info, // Para detalles originales
  XCircle, // Para botón de cerrar
  ChevronDown, // Para detalles colapsables
} from 'lucide-react';
import styles from '@/styles/modals/FacebookPagePostModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  post_id?: string;
  post_url?: string; // URL del post publicado
  page_name?: string; // Nombre de la página donde se publicó
  status?: string;
  message?: string;
}

interface InitialArgs {
  page_id: string; // ID de la página de Facebook
  message: string;
  link_url?: string;
  image_url?: string;
  video_url?: string;
  image_base64?: string; // Contenido Base64
}

interface FacebookPagePostModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function FacebookPagePostModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: FacebookPagePostModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const [editedMessage, setEditedMessage] = useState(initialArgs?.message || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedMessage(initialArgs.message || '');
    }
  }, [initialArgs]);

  // Lógica para cerrar el modal al hacer clic fuera (si se desea mantener, si no, se elimina)
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (modalRef.current && !modalRef.current.contains(event.target as Node)) {
        // onCancel(); // <--- Comenta o elimina esta línea si NO quieres que se cierre al clickar fuera
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen, onCancel]);

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      ...initialArgs!,
      message: editedMessage,
    };
    onConfirm(modifiedArgs);
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalContent} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>

        <div className={styles.modalHeader}>
          <FacebookIcon size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('facebookPagePostModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('facebookPagePostModal.description')}
        </p>

        <div className={styles.formSection}>
          {/* Vista previa de la imagen/video/enlace si existe */}
          {(initialArgs?.image_base64 || initialArgs?.image_url || initialArgs?.video_url || initialArgs?.link_url) && (
            <div className={styles.mediaPreview}>
              {initialArgs.image_base64 && (
                <img
                  src={initialArgs.image_base64}
                  alt="Media Preview"
                  className={styles.previewImage}
                />
              )}
              {initialArgs.image_url && !initialArgs.image_base64 && (
                <p className={styles.detailItem}>
                  <ImageIcon size={16} className={styles.detailIcon} />
                  <strong>{t('facebookPagePostModal.imageUrl')}:</strong> {initialArgs.image_url}
                </p>
              )}
              {initialArgs.video_url && (
                <p className={styles.detailItem}>
                  <VideoIcon size={16} className={styles.detailIcon} />
                  <strong>{t('facebookPagePostModal.videoUrl')}:</strong> {initialArgs.video_url}
                </p>
              )}
              {initialArgs.link_url && (
                <p className={styles.detailItem}>
                  <LinkIcon size={16} className={styles.detailIcon} />
                  <strong>{t('facebookPagePostModal.linkUrl')}:</strong> {initialArgs.link_url}
                </p>
              )}
            </div>
          )}

          {/* CAMPO EDITABLE: Mensaje del post */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <MessageSquare size={16} /> {t('facebookPagePostModal.messageLabel')}
            </span>
            <textarea
              value={editedMessage}
              onChange={(e) => setEditedMessage(e.target.value)}
              rows={5}
              className={styles.inputField}
            />
          </label>

          {/* Detalles originales (colapsables) */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('facebookPagePostModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}>
                <strong>{t('facebookPagePostModal.originalMessage')}:</strong> {initialArgs?.message || t('common.notAvailable')}
              </p>
              <p className={styles.detailItem}>
                <strong>{t('facebookPagePostModal.pageIdLabel')}:</strong> {initialArgs?.page_id || t('common.notAvailable')}
              </p>
              {actionDetails.post_id && (
                <p className={styles.detailItem}>
                  <strong>{t('facebookPagePostModal.postIdLabel')}:</strong> {actionDetails.post_id}
                </p>
              )}
              {actionDetails.page_name && (
                <p className={styles.detailItem}>
                  <strong>{t('facebookPagePostModal.pageNameLabel')}:</strong> {actionDetails.page_name}
                </p>
              )}
              {actionDetails.post_url && (
                <p className={styles.detailItem}>
                  <strong>{t('facebookPagePostModal.viewPost')}:</strong>{' '}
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