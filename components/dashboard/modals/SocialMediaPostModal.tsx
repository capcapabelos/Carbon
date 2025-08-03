// src/components/dashboard/modals/SocialMediaPostModal.tsx
import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { Share2, MessageSquare, Image as ImageIcon, Video, XCircle, Info, ChevronDown, PenTool } from 'lucide-react'; // Added PenTool import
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
  mediaUrl?: string;
  postType?: string;
}

interface SocialMediaPostModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function SocialMediaPostModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: SocialMediaPostModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const [editedPlatform, setEditedPlatform] = useState(initialArgs?.platform || '');
  const [editedText, setEditedText] = useState(initialArgs?.text || '');
  const [editedMediaUrl, setEditedMediaUrl] = useState(initialArgs?.mediaUrl || '');
  const [editedPostType, setEditedPostType] = useState(initialArgs?.postType || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedPlatform(initialArgs.platform || '');
      setEditedText(initialArgs.text || '');
      setEditedMediaUrl(initialArgs.mediaUrl || '');
      setEditedPostType(initialArgs.postType || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      platform: editedPlatform.trim(),
      text: editedText.trim(),
      mediaUrl: editedMediaUrl.trim() || undefined,
      postType: editedPostType.trim() || undefined,
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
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
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><ImageIcon size={16} /> {t('socialMediaPostModal.mediaLabel') || 'URL de Imagen/Video (Opcional)'}</span>
            <input type="text" value={editedMediaUrl} onChange={(e) => setEditedMediaUrl(e.target.value)} className={styles.inputField} placeholder="https://ejemplo.com/imagen.jpg" />
          </label>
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
          <button onClick={onCancel} className={`${styles.button} ${styles.cancelButton}`}>{t('common.cancelButton')}</button>
          <button onClick={handleConfirm} className={`${styles.button} ${styles.confirmButton}`}>{t('common.confirmButton')}</button>
        </div>
      </div>
    </div>
  );
}