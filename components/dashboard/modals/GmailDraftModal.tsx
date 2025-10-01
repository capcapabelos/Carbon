import React, { useState, useEffect, useRef } from 'react';
import Image from 'next/image'; // 👈 Se mantiene la importación de Image
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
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
import styles from '@/styles/modals/CalendarEventModal.module.css';

interface ActionDetails {
  draft_id?: string;
  draft_url?: string;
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

// 📌 Ruta estática de la imagen
const GMAIL_ICON_PATH = '/logos/gmail.png'; 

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

  // === REPLICACIÓN DE VARIABLES DE ESTILO ===
  const textColor = darkMode ? '#ffffff' : '#222222';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5'; 
  // ==========================================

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
    const modifiedArgs = {
      to: editedTo.split(',').map((s) => s.trim()).filter(Boolean),
      subject: editedSubject,
      body: editedBody,
      cc: initialArgs?.cc || [], 
      bcc: initialArgs?.bcc || [], 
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

        {/* MODIFICACIÓN: Contenedor y componente Image ajustados para mantener proporciones */}
        <div className={styles.modalHeader} style={{ justifyContent: 'center', textAlign: 'center' }}>
          {/* En el contexto de Next.js, usar 'fill' dentro de un contenedor padre 
            con dimensiones explícitas es la mejor práctica para evitar el 'layout shift' 
            y permitir el control de object-fit/object-position a través de CSS.
          */}
          <div style={{ position: 'relative', width: '32px', height: '32px', marginRight: '0.5rem' }}>
             <Image 
                src={GMAIL_ICON_PATH} 
                alt="Gmail Icon" 
                fill // Esto hace que la imagen se llene el contenedor padre
                style={{ objectFit: 'contain' }} // 👈 ¡CLAVE! Mantiene las proporciones sin estirar
                className={styles.headerIcon} 
                sizes="32px"
            />
          </div>
          <h2 className={styles.modalTitle}>{t('Borrador de correo')}</h2>
        </div>

        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <AtSign size={16} /> {t('Destinatario')}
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
              <Send size={16} /> {t('Asunto')}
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
              <Edit3 size={16} /> {t('Contenido')}
            </span>
            <textarea
              value={editedBody}
              onChange={(e) => setEditedBody(e.target.value)}
              rows={8}
              className={styles.inputField}
            />
          </label>

            {/* Adjuntos (solo vista de los que vienen del initialArgs) */}
            {initialArgs?.attachments && initialArgs.attachments.length > 0 && (
                <div style={{ marginTop: '0.5rem' }}>
                    <span className={styles.labelTitle}>
                        <Paperclip size={16} /> {t('gmailDraftModal.attachmentsLabel') || 'Archivos Adjuntos'}
                    </span>
                    <ul style={{ listStyleType: 'disc', paddingLeft: '1.5rem', fontSize: '0.9rem', color: textColor, opacity: 0.8 }}>
                        {initialArgs.attachments.map((att, index) => (
                            <li key={index}>{att.filename}</li>
                        ))}
                    </ul>
                </div>
            )}
        </div>

        {/* Sección de acciones del modal (botones) MODIFICADA con estilos inline */}
        <div 
            style={{ 
                display: 'flex', 
                flexDirection: 'column', 
                justifyContent: 'center', 
                gap: '1rem', 
                marginTop: '1.5rem', 
                minHeight: '46px' 
            }}
        >
            {/* BOTÓN PRIMARIO: CONFIRMAR (Como SAVE) */}
            <button
                onClick={handleConfirm}
                style={{
                    padding: '0.75rem 1.5rem', 
                    background: saveButtonColor, 
                    color: '#ffffff', 
                    border: 'none',
                    borderRadius: '0.5rem', 
                    cursor: 'pointer',
                    transition: 'background 0.2s',
                    minWidth: '120px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: '600',
                    fontSize: '1rem',
                }}
            >
                {t('Confirmar')}
            </button>

            {/* BOTÓN SECUNDARIO: CANCELAR (Como SKIP) */}
            <button
                onClick={onCancel}
                style={{
                    padding: '0.75rem 1.5rem',
                    background: 'transparent', 
                    color: textColor, 
                    border: 'none',
                    borderRadius: '0.5rem',
                    cursor: 'pointer',
                    transition: 'background 0.2s',
                    fontWeight: '600',
                    fontSize: '1rem',
                }}
            >
                {t('Cancelar')}
            </button>
        </div>
      </div>
    </div>
  );
}