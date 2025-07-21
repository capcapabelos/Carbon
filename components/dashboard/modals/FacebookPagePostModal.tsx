// components/dashboard/modals/FacebookPagePostModal.tsx
import React, { useState, useEffect } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';

interface ActionDetails {
  post_id?: string;
  post_url?: string; // URL del post publicado
  page_name?: string; // Nombre de la página donde se publicó
  status?: string;
  message?: string;
}

interface InitialArgs {
  page_id: string; // ID de la página de Facebook
  message: string;
  link_url?: string;
  image_url?: string;
  video_url?: string;
  image_base64?: string; // Contenido Base64
}

interface FacebookPagePostModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

export default function FacebookPagePostModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: FacebookPagePostModalProps) {
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // ⭐ NUEVO ESTADO: Para el mensaje editable ⭐
  const [editedMessage, setEditedMessage] = useState(initialArgs?.message || '');

  // ⭐ NUEVO: Sincronizar estado local con initialArgs cuando cambian ⭐
  useEffect(() => {
    if (initialArgs) {
      setEditedMessage(initialArgs.message || '');
    }
  }, [initialArgs]);

  // ⭐ NUEVO: Función para manejar la confirmación con datos modificados ⭐
  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      ...initialArgs!, // Mantener page_id, link_url, image_url, video_url, image_base64 originales
      message: editedMessage, // Solo modificar el mensaje
    };
    onConfirm(modifiedArgs);
  };

  const modalBg = darkMode ? '#2d3748' : '#fff';
  const textColor = darkMode ? '#e2e8f0' : '#2d3748';
  const lightTextColor = darkMode ? '#a0aec0' : '#555';
  const sectionBg = darkMode ? '#1a202c' : '#f8f8f8';
  const sectionBorder = darkMode ? '#4a5568' : '#eee';
  const primaryButtonBg = 'linear-gradient(135deg, #1877F2, #3B5998)'; // Facebook gradient
  const primaryButtonHoverBg = 'linear-gradient(135deg, #145CBF, #30487C)';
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
          👍 {t('facebookPagePostModal.title')}
        </h2>

        <p style={{ fontSize: '1rem', lineHeight: '1.5', color: lightTextColor }}>
          {t('facebookPagePostModal.description')}
        </p>

        <div style={{
          backgroundColor: sectionBg, padding: '1.2rem', borderRadius: '0.75rem', border: `1px solid ${sectionBorder}`,
          fontSize: '0.95rem', display: 'flex', flexDirection: 'column', gap: '0.7rem',
        }}>
          {/* Previsualización de la imagen/video/link si existe */}
          {(initialArgs?.image_base64 || initialArgs?.image_url || initialArgs?.video_url) && (
            <div style={{ marginBottom: '0.5rem' }}>
              {initialArgs.image_base64 && <img src={initialArgs.image_base64} alt="Media Preview"
                style={{ maxWidth: '100%', maxHeight: '150px', objectFit: 'contain', borderRadius: '0.5rem' }} />}
              {initialArgs.image_url && !initialArgs.image_base64 && <p><strong>{t('facebookPagePostModal.imageUrl')}:</strong> {initialArgs.image_url}</p>}
              {initialArgs.video_url && <p><strong>{t('facebookPagePostModal.videoUrl')}:</strong> {initialArgs.video_url}</p>}
              {initialArgs.link_url && <p><strong>{t('facebookPagePostModal.linkUrl')}:</strong> {initialArgs.link_url}</p>}
            </div>
          )}

          {/* ⭐ CAMPO EDITABLE: Mensaje ⭐ */}
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <strong style={{ color: textColor }}>{t('facebookPagePostModal.messageLabel')}:</strong>
            <textarea value={editedMessage} onChange={(e) => setEditedMessage(e.target.value)} rows={5}
              style={{ padding: '0.5rem', borderRadius: '0.3rem', border: `1px solid ${inputBorder}`, backgroundColor: inputBg, color: textColor, resize: 'vertical' }} />
          </label>
          
          <p style={{ marginTop: '1rem', borderTop: `1px dashed ${sectionBorder}`, paddingTop: '0.7rem' }}>
            <strong>{t('facebookPagePostModal.originalDetails')}:</strong>
          </p>
          <p><strong>{t('facebookPagePostModal.originalMessage')}:</strong> {initialArgs?.message || t('common.notAvailable')}</p>
          <p><strong>{t('facebookPagePostModal.pageIdLabel')}:</strong> {initialArgs?.page_id || t('common.notAvailable')}</p>
          {actionDetails.post_id && <p><strong>{t('facebookPagePostModal.postIdLabel')}:</strong> {actionDetails.post_id}</p>}
          {actionDetails.page_name && <p><strong>{t('facebookPagePostModal.pageNameLabel')}:</strong> {actionDetails.page_name}</p>}
          {actionDetails.post_url && (
            <p style={{ marginTop: '0.5rem' }}>
              <strong>{t('facebookPagePostModal.viewPost')}:</strong> {' '}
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