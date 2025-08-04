// src/components/dashboard/modals/SocialMediaPostModal.tsx
import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { Share2, MessageSquare, Image as ImageIcon, Video, XCircle, Info, ChevronDown, PenTool, Upload, FileText } from 'lucide-react'; // Added Upload, FileText
import styles from '@/styles/modals/GenericModal.module.css';

interface ActionDetails {
  platform?: string;
  text?: string;
  mediaUrl?: string; // URL de la imagen/video adjunto
  postType?: string; // 'post', 'ad', 'reel', 'script'
  message?: string;
}

interface InitialArgs {
  platform: string;
  text: string;
  mediaUrl?: string; // Asumimos que initialArgs podría traer una URL existente
  postType?: string;
}

// Extend ModifiedToolArgs to include base64 for file uploads
interface ModifiedToolArgs {
  platform: string;
  text: string;
  media_url?: string; // Changed to media_url to match API expectation
  image_base64?: string; // New field for base64 image
  post_type?: string; // Changed to post_type
}

interface SocialMediaPostModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: ModifiedToolArgs) => void; // Changed type here
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function SocialMediaPostModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: SocialMediaPostModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null); // Ref for file input

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const [editedPlatform, setEditedPlatform] = useState(initialArgs?.platform || '');
  const [editedText, setEditedText] = useState(initialArgs?.text || '');
  const [editedMediaUrl, setEditedMediaUrl] = useState(initialArgs?.mediaUrl || ''); // Keep for display if initial mediaUrl exists
  const [editedPostType, setEditedPostType] = useState(initialArgs?.postType || '');

  const [attachedFile, setAttachedFile] = useState<File | null>(null); // State for selected File object
  const [attachedFilePreview, setAttachedFilePreview] = useState<string | null>(null); // State for image URL or file name

  useEffect(() => {
    if (initialArgs) {
      setEditedPlatform(initialArgs.platform || '');
      setEditedText(initialArgs.text || '');
      setEditedMediaUrl(initialArgs.mediaUrl || ''); // Initialize with existing mediaUrl if present
      setEditedPostType(initialArgs.postType || '');
    }
  }, [initialArgs]);

  // Handle file selection
  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      setAttachedFile(file);
      if (file.type.startsWith('image/') || file.type.startsWith('video/')) {
        const reader = new FileReader();
        reader.onloadend = () => {
          setAttachedFilePreview(reader.result as string); // For image/video preview
        };
        reader.readAsDataURL(file);
      } else {
        setAttachedFilePreview(file.name); // For other file types, just show name
      }
    } else {
      setAttachedFile(null);
      setAttachedFilePreview(null);
    }
  };

  // Trigger hidden file input click
  const triggerFileInput = () => {
    fileInputRef.current?.click();
  };

  const handleConfirm = async () => {
    let base64Media: string | undefined;
    if (attachedFile) {
      const reader = new FileReader();
      base64Media = await new Promise<string>((resolve, reject) => {
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(attachedFile);
      });
    }

    const confirmedArgs: ModifiedToolArgs = {
      platform: editedPlatform.trim(),
      text: editedText.trim(),
      post_type: editedPostType.trim() || undefined,
    };

    // Prioritize base64 over mediaUrl if a file is attached
    if (base64Media) {
      confirmedArgs.image_base64 = base64Media;
    } else if (editedMediaUrl.trim()) {
      confirmedArgs.media_url = editedMediaUrl.trim();
    }

    onConfirm(confirmedArgs);
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal') || 'Cerrar'}>
          <XCircle size={20} />
        </button>
        <div className={styles.modalHeader}>
          <Share2 size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('socialMediaPostModal.title') || 'Confirmar Publicación en Red Social'}</h2>
        </div>
        <p className={styles.modalDescription}>
          {t('socialMediaPostModal.description') || 'Revisa el contenido y la plataforma para tu publicación.'}
        </p>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><MessageSquare size={16} /> {t('socialMediaPostModal.platformLabel') || 'Plataforma'}</span>
            <input type="text" value={editedPlatform} onChange={(e) => setEditedPlatform(e.target.value)} className={styles.inputField} placeholder="Facebook, Instagram, X, TikTok" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><PenTool size={16} /> {t('socialMediaPostModal.textLabel') || 'Texto de la Publicación'}</span>
            <textarea value={editedText} onChange={(e) => setEditedText(e.target.value)} rows={5} className={styles.inputField} />
          </label>

          {/* New file upload section */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Upload size={16} /> {t('socialMediaPostModal.uploadMediaLabel') || 'Subir Imagen/Video'}</span>
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              style={{ display: 'none' }}
              accept="image/*,video/*" // Accept image or video files
            />
            <button
              type="button"
              onClick={triggerFileInput}
              className={`${styles.button} ${styles.cancelButton}`} // Reusing cancel button style for upload
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', width: 'auto', padding: '0.6rem 1rem' }}
            >
              <Upload size={18} /> {attachedFile ? (attachedFile.name.length > 20 ? attachedFile.name.substring(0, 17) + '...' : attachedFile.name) : (t('socialMediaPostModal.selectFileButton') || 'Seleccionar archivo')}
            </button>
            {attachedFilePreview && (
              <div style={{ marginTop: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                {attachedFilePreview.startsWith('data:image') ? (
                  <img src={attachedFilePreview} alt="Preview" style={{ maxWidth: '100px', maxHeight: '100px', borderRadius: '0.5rem', objectFit: 'contain' }} />
                ) : attachedFilePreview.startsWith('data:video') ? (
                  <video src={attachedFilePreview} controls style={{ maxWidth: '100px', maxHeight: '100px', borderRadius: '0.5rem', objectFit: 'contain' }} />
                ) : (
                  <FileText size={24} />
                )}
                <span style={{ fontSize: '0.85rem', color: darkMode ? '#a0a0a0' : '#6b7280' }}>
                  {attachedFile ? attachedFile.name : ''}
                </span>
                <button
                  type="button"
                  onClick={() => { setAttachedFile(null); setAttachedFilePreview(null); }}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: darkMode ? '#a0a0a0' : '#6b7280' }}
                  title={t('common.remove') || 'Quitar'}
                >
                  <XCircle size={16} />
                </button>
              </div>
            )}
            {/* Old mediaUrl field - keep for initialArgs if it comes from AI, but prioritize file upload */}
            <span className={styles.labelTitle} style={{ marginTop: '1rem' }}><ImageIcon size={16} /> {t('socialMediaPostModal.mediaUrlLabel') || 'URL de Imagen/Video (Si no subes archivo)'}</span>
            <input type="text" value={editedMediaUrl} onChange={(e) => setEditedMediaUrl(e.target.value)} className={styles.inputField} placeholder="https://ejemplo.com/imagen.jpg" disabled={!!attachedFile} />
          </label>
          {/* End new file upload section */}


          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Video size={16} /> {t('socialMediaPostModal.postTypeLabel') || 'Tipo de Contenido'}</span>
            <input type="text" value={editedPostType} onChange={(e) => setEditedPostType(e.target.value)} className={styles.inputField} placeholder="Post, Anuncio, Reel, Script" />
          </label>
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('socialMediaPostModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}><strong>{t('socialMediaPostModal.originalPlatform') || 'Plataforma Original'}:</strong> {actionDetails.platform || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('socialMediaPostModal.originalText') || 'Texto Original'}:</strong> {actionDetails.text || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('socialMediaPostModal.originalMedia') || 'Medio Original'}:</strong> {actionDetails.mediaUrl || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('socialMediaPostModal.originalPostType') || 'Tipo de Publicación Original'}:</strong> {actionDetails.postType || t('common.notAvailable')}</p>
              {actionDetails.message && <p className={styles.detailItem}><strong>{t('common.message') || 'Mensaje'}:</strong> {actionDetails.message}</p>}
            </div>
          </details>
        </div>
        <div className={styles.modalActions}>
          <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>{t('common.cancelButton') || 'Cancelar'}</button>
          <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>{t('common.confirmButton') || 'Confirmar'}</button>
        </div>
      </div>
    </div>
  );
}