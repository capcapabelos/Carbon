// components/dashboard/modals/LinkedInSenderModal.tsx
import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Send,
  User,
  MessageCircle,
  XCircle,
  Info,
  ChevronDown,
  CheckCircle,
  XCircle as ErrorCircle,
} from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

interface InitialArgs {
  connection_name: string;
  message_body: string;
}

interface ActionDetails {
  recipient?: string;
  message_sent?: string;
  status?: string;
}

interface LinkedInSenderModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails?: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function LinkedInSenderModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: LinkedInSenderModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const [editedConnectionName, setEditedConnectionName] = useState(initialArgs?.connection_name || '');
  const [editedMessageBody, setEditedMessageBody] = useState(initialArgs?.message_body || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedConnectionName(initialArgs.connection_name || '');
      setEditedMessageBody(initialArgs.message_body || '');
    }
  }, [initialArgs]);

  if (!isOpen) return null;

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      connection_name: editedConnectionName,
      message_body: editedMessageBody,
    };
    onConfirm(modifiedArgs);
  };

  const statusIcon = actionDetails?.status === 'sent' ? (
    <CheckCircle size={18} className={styles.successIcon} />
  ) : (
    <Info size={18} className={styles.detailIcon} />
  );

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>

        <div className={styles.modalHeader}>
          <Send size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('linkedInSenderModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('linkedInSenderModal.description')}
        </p>

        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <User size={16} /> {t('linkedInSenderModal.toLabel')}
            </span>
            <input
              type="text"
              value={editedConnectionName}
              onChange={(e) => setEditedConnectionName(e.target.value)}
              className={styles.inputField}
              placeholder="Ej: Alcina"
            />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <MessageCircle size={16} /> {t('linkedInSenderModal.bodyLabel')}
            </span>
            <textarea
              value={editedMessageBody}
              onChange={(e) => setEditedMessageBody(e.target.value)}
              rows={8}
              className={styles.inputField}
              placeholder="Escribe tu mensaje aquí..."
            />
          </label>
        </div>

        <details className={styles.originalDetails}>
          <summary className={styles.originalDetailsSummary}>
            <Info size={18} /> {t('linkedInSenderModal.originalDetails')}
            <ChevronDown size={18} className={styles.summaryChevron} />
          </summary>
          <div className={styles.originalDetailsContent}>
            <p className={styles.detailItem}>
              <strong>{t('linkedInSenderModal.originalTo')}:</strong>{' '}
              {actionDetails?.recipient || t('common.notAvailable')}
            </p>
            <p className={styles.detailItem}>
              <strong>{t('linkedInSenderModal.originalBodySnippet')}:</strong>{' '}
              {actionDetails?.message_sent ? (
                <>
                  {actionDetails.message_sent.substring(0, 150)}
                  {actionDetails.message_sent.length > 150 ? '...' : ''}
                </>
              ) : (
                t('common.notAvailable')
              )}
            </p>
            {actionDetails?.status === 'sent' && (
              <p className={styles.detailItem}>
                {statusIcon}
                <strong>Estado:</strong> Mensaje enviado con éxito.
              </p>
            )}
            {actionDetails?.status === 'error' && (
              <p className={styles.detailItem}>
                <ErrorCircle size={18} className={styles.errorIcon} />
                <strong>Estado:</strong> Error al enviar.
              </p>
            )}
          </div>
        </details>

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