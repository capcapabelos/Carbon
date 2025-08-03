// src/components/dashboard/modals/SendEmailCampaignModal.tsx
import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { Send, Users, PenTool, XCircle, Info, ChevronDown } from 'lucide-react';
import styles from '@/styles/modals/GenericModal.module.css';

interface ActionDetails {
  to?: string; // Podría ser una lista o descripción del segmento
  subject?: string;
  body?: string;
  campaignType?: string; // Para distinguir entre newsletter, campaña, etc.
  message?: string;
}

interface InitialArgs {
  to: string; // Ej: "lista de suscriptores", "clientes inactivos"
  subject: string;
  body: string;
  campaignType?: string;
}

interface SendEmailCampaignModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
  t: (key: string, options?: Record<string, any>) => string;
}

export default function SendEmailCampaignModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: SendEmailCampaignModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const [editedTo, setEditedTo] = useState(initialArgs?.to || '');
  const [editedSubject, setEditedSubject] = useState(initialArgs?.subject || '');
  const [editedBody, setEditedBody] = useState(initialArgs?.body || '');
  const [editedCampaignType, setEditedCampaignType] = useState(initialArgs?.campaignType || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedTo(initialArgs.to || '');
      setEditedSubject(initialArgs.subject || '');
      setEditedBody(initialArgs.body || '');
      setEditedCampaignType(initialArgs.campaignType || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    onConfirm({
      to: editedTo.trim(),
      subject: editedSubject.trim(),
      body: editedBody.trim(),
      campaignType: editedCampaignType.trim() || undefined,
    });
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>
        <div className={styles.modalHeader}>
          <Send size={32} className={styles.headerIcon} />
          <h2 className={styles.modalTitle}>{t('sendEmailCampaignModal.title') || 'Confirmar Envío de Email/Campaña'}</h2>
        </div>
        <p className={styles.modalDescription}>
          {t('sendEmailCampaignModal.description') || 'Por favor, revisa el contenido del email antes de enviarlo a tu audiencia.'}
        </p>
        <div className={styles.formSection}>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Users size={16} /> {t('sendEmailCampaignModal.toLabel') || 'Destinatarios (ej. "Toda la lista", "Clientes inactivos")'}</span>
            <input type="text" value={editedTo} onChange={(e) => setEditedTo(e.target.value)} className={styles.inputField} placeholder="Todos los suscriptores" />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><PenTool size={16} /> {t('sendEmailCampaignModal.subjectLabel') || 'Asunto'}</span>
            <input type="text" value={editedSubject} onChange={(e) => setEditedSubject(e.target.value)} className={styles.inputField} />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><PenTool size={16} /> {t('sendEmailCampaignModal.bodyLabel') || 'Cuerpo del Email'}</span>
            <textarea value={editedBody} onChange={(e) => setEditedBody(e.target.value)} rows={8} className={styles.inputField} />
          </label>
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}><Info size={16} /> {t('sendEmailCampaignModal.campaignTypeLabel') || 'Tipo de Campaña'}</span>
            <input type="text" value={editedCampaignType} onChange={(e) => setEditedCampaignType(e.target.value)} className={styles.inputField} placeholder="Newsletter, Promoción, etc." />
          </label>
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {t('sendEmailCampaignModal.originalDetails') || 'Ver detalles originales'}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}><strong>{t('sendEmailCampaignModal.originalTo') || 'Destinatarios Originales'}:</strong> {actionDetails.to || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('sendEmailCampaignModal.originalSubject') || 'Asunto Original'}:</strong> {actionDetails.subject || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('sendEmailCampaignModal.originalBody') || 'Cuerpo Original'}:</strong> {actionDetails.body || t('common.notAvailable')}</p>
              <p className={styles.detailItem}><strong>{t('sendEmailCampaignModal.originalCampaignType') || 'Tipo de Campaña Original'}:</strong> {actionDetails.campaignType || t('common.notAvailable')}</p>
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