// GmailDraftModal.tsx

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
  to: string[];
  subject: string;
}

// ✅ 1. CORRECCIÓN: La interfaz debe reflejar que recibe arrays del backend.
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
  onConfirm: (modifiedArgs: { 
      to: string[], 
      subject: string, 
      body: string, 
      cc?: string[], 
      bcc?: string[], 
      attachments?: Array<{ filename: string; content: string }> 
  }) => void;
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

  // ✅ 2. CORRECCIÓN PRINCIPAL: Usamos .join(', ') para convertir el array en un string para el input.
  const [editedTo, setEditedTo] = useState(initialArgs?.to?.join(', ') || '');
  const [editedSubject, setEditedSubject] = useState(initialArgs?.subject || '');
  const [editedBody, setEditedBody] = useState(initialArgs?.body || '');
  const [editedCc, setEditedCc] = useState(initialArgs?.cc?.join(', ') || '');
  const [editedBcc, setEditedBcc] = useState(initialArgs?.bcc?.join(', ') || '');

  // El useEffect ya no es necesario con la inicialización directa de useState, pero no hace daño dejarlo.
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
    // Esta parte ya era correcta: convierte el string del input de vuelta a un array.
    const modifiedArgs = {
      to: editedTo.split(',').map((s) => s.trim()).filter(Boolean),
      subject: editedSubject,
      body: editedBody,
      cc: editedCc.split(',').map((s) => s.trim()).filter(Boolean),
      bcc: editedBcc.split(',').map((s) => s.trim()).filter(Boolean),
      attachments: initialArgs?.attachments,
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

          {/* ... El resto de tu JSX para subject, body, cc, bcc, etc. no necesita cambios ... */}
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