// components/dashboard/modals/NotionPageUpdateModal.tsx
import React from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

interface ActionDetails {
  page_id: string;
  page_title?: string;
  page_url?: string;
  status?: string;
  message?: string;
  // Puedes añadir más detalles de la actualización si tu API los devuelve, como un snippet de contenido cambiado
}

interface InitialArgs {
  page_id: string;
  properties?: { [key: string]: any }; // Propiedades que se intentaron actualizar
  content_to_add?: string; // Contenido que se intentó añadir
}

interface NotionPageUpdateModalProps {
  isOpen: boolean;
  onClose: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function NotionPageUpdateModal({
  isOpen,
  onClose,
  actionDetails,
  initialArgs,
}: NotionPageUpdateModalProps) {
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const modalBg = darkMode ? '#2d3748' : '#fff';
  const textColor = darkMode ? '#e2e8f0' : '#2d3748';
  const lightTextColor = darkMode ? '#a0aec0' : '#555';
  const sectionBg = darkMode ? '#1a202c' : '#f8f8f8';
  const sectionBorder = darkMode ? '#4a5568' : '#eee';
  const primaryButtonBg = 'linear-gradient(135deg, #8B5CF6, #6D28D9)'; // Thalia's gradient
  const primaryButtonHoverBg = 'linear-gradient(135deg, #7C3AED, #5B21B6)';

  const pageTitle = actionDetails.page_title || initialArgs?.page_id || t('notionModals.unknownPage');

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
          📄 {t('notionPageUpdateModal.title')}
        </h2>

        <p style={{ fontSize: '1rem', lineHeight: '1.5', color: lightTextColor }}>
          {t('notionPageUpdateModal.description')}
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
          <p><strong>{t('notionPageUpdateModal.pageTitleLabel')}:</strong> {pageTitle}</p>
          <p><strong>{t('notionPageUpdateModal.pageIdLabel')}:</strong> {actionDetails.page_id || t('common.notAvailable')}</p>
          {initialArgs?.properties && Object.keys(initialArgs.properties).length > 0 && (
            <p><strong>{t('notionPageUpdateModal.propertiesUpdatedLabel')}:</strong> {JSON.stringify(initialArgs.properties)}</p>
          )}
          {initialArgs?.content_to_add && <p><strong>{t('notionPageUpdateModal.contentAddedLabel')}:</strong> {initialArgs.content_to_add.substring(0, 150)}{initialArgs.content_to_add.length > 150 ? '...' : ''}</p>}
          {actionDetails.status && <p><strong>{t('common.statusLabel')}:</strong> {actionDetails.status === 'success' ? t('common.success') : t('common.error')}</p>}
          {actionDetails.message && <p><strong>{t('common.messageLabel')}:</strong> {actionDetails.message}</p>}
          {actionDetails.page_url && (
            <p style={{ marginTop: '0.5rem' }}>
              <strong>{t('notionPageUpdateModal.viewPageLabel')}:</strong> {' '}
              <a
                href={actionDetails.page_url}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: primaryButtonBg.includes('linear-gradient') ? 'inherit' : primaryButtonBg, textDecoration: 'none', fontWeight: '600' }}
                onMouseEnter={e => e.currentTarget.style.textDecoration = 'underline'}
                onMouseLeave={e => e.currentTarget.style.textDecoration = 'none'}
              >
                {t('common.openLink')}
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