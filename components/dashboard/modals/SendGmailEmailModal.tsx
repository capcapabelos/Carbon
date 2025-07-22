import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Send, // Icono principal para enviar email
  AtSign, // Para 'To'
  Mail, // Para 'Subject'
  Edit3, // Para 'Body'
  Copy, // Para 'CC'
  EyeOff, // Para 'BCC'
  Paperclip, // Para adjuntos
  Info, // Para detalles originales
  XCircle, // Para botón de cerrar
  ChevronDown, // Para detalles colapsables
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
  FileText, // ⭐⭐⭐ CORRECCIÓN: Añadimos FileText aquí ⭐⭐⭐
} from 'lucide-react';
import styles from '@/styles/modals/SendGmailEmailModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  message_id?: string; // ID del mensaje enviado
  to: string[];
  subject: string;
  body?: string; // El cuerpo completo o un fragmento si tu API lo devuelve
}

interface InitialArgs {
  to: string[];
  subject: string;
  body: string;
  cc?: string[];
  bcc?: string[];
  attachments?: Array<{ filename: string; content: string }>;
}

interface SendGmailEmailModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function SendGmailEmailModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: SendGmailEmailModalProps) {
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

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      to: editedTo.split(',').map((s) => s.trim()).filter((s) => s.length > 0),
      subject: editedSubject,
      body: editedBody,
      cc: editedCc.split(',').map((s) => s.trim()).filter((s) => s.length > 0),
      bcc: editedBcc.split(',').map((s) => s.trim()).filter((s) => s.length > 0),
      attachments: initialArgs?.attachments,
    };
    onConfirm(modifiedArgs);
  };

  const statusIcon = actionDetails.message_id ? (
    <CheckCircle size={18} className={styles.successIcon} />
  ) : (
    <Info size={18} className={styles.detailIcon} />
  );

  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalContent} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>

        <div className={styles.modalHeader}>
          <Send size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('sendGmailEmailModal.title')}</h2>
        </div>

        <p className={styles.modalDescription}>
          {t('sendGmailEmailModal.description')}
        </p>

        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <AtSign size={16} /> {t('sendGmailEmailModal.toLabel')}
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
              <Mail size={16} /> {t('sendGmailEmailModal.subjectLabel')}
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
              <Edit3 size={16} /> {t('sendGmailEmailModal.bodyLabel')}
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
              <Copy size={16} /> {t('sendGmailEmailModal.ccLabel')}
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
              <EyeOff size={16} /> {t('sendGmailEmailModal.bccLabel')}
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
                <strong>{t('sendGmailEmailModal.attachmentsLabel')}:</strong>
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
              <Info size={18} /> {t('sendGmailEmailModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}>
                <strong>{t('sendGmailEmailModal.originalTo')}:</strong>{' '}
                {actionDetails.to && actionDetails.to.length > 0 ? actionDetails.to.join(', ') : t('common.notAvailable')}
              </p>
              <p className={styles.detailItem}>
                <strong>{t('sendGmailEmailModal.originalSubject')}:</strong>{' '}
                {actionDetails.subject || t('common.notAvailable')}
              </p>
              {actionDetails.body && (
                <p className={styles.detailItem}>
                  <FileText size={16} className={styles.detailIcon} />
                  <strong>{t('sendGmailEmailModal.originalBodySnippet')}:</strong>{' '}
                  {actionDetails.body.substring(0, 150)}
                  {actionDetails.body.length > 150 ? '...' : ''}
                </p>
              )}
              {actionDetails.message_id && (
                <p className={styles.detailItem}>
                  {statusIcon}
                  <strong>{t('sendGmailEmailModal.messageIdLabel')}:</strong> {actionDetails.message_id}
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