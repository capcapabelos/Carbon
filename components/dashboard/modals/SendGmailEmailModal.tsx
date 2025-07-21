// components/dashboard/modals/SendGmailEmailModal.tsx
import React, { useState, useEffect } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

interface ActionDetails {
  message_id?: string; // ID del mensaje enviado
  to: string[];
  subject: string;
  body?: string; // El cuerpo completo o un fragmento si tu API lo devuelve
  // Puedes añadir más campos aquí si tu API los devuelve (ej: cc, bcc, attachments)
}

interface InitialArgs {
  to: string[];
  subject: string;
  body: string;
  cc?: string[];
  bcc?: string[];
  attachments?: Array<{ filename: string; content: string }>;
}

// ⭐ MODIFICADO: Nuevas props para onConfirm y onCancel ⭐
interface SendGmailEmailModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void; // Para confirmar con datos modificados
  onCancel: () => void; // Para cancelar la acción
  actionDetails: ActionDetails; // Detalles del email ya enviado
  initialArgs?: InitialArgs; // Argumentos que el LLM usó
}

export default function SendGmailEmailModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: SendGmailEmailModalProps) {
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // ⭐ NUEVO ESTADO: Para los campos editables del modal ⭐
  const [editedTo, setEditedTo] = useState(initialArgs?.to?.join(', ') || '');
  const [editedSubject, setEditedSubject] = useState(initialArgs?.subject || '');
  const [editedBody, setEditedBody] = useState(initialArgs?.body || '');
  const [editedCc, setEditedCc] = useState(initialArgs?.cc?.join(', ') || '');
  const [editedBcc, setEditedBcc] = useState(initialArgs?.bcc?.join(', ') || '');

  // ⭐ NUEVO: Sincronizar estado local con initialArgs cuando cambian ⭐
  useEffect(() => {
    if (initialArgs) {
      setEditedTo(initialArgs.to?.join(', ') || '');
      setEditedSubject(initialArgs.subject || '');
      setEditedBody(initialArgs.body || '');
      setEditedCc(initialArgs.cc?.join(', ') || '');
      setEditedBcc(initialArgs.bcc?.join(', ') || '');
    }
  }, [initialArgs]);

  // ⭐ NUEVO: Función para manejar la confirmación con datos modificados ⭐
  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      to: editedTo.split(',').map(s => s.trim()).filter(s => s.length > 0),
      subject: editedSubject,
      body: editedBody,
      cc: editedCc.split(',').map(s => s.trim()).filter(s => s.length > 0),
      bcc: editedBcc.split(',').map(s => s.trim()).filter(s => s.length > 0),
      attachments: initialArgs?.attachments, // Mantener adjuntos originales
    };
    onConfirm(modifiedArgs);
  };

  const modalBg = darkMode ? '#2d3748' : '#fff';
  const textColor = darkMode ? '#e2e8f0' : '#2d3748';
  const lightTextColor = darkMode ? '#a0aec0' : '#555';
  const sectionBg = darkMode ? '#1a202c' : '#f8f8f8';
  const sectionBorder = darkMode ? '#4a5568' : '#eee';
  const primaryButtonBg = 'linear-gradient(135deg, #DB4437, #E85B4D)'; // Color para Gmail/Google
  const primaryButtonHoverBg = 'linear-gradient(135deg, #C2382C, #D14539)';
  const inputBg = darkMode ? '#3a475a' : '#f0f0f0';
  const inputBorder = darkMode ? '#4a5568' : '#ccc';

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000, padding: '1rem',
    }}>
      <div style={{
        backgroundColor: modalBg, padding: '2rem', borderRadius: '1rem', boxShadow: '0 8px 30px rgba(0,0,0,0.3)',
        maxWidth: '550px', width: '100%', display: 'flex', flexDirection: 'column', gap: '1.25rem',
        color: textColor, fontFamily: `'Inter', 'Segoe UI', sans-serif`, animation: 'scaleIn 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards',
      }}>
        <style>{`@keyframes scaleIn { from { transform: scale(0.9); opacity: 0; } to { transform: scale(1); opacity: 1; } }`}</style>

        <h2 style={{ fontSize: '1.8rem', fontWeight: '800', marginBottom: '0.5rem', color: textColor }}>
          📧 {t('sendGmailEmailModal.title')}
        </h2>

        <p style={{ fontSize: '1rem', lineHeight: '1.5', color: lightTextColor }}>
          {t('sendGmailEmailModal.description')}
        </p>

        <div style={{
          backgroundColor: sectionBg, padding: '1.2rem', borderRadius: '0.75rem', border: `1px solid ${sectionBorder}`,
          fontSize: '0.95rem', display: 'flex', flexDirection: 'column', gap: '0.7rem',
        }}>
          {/* ⭐ CAMPOS EDITABLES ⭐ */}
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <strong style={{ color: textColor }}>{t('sendGmailEmailModal.toLabel')}:</strong>
            <input type="text" value={editedTo} onChange={(e) => setEditedTo(e.target.value)}
              style={{ padding: '0.5rem', borderRadius: '0.3rem', border: `1px solid ${inputBorder}`, backgroundColor: inputBg, color: textColor }} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <strong style={{ color: textColor }}>{t('sendGmailEmailModal.subjectLabel')}:</strong>
            <input type="text" value={editedSubject} onChange={(e) => setEditedSubject(e.target.value)}
              style={{ padding: '0.5rem', borderRadius: '0.3rem', border: `1px solid ${inputBorder}`, backgroundColor: inputBg, color: textColor }} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <strong style={{ color: textColor }}>{t('sendGmailEmailModal.bodyLabel')}:</strong>
            <textarea value={editedBody} onChange={(e) => setEditedBody(e.target.value)} rows={5}
              style={{ padding: '0.5rem', borderRadius: '0.3rem', border: `1px solid ${inputBorder}`, backgroundColor: inputBg, color: textColor, resize: 'vertical' }} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <strong style={{ color: textColor }}>{t('sendGmailEmailModal.ccLabel')}:</strong>
            <input type="text" value={editedCc} onChange={(e) => setEditedCc(e.target.value)}
              placeholder="opcional@ejemplo.com"
              style={{ padding: '0.5rem', borderRadius: '0.3rem', border: `1px solid ${inputBorder}`, backgroundColor: inputBg, color: textColor }} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <strong style={{ color: textColor }}>{t('sendGmailEmailModal.bccLabel')}:</strong>
            <input type="text" value={editedBcc} onChange={(e) => setEditedBcc(e.target.value)}
              placeholder="opcional@ejemplo.com"
              style={{ padding: '0.5rem', borderRadius: '0.3rem', border: `1px solid ${inputBorder}`, backgroundColor: inputBg, color: textColor }} />
          </label>
          
          <p style={{ marginTop: '1rem', borderTop: `1px dashed ${sectionBorder}`, paddingTop: '0.7rem' }}>
            <strong>{t('sendGmailEmailModal.originalDetails')}:</strong>
          </p>
          <p><strong>{t('sendGmailEmailModal.originalTo')}:</strong> {(actionDetails.to && actionDetails.to.length > 0 ? actionDetails.to.join(', ') : t('common.notAvailable'))}</p>
          <p><strong>{t('sendGmailEmailModal.originalSubject')}:</strong> {actionDetails.subject || t('common.notAvailable')}</p>
          {actionDetails.message_id && <p><strong>{t('sendGmailEmailModal.messageIdLabel')}:</strong> {actionDetails.message_id}</p>}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '1.5rem' }}>
          <button onClick={onCancel}
            style={{
              padding: '0.75rem 1.5rem', borderRadius: '0.5rem', border: `1px solid ${inputBorder}`,
              background: 'none', color: textColor, fontWeight: 'bold', cursor: 'pointer',
              boxShadow: 'none', transition: 'all 0.2s ease',
            }}
            onMouseEnter={e => { (e.target as HTMLButtonElement).style.backgroundColor = (darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)'); (e.target as HTMLButtonElement).style.transform = 'translateY(-1px)'; }}
            onMouseLeave={e => { (e.target as HTMLButtonElement).style.backgroundColor = 'transparent'; (e.target as HTMLButtonElement).style.transform = 'translateY(0)'; }}
          >
            {t('common.cancelButton')}
          </button>
          <button onClick={handleConfirm}
            style={{
              padding: '0.75rem 1.5rem', borderRadius: '0.5rem', border: 'none',
              background: primaryButtonBg, color: '#fff', fontWeight: 'bold', cursor: 'pointer',
              boxShadow: '0 4px 10px rgba(0,0,0,0.15)', transition: 'all 0.2s ease',
            }}
            onMouseEnter={e => { (e.target as HTMLButtonElement).style.background = primaryButtonHoverBg; (e.target as HTMLButtonElement).style.transform = 'translateY(-1px)'; }}
            onMouseLeave={e => { (e.target as HTMLButtonElement).style.background = primaryButtonBg; (e.target as HTMLButtonElement).style.transform = 'translateY(0)'; }}
          >
            {t('common.confirmButton')}
          </button>
        </div>
      </div>
    </div>
  );
}