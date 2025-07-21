// components/dashboard/modals/NotionPageModal.tsx
import React, { useState, useEffect } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

interface ActionDetails {
  page_id?: string;
  page_title?: string;
  page_url?: string; // URL de la página creada en Notion
  status?: string;
  message?: string;
}

interface InitialArgs {
  title: string;
  content?: string;
  parent_id?: string; // ID de la página o base de datos padre
  is_database_item?: boolean; // Si es un ítem de base de datos
  properties?: { [key: string]: any }; // Propiedades si es un ítem de base de datos
}

interface NotionPageModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function NotionPageModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: NotionPageModalProps) {
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // ⭐ NUEVO ESTADO: Para los campos editables ⭐
  const [editedTitle, setEditedTitle] = useState(initialArgs?.title || '');
  const [editedContent, setEditedContent] = useState(initialArgs?.content || '');
  // Considera si parent_id, is_database_item, properties son editables o solo para info
  // Por simplicidad, aquí solo título y contenido son editables

  // ⭐ NUEVO: Sincronizar estado local con initialArgs cuando cambian ⭐
  useEffect(() => {
    if (initialArgs) {
      setEditedTitle(initialArgs.title || '');
      setEditedContent(initialArgs.content || '');
    }
  }, [initialArgs]);

  // ⭐ NUEVO: Función para manejar la confirmación con datos modificados ⭐
  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      ...initialArgs!, // Mantener parent_id, is_database_item, properties originales
      title: editedTitle,
      content: editedContent,
    };
    onConfirm(modifiedArgs);
  };

  const modalBg = darkMode ? '#2d3748' : '#fff';
  const textColor = darkMode ? '#e2e8f0' : '#2d3748';
  const lightTextColor = darkMode ? '#a0aec0' : '#555';
  const sectionBg = darkMode ? '#1a202c' : '#f8f8f8';
  const sectionBorder = darkMode ? '#4a5568' : '#eee';
  const primaryButtonBg = 'linear-gradient(135deg, #6A6D6C, #3F3F3F)'; // Notion gradient (gris)
  const primaryButtonHoverBg = 'linear-gradient(135deg, #5A5D5C, #303030)';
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
          📝 {t('notionPageModal.title')}
        </h2>

        <p style={{ fontSize: '1rem', lineHeight: '1.5', color: lightTextColor }}>
          {t('notionPageModal.description')}
        </p>

        <div style={{
          backgroundColor: sectionBg, padding: '1.2rem', borderRadius: '0.75rem', border: `1px solid ${sectionBorder}`,
          fontSize: '0.95rem', display: 'flex', flexDirection: 'column', gap: '0.7rem',
        }}>
          {/* ⭐ CAMPOS EDITABLES: Título y Contenido ⭐ */}
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <strong style={{ color: textColor }}>{t('notionPageModal.titleLabel')}:</strong>
            <input type="text" value={editedTitle} onChange={(e) => setEditedTitle(e.target.value)}
              style={{ padding: '0.5rem', borderRadius: '0.3rem', border: `1px solid ${inputBorder}`, backgroundColor: inputBg, color: textColor }} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <strong style={{ color: textColor }}>{t('notionPageModal.contentLabel')}:</strong>
            <textarea value={editedContent} onChange={(e) => setEditedContent(e.target.value)} rows={5}
              style={{ padding: '0.5rem', borderRadius: '0.3rem', border: `1px solid ${inputBorder}`, backgroundColor: inputBg, color: textColor, resize: 'vertical' }} />
          </label>
          
          <p style={{ marginTop: '1rem', borderTop: `1px dashed ${sectionBorder}`, paddingTop: '0.7rem' }}>
            <strong>{t('notionPageModal.originalDetails')}:</strong>
          </p>
          <p><strong>{t('notionPageModal.originalTitle')}:</strong> {initialArgs?.title || t('common.notAvailable')}</p>
          {initialArgs?.content && <p><strong>{t('notionPageModal.originalContentSnippet')}:</strong> {initialArgs.content.substring(0, 150)}{initialArgs.content.length > 150 ? '...' : ''}</p>}
          {initialArgs?.parent_id && <p><strong>{t('notionPageModal.parentIdLabel')}:</strong> {initialArgs.parent_id}</p>}
          {initialArgs?.is_database_item !== undefined && <p><strong>{t('notionPageModal.isDatabaseItemLabel')}:</strong> {initialArgs.is_database_item ? t('common.yes') : t('common.no')}</p>}
          {/* Si quieres mostrar propiedades, tendrías que mapearlas */}
          {initialArgs?.properties && Object.keys(initialArgs.properties).length > 0 && <p><strong>{t('notionPageModal.propertiesLabel')}:</strong> {JSON.stringify(initialArgs.properties)}</p>}

          {actionDetails.page_id && <p><strong>{t('notionPageModal.pageIdLabel')}:</strong> {actionDetails.page_id}</p>}
          {actionDetails.page_url && (
            <p style={{ marginTop: '0.5rem' }}>
              <strong>{t('notionPageModal.viewPage')}:</strong> {' '}
              <a href={actionDetails.page_url} target="_blank" rel="noopener noreferrer"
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