// components/dashboard/modals/GmailDraftModal.tsx
import React from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

// Interfaz para los detalles del borrador tal como los devuelve tu API interna
interface ActionDetails {
  draft_id: string;
  to: string[];
  subject: string;
  body: string;
  draft_url?: string; // URL para ver el borrador en Gmail
  // Puedes añadir más campos aquí si tu API los devuelve (ej: cc, bcc, attachments)
}

// Interfaz para los argumentos iniciales que el LLM usó para la herramienta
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
  onClose: () => void; // Función para cerrar el modal
  actionDetails: ActionDetails; // Detalles del borrador ya creado
  initialArgs?: InitialArgs; // Argumentos que el LLM usó para crear el borrador (opcional, para contexto)
}

export default function GmailDraftModal({
  isOpen,
  onClose,
  actionDetails,
  initialArgs,
}: GmailDraftModalProps) {
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const modalBg = darkMode ? '#2d3748' : '#fff';
  const textColor = darkMode ? '#e2e8f0' : '#2d3748';
  const lightTextColor = darkMode ? '#a0aec0' : '#555';
  const borderColor = darkMode ? '#4a5568' : '#eee';
  const primaryButtonBg = 'linear-gradient(135deg, #00BFFF, #00CED1)'; // Mara gradient
  const primaryButtonHoverBg = 'linear-gradient(135deg, #00A3D9, #00AFB2)';
  const sectionBg = darkMode ? '#1a202c' : '#f8f8f8';
  const sectionBorder = darkMode ? '#4a5568' : '#eee';

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.7)',
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      zIndex: 1000,
      padding: '1rem',
    }}>
      <div style={{
        backgroundColor: modalBg,
        padding: '2rem',
        borderRadius: '1rem',
        boxShadow: '0 8px 30px rgba(0,0,0,0.3)',
        maxWidth: '550px',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: '1.25rem',
        color: textColor,
        fontFamily: `'Inter', 'Segoe UI', sans-serif`,
        animation: 'scaleIn 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards',
      }}>
        <style>{`
          @keyframes scaleIn {
            from { transform: scale(0.9); opacity: 0; }
            to { transform: scale(1); opacity: 1; }
          }
        `}</style>

        <h2 style={{ fontSize: '1.8rem', fontWeight: '800', marginBottom: '0.5rem', color: textColor }}>
          ✉️ {t('gmailDraftModal.title')}
        </h2>
        
        <p style={{ fontSize: '1rem', lineHeight: '1.5', color: lightTextColor }}>
          {t('gmailDraftModal.description')}
        </p>
        
        <div style={{
          backgroundColor: sectionBg,
          padding: '1.2rem',
          borderRadius: '0.75rem',
          border: `1px solid ${sectionBorder}`,
          fontSize: '0.95rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.7rem',
        }}>
          <p><strong>{t('gmailDraftModal.toLabel')}:</strong> {(actionDetails.to && actionDetails.to.length > 0 ? actionDetails.to.join(', ') : 'N/A')}</p>
          <p><strong>{t('gmailDraftModal.subjectLabel')}:</strong> {actionDetails.subject || 'N/A'}</p>
          <p><strong>{t('gmailDraftModal.bodyLabel')}:</strong> {(actionDetails.body && actionDetails.body.substring(0, 150)) || 'N/A'}{actionDetails.body && actionDetails.body.length > 150 ? '...' : ''}</p>
          {initialArgs?.cc && initialArgs.cc.length > 0 && <p><strong>{t('gmailDraftModal.ccLabel')}:</strong> {initialArgs.cc.join(', ')}</p>}
          {initialArgs?.bcc && initialArgs.bcc.length > 0 && <p><strong>{t('gmailDraftModal.bccLabel')}:</strong> {initialArgs.bcc.join(', ')}</p>}
          {initialArgs?.attachments && initialArgs.attachments.length > 0 && (
            <p><strong>{t('gmailDraftModal.attachmentsLabel')}:</strong> {initialArgs.attachments.map(a => a.filename).join(', ')}</p>
          )}
          {actionDetails.draft_url && (
            <p style={{ marginTop: '0.5rem' }}>
              <strong>{t('gmailDraftModal.viewInGmailLabel')}:</strong> {' '}
              <a 
                href={actionDetails.draft_url} 
                target="_blank" 
                rel="noopener noreferrer" 
                style={{ color: '#007bff', textDecoration: 'none', fontWeight: '600' }}
                onMouseEnter={e => e.currentTarget.style.textDecoration = 'underline'}
                onMouseLeave={e => e.currentTarget.style.textDecoration = 'none'}
              >
                {t('gmailDraftModal.openLink')}
              </a>
            </p>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '1.5rem' }}>
          <button
            onClick={onClose}
            style={{
              padding: '0.75rem 1.5rem', borderRadius: '0.5rem', border: 'none',
              background: primaryButtonBg,
              color: '#fff', fontWeight: 'bold', cursor: 'pointer',
              boxShadow: '0 4px 10px rgba(0,0,0,0.15)',
              transition: 'all 0.2s ease',
            }}
            onMouseEnter={e => { e.currentTarget.style.background = primaryButtonHoverBg; e.currentTarget.style.transform = 'translateY(-1px)'; }}
            onMouseLeave={e => { e.currentTarget.style.background = primaryButtonBg; e.currentTarget.style.transform = 'translateY(0)'; }}
          >
            {t('gmailDraftModal.confirmButton')}
          </button>
        </div>
      </div>
    </div>
  );
}