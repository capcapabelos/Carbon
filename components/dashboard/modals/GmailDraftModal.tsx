import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Mail as MailIcon, // Icono principal para Gmail
  AtSign, // Para 'To' (para)
  Send, // Para 'Subject' (asunto), o 'Paperclip' para adjuntos si se muestran
  Edit3, // Para 'Body' (cuerpo)
  Copy, // Para 'CC'
  EyeOff, // Para 'BCC'
  Info, // Para detalles originales
  XCircle, // Para botón de cerrar
  ChevronDown, // Para detalles colapsables
  Paperclip, // Si queremos mostrar adjuntos
} from 'lucide-react';
import styles from '@/styles/modals/GmailDraftModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  draft_id?: string;
  draft_url?: string; // URL para ver el borrador en Gmail
  to: string[];
  subject: string;
}

interface InitialArgs {
  to: string[];
  subject: string;
  body: string;
  cc?: string[];
  bcc?: string[];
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

  const [editedTo, setEditedTo] = useState(initialArgs?.to?.join(', ') || '');
  const [editedSubject, setEditedSubject] = useState(initialArgs?.subject || '');
  const [editedBody, setEditedBody] = useState(initialArgs?.body || '');
  const [editedCc, setEditedCc] = useState(initialArgs?.cc?.join(', ') || '');
  const [editedBcc, setEditedBcc] = useState(initialArgs?.bcc?.join(', ') || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedTo(initialArgs.to?.join(', ') || '');
      setEditedSubject(initialArgs.subject || '');
      setEditedBody(initialArgs.body || '');
      setEditedCc(initialArgs.cc?.join(', ') || '');
      setEditedBcc(initialArgs.bcc?.join(', ') || '');
    }
  }, [initialArgs]);

  // Se omite la lógica de cerrar al hacer clic fuera si no se desea ese comportamiento.
  // Si deseas agregarla de nuevo, sería similar al CalendarEventModal previo,
  // pero sin el estado del picker.

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      to: editedTo.split(',').map((s) => s.trim()).filter((s) => s.length > 0),
      subject: editedSubject,
      body: editedBody,
      cc: editedCc.split(',').map((s) => s.trim()).filter((s) => s.length > 0),
      bcc: editedBcc.split(',').map((s) => s.trim()).filter((s) => s.length > 0),
      attachments: initialArgs?.attachments, // Mantener adjuntos originales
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
          <MailIcon size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('gmailDraftModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('gmailDraftModal.description')}
        </p>

        <div className={styles.formSection}>
          {/* CAMPO EDITABLE: Para (To) */}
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

          {/* CAMPO EDITABLE: Asunto (Subject) */}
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

          {/* CAMPO EDITABLE: Cuerpo (Body) */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Edit3 size={16} /> {t('gmailDraftModal.bodyLabel')}
            </span>
            <textarea
              value={editedBody}
              onChange={(e) => setEditedBody(e.target.value)}
              rows={8} /* Más alto por defecto para el cuerpo del email */
              className={styles.inputField}
            />
          </label>

          {/* CAMPO EDITABLE: CC */}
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

          {/* CAMPO EDITABLE: BCC */}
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

          {/* Mostrar adjuntos si los hay */}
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

          {/* Detalles originales (colapsables) */}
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