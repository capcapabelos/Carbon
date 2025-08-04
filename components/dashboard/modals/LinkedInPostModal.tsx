import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Linkedin, // Icono principal de LinkedIn
  FileText, // Para el contenido del texto
  Eye, // Para visibilidad
  Users, // Para visibilidad "Connections"
  Globe, // Para visibilidad "Public"
  Link as LinkIcon, // Para share_url
  Image as ImageIcon, // Para image_url / image_base64
  Info, // Para detalles generales
  XCircle, // Para botón de cerrar
  ChevronDown, // Para detalles colapsables
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
} from 'lucide-react';
import styles from '@/styles/modals/LinkedInPostModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  post_id?: string;
  post_url?: string; // URL del post publicado
  status?: string;
  message?: string;
}

interface InitialArgs {
  text_content: string;
  visibility?: 'PUBLIC' | 'CONNECTIONS';
  target_urn?: string; // URN de la persona u organización si se comparte en su feed
  share_url?: string; // URL de un artículo a compartir
  image_url?: string; // URL de una imagen a adjuntar
  image_base64?: string; // Contenido Base64 de la imagen
}

interface LinkedInPostModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function LinkedInPostModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: LinkedInPostModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const [editedTextContent, setEditedTextContent] = useState(initialArgs?.text_content || '');
  const [editedVisibility, setEditedVisibility] = useState(initialArgs?.visibility || 'PUBLIC');

  useEffect(() => {
    if (initialArgs) {
      setEditedTextContent(initialArgs.text_content || '');
      setEditedVisibility(initialArgs.visibility || 'PUBLIC');
    }
  }, [initialArgs]);

  // Se omite la lógica de cerrar al hacer clic fuera si no se desea ese comportamiento.

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      ...initialArgs!, // Mantener target_urn, share_url, image_url, image_base64 originales
      text_content: editedTextContent, // Solo modificar el texto
      visibility: editedVisibility, // Y la visibilidad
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
          <Linkedin size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('linkedInPostModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('linkedInPostModal.description')}
        </p>

        <div className={styles.formSection}>
          {/* Sección de previsualización de medios/enlaces */}
          {(initialArgs?.image_base64 || initialArgs?.image_url || initialArgs?.share_url) && (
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
                  <strong>{t('linkedInPostModal.imageUrl')}:</strong> {initialArgs.image_url}
                </p>
              )}
              {initialArgs.share_url && (
                <p className={styles.detailItem}>
                  <LinkIcon size={16} className={styles.detailIcon} />
                  <strong>{t('linkedInPostModal.shareUrl')}:</strong> {initialArgs.share_url}
                </p>
              )}
            </div>
          )}

          {/* CAMPO EDITABLE: Contenido de texto */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <FileText size={16} /> {t('linkedInPostModal.contentLabel')}
            </span>
            <textarea
              value={editedTextContent}
              onChange={(e) => setEditedTextContent(e.target.value)}
              rows={6} /* Más filas para el contenido del post */
              className={styles.inputField}
            />
          </label>

          {/* CAMPO EDITABLE: Visibilidad - CORREGIDO AQUÍ */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Eye size={16} /> {t('linkedInPostModal.visibilityLabel')}
            </span>
            <select
              value={editedVisibility}
              onChange={(e) => setEditedVisibility(e.target.value as 'PUBLIC' | 'CONNECTIONS')}
              className={styles.selectField}
            >
              {/* Se eliminan los componentes <Globe> y <Users> directamente de los <option> */}
              <option value="PUBLIC">
                {t('linkedInPostModal.visibilityPublic')}
              </option>
              <option value="CONNECTIONS">
                {t('linkedInPostModal.visibilityConnections')}
              </option>
            </select>
          </label>

          {/* Detalles originales (colapsables) */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('linkedInPostModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}>
                <strong>{t('linkedInPostModal.originalContent')}:</strong>{' '}
                {initialArgs?.text_content || t('common.notAvailable')}
              </p>
              <p className={styles.detailItem}>
                <strong>{t('linkedInPostModal.originalVisibility')}:</strong>{' '}
                {initialArgs?.visibility ? (
                  <>
                    {/* Aquí los iconos SÍ son válidos porque no están dentro de un <option> */}
                    {initialArgs.visibility === 'PUBLIC' ? (
                      <Globe size={16} className={styles.detailIcon} />
                    ) : (
                      <Users size={16} className={styles.detailIcon} />
                    )}
                    {t(
                      initialArgs.visibility === 'PUBLIC'
                        ? 'linkedInPostModal.visibilityPublic'
                        : 'linkedInPostModal.visibilityConnections'
                    )}
                  </>
                ) : (
                  t('common.notAvailable')
                )}
              </p>
              {initialArgs?.target_urn && (
                <p className={styles.detailItem}>
                  <strong>{t('linkedInPostModal.targetUrn')}:</strong> {initialArgs.target_urn}
                </p>
              )}
              {actionDetails.post_id && (
                <p className={styles.detailItem}>
                  <strong>{t('linkedInPostModal.postIdLabel')}:</strong> {actionDetails.post_id}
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
                  <strong>{t('linkedInPostModal.viewPost')}:</strong>{' '}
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