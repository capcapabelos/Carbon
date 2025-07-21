// components/dashboard/modals/LinkedInPostModal.tsx
import React, { useState, useEffect } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

interface ActionDetails {
  post_id?: string;
  post_url?: string; // URL del post publicado
  status?: string;
  message?: string;
}

interface InitialArgs {
  text_content: string;
  visibility?: 'PUBLIC' | 'CONNECTIONS';
  target_urn?: string; // URN de la persona u organización si se comparte en su feed
  share_url?: string; // URL de un artículo a compartir
  image_url?: string; // URL de una imagen a adjuntar
  image_base64?: string; // Contenido Base64 de la imagen
}

interface LinkedInPostModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function LinkedInPostModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: LinkedInPostModalProps) {
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // ⭐ NUEVO ESTADO: Para el contenido del texto editable ⭐
  const [editedTextContent, setEditedTextContent] = useState(initialArgs?.text_content || '');
  const [editedVisibility, setEditedVisibility] = useState(initialArgs?.visibility || 'PUBLIC');

  // ⭐ NUEVO: Sincronizar estado local con initialArgs cuando cambian ⭐
  useEffect(() => {
    if (initialArgs) {
      setEditedTextContent(initialArgs.text_content || '');
      setEditedVisibility(initialArgs.visibility || 'PUBLIC');
    }
  }, [initialArgs]);

  // ⭐ NUEVO: Función para manejar la confirmación con datos modificados ⭐
  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      ...initialArgs!, // Mantener target_urn, share_url, image_url, image_base64 originales
      text_content: editedTextContent, // Solo modificar el texto
      visibility: editedVisibility, // Y la visibilidad
    };
    onConfirm(modifiedArgs);
  };

  const modalBg = darkMode ? '#2d3748' : '#fff';
  const textColor = darkMode ? '#e2e8f0' : '#2d3748';
  const lightTextColor = darkMode ? '#a0aec0' : '#555';
  const sectionBg = darkMode ? '#1a202c' : '#f8f8f8';
  const sectionBorder = darkMode ? '#4a5568' : '#eee';
  const primaryButtonBg = 'linear-gradient(135deg, #0077B5, #00A0DC)'; // LinkedIn gradient
  const primaryButtonHoverBg = 'linear-gradient(135deg, #006399, #008CC4)';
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
          🔗 {t('linkedInPostModal.title')}
        </h2>

        <p style={{ fontSize: '1rem', lineHeight: '1.5', color: lightTextColor }}>
          {t('linkedInPostModal.description')}
        </p>

        <div style={{
          backgroundColor: sectionBg, padding: '1.2rem', borderRadius: '0.75rem', border: `1px solid ${sectionBorder}`,
          fontSize: '0.95rem', display: 'flex', flexDirection: 'column', gap: '0.7rem',
        }}>
          {/* Previsualización de imagen/link si existe */}
          {(initialArgs?.image_base64 || initialArgs?.image_url || initialArgs?.share_url) && (
            <div style={{ marginBottom: '0.5rem' }}>
              {initialArgs.image_base64 && <img src={initialArgs.image_base64} alt="Media Preview"
                style={{ maxWidth: '100%', maxHeight: '150px', objectFit: 'contain', borderRadius: '0.5rem' }} />}
              {initialArgs.image_url && !initialArgs.image_base64 && <p><strong>{t('linkedInPostModal.imageUrl')}:</strong> {initialArgs.image_url}</p>}
              {initialArgs.share_url && <p><strong>{t('linkedInPostModal.shareUrl')}:</strong> {initialArgs.share_url}</p>}
            </div>
          )}

          {/* ⭐ CAMPOS EDITABLES: Contenido de texto y visibilidad ⭐ */}
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <strong style={{ color: textColor }}>{t('linkedInPostModal.contentLabel')}:</strong>
            <textarea value={editedTextContent} onChange={(e) => setEditedTextContent(e.target.value)} rows={5}
              style={{ padding: '0.5rem', borderRadius: '0.3rem', border: `1px solid ${inputBorder}`, backgroundColor: inputBg, color: textColor, resize: 'vertical' }} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <strong style={{ color: textColor }}>{t('linkedInPostModal.visibilityLabel')}:</strong>
            <select value={editedVisibility} onChange={(e) => setEditedVisibility(e.target.value as 'PUBLIC' | 'CONNECTIONS')}
              style={{ padding: '0.5rem', borderRadius: '0.3rem', border: `1px solid ${inputBorder}`, backgroundColor: inputBg, color: textColor }}>
              <option value="PUBLIC">{t('linkedInPostModal.visibilityPublic')}</option>
              <option value="CONNECTIONS">{t('linkedInPostModal.visibilityConnections')}</option>
            </select>
          </label>
          
          <p style={{ marginTop: '1rem', borderTop: `1px dashed ${sectionBorder}`, paddingTop: '0.7rem' }}>
            <strong>{t('linkedInPostModal.originalDetails')}:</strong>
          </p>
          <p><strong>{t('linkedInPostModal.originalContent')}:</strong> {initialArgs?.text_content || t('common.notAvailable')}</p>
          <p><strong>{t('linkedInPostModal.originalVisibility')}:</strong> {initialArgs?.visibility || t('common.notAvailable')}</p>
          {actionDetails.post_id && <p><strong>{t('linkedInPostModal.postIdLabel')}:</strong> {actionDetails.post_id}</p>}
          {actionDetails.post_url && (
            <p style={{ marginTop: '0.5rem' }}>
              <strong>{t('linkedInPostModal.viewPost')}:</strong> {' '}
              <a href={actionDetails.post_url} target="_blank" rel="noopener noreferrer"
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