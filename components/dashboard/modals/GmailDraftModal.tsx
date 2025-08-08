import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Mail as MailIcon,
  AtSign,
  Send,
  Edit3,
  Copy,
  EyeOff,
  Info,
  XCircle,
  ChevronDown,
  Paperclip,
} from 'lucide-react';
import styles from '@/styles/modals/GmailDraftModal.module.css';

interface ActionDetails {
  draft_id?: string;
  draft_url?: string;
  to: string[]; // Esto puede seguir siendo un array en la definición de la interfaz
  subject: string;
}

interface InitialArgs {
  to: string; // Pero aquí ya lo tratamos como string
  subject: string;
  body: string;
  cc?: string;
  bcc?: string;
  attachments?: Array<{ filename: string; content: string }>;
}

interface GmailDraftModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function GmailDraftModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: GmailDraftModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // ✅ CORRECCIÓN: Eliminamos .join() porque initialArgs.to ahora es un string
  const [editedTo, setEditedTo] = useState(initialArgs?.to || '');
  const [editedSubject, setEditedSubject] = useState(initialArgs?.subject || '');
  const [editedBody, setEditedBody] = useState(initialArgs?.body || '');
  // ✅ CORRECCIÓN: Eliminamos .join() para cc
  const [editedCc, setEditedCc] = useState(initialArgs?.cc || '');
  // ✅ CORRECCIÓN: Eliminamos .join() para bcc
  const [editedBcc, setEditedBcc] = useState(initialArgs?.bcc || '');

  useEffect(() => {
    if (initialArgs) {
      // ✅ CORRECCIÓN: Usamos el valor directamente, ya es un string
      setEditedTo(initialArgs.to || '');
      setEditedSubject(initialArgs.subject || '');
      setEditedBody(initialArgs.body || '');
      setEditedCc(initialArgs.cc || '');
      setEditedBcc(initialArgs.bcc || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    // La lógica aquí para splitear la string en un array es correcta
    // si el backend espera un array finalmente. Si no, se puede ajustar.
    // Asumiremos que al confirmar, sí queremos un array.
    const modifiedArgs = {
      to: editedTo.split(',').map((s) => s.trim()).filter(Boolean),
      subject: editedSubject,
      body: editedBody,
      cc: editedCc.split(',').map((s) => s.trim()).filter(Boolean),
      bcc: editedBcc.split(',').map((s) => s.trim()).filter(Boolean),
      attachments: initialArgs?.attachments,
    };
    onConfirm(modifiedArgs as any); // Usamos 'as any' para evitar conflictos de tipo si la interfaz espera arrays
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalContent} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>

        <div className={styles.modalHeader}>
          <MailIcon size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('gmailDraftModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('gmailDraftModal.description')}
        </p>

        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <AtSign size={16} /> {t('gmailDraftModal.toLabel')}
            </span>
            <input
              type="text"
              value={editedTo}
              onChange={(e) => setEditedTo(e.target.value)}
              className={styles.inputField}
              placeholder="recipient@example.com"
            />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Send size={16} /> {t('gmailDraftModal.subjectLabel')}
            </span>
            <input
              type="text"
              value={editedSubject}
              onChange={(e) => setEditedSubject(e.target.value)}
              className={styles.inputField}
            />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Edit3 size={16} /> {t('gmailDraftModal.bodyLabel')}
            </span>
            <textarea
              value={editedBody}
              onChange={(e) => setEditedBody(e.target.value)}
              rows={8}
              className={styles.inputField}
            />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Copy size={16} /> {t('gmailDraftModal.ccLabel')}
            </span>
            <input
              type="text"
              value={editedCc}
              onChange={(e) => setEditedCc(e.target.value)}
              placeholder="opcional@ejemplo.com"
              className={styles.inputField}
            />
          </label>

          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <EyeOff size={16} /> {t('gmailDraftModal.bccLabel')}
            </span>
            <input
              type="text"
              value={editedBcc}
              onChange={(e) => setEditedBcc(e.target.value)}
              placeholder="opcional@ejemplo.com"
              className={styles.inputField}
            />
          </label>

          {initialArgs?.attachments && initialArgs.attachments.length > 0 && (
            <div className={styles.attachmentsSection}>
              <p className={styles.detailItem}>
                <Paperclip size={16} className={styles.detailIcon} />
                <strong>{t('gmailDraftModal.attachmentsLabel')}:</strong>
              </p>
              <ul className={styles.attachmentsList}>
                {initialArgs.attachments.map((att, index) => (
                  <li key={index} className={styles.attachmentItem}>
                    {att.filename}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('gmailDraftModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}>
                <strong>{t('gmailDraftModal.originalTo')}:</strong>{' '}
                {actionDetails.to && actionDetails.to.length > 0 ? actionDetails.to.join(', ') : t('common.notAvailable')}
              </p>
              <p className={styles.detailItem}>
                <strong>{t('gmailDraftModal.originalSubject')}:</strong>{' '}
                {actionDetails.subject || t('common.notAvailable')}
              </p>
              {actionDetails.draft_id && (
                <p className={styles.detailItem}>
                  <strong>{t('gmailDraftModal.draftIdLabel')}:</strong> {actionDetails.draft_id}
                </p>
              )}
              {actionDetails.draft_url && (
                <p className={styles.detailItem}>
                  <strong>{t('gmailDraftModal.viewDraft')}:</strong>{' '}
                  <a
                    href={actionDetails.draft_url}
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