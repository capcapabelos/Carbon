// components/dashboard/modals/NotionPageModal.tsx
import React from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

// Interfaz para los detalles de la página/elemento tal como los devuelve tu API interna
interface ActionDetails {
  page_id: string;
  page_title: string;
  page_url?: string; // URL para ver la página en Notion
  is_database_item?: boolean;
  // Puedes añadir más campos aquí si tu API los devuelve (ej: parent_id, content, properties)
  content?: string; // Asumiendo que también podría venir en actionDetails si es relevante
  properties?: any; // Asumiendo que también podría venir en actionDetails si es relevante
}

// Interfaz para los argumentos iniciales que el LLM usó para la herramienta
interface InitialArgs {
  title: string;
  content?: string;
  parent_id: string;
  is_database_item?: boolean;
  properties?: any; // Objeto de propiedades si es un item de base de datos
}

interface NotionPageModalProps {
  isOpen: boolean;
  onClose: () => void; // Función para cerrar el modal
  actionDetails: ActionDetails; // Detalles de la página/elemento ya creado
  initialArgs?: InitialArgs; // Argumentos que el LLM usó para crear la página/elemento (opcional, para contexto)
}

export default function NotionPageModal({
  isOpen,
  onClose,
  actionDetails,
  initialArgs,
}: NotionPageModalProps) {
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

  const contentType = actionDetails.is_database_item ? t('notionModal.entry') : t('notionModal.page');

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
          📄 {t('notionModal.title')}
        </h2>
        
        <p style={{ fontSize: '1rem', lineHeight: '1.5', color: lightTextColor }}>
          {t('notionModal.description', { contentType: contentType, title: actionDetails.page_title || 'N/A' })}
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
          <p><strong>{t('notionModal.typeLabel')}:</strong> {contentType}</p>
          <p><strong>{t('notionModal.titleLabel')}:</strong> {actionDetails.page_title || 'N/A'}</p>
          <p><strong>{t('notionModal.pageIdLabel')}:</strong> {actionDetails.page_id || 'N/A'}</p>
          {initialArgs?.parent_id && <p><strong>{t('notionModal.parentIdLabel')}:</strong> {initialArgs.parent_id}</p>}
          {(actionDetails.content || initialArgs?.content) && <p><strong>{t('notionModal.contentLabel')}:</strong> {((actionDetails.content || initialArgs?.content)?.substring(0, 150)) || 'N/A'}{((actionDetails.content || initialArgs?.content)?.length || 0) > 150 ? '...' : ''}</p>}
          {(actionDetails.properties || initialArgs?.properties) && Object.keys(actionDetails.properties || initialArgs?.properties || {}).length > 0 && (
            <p><strong>{t('notionModal.propertiesLabel')}:</strong> {JSON.stringify(actionDetails.properties || initialArgs?.properties)}</p>
          )}
          {actionDetails.page_url && (
            <p style={{ marginTop: '0.5rem' }}>
              <strong>{t('notionModal.viewOnNotionLabel')}:</strong> {' '}
              <a 
                href={actionDetails.page_url} 
                target="_blank" 
                rel="noopener noreferrer" 
                style={{ color: '#007bff', textDecoration: 'none', fontWeight: '600' }}
                onMouseEnter={e => e.currentTarget.style.textDecoration = 'underline'}
                onMouseLeave={e => e.currentTarget.style.textDecoration = 'none'}
              >
                {t('notionModal.openLink')}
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
            {t('notionModal.confirmButton')}
          </button>
        </div>
      </div>
    </div>
  );
}