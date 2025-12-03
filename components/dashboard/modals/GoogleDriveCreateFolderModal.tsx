'use client';

import React, { useRef } from 'react';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Folder,
  CheckCircle,
  XCircle as ErrorCircle,
  Info,
  Link as LinkIcon,
  XCircle,
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css';

interface ActionDetails {
  folder_id: string;
  folder_name: string;
  parent_folder_id?: string;
  parent_folder_name?: string;
  status?: string;
  message?: string;
  web_view_link?: string;
}

interface InitialArgs {
  folder_name: string;
  parent_folder_id?: string;
}

interface GoogleDriveCreateFolderModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

const DRIVE_ICON_PATH = '/logos/drive.png';

export default function GoogleDriveCreateFolderModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: GoogleDriveCreateFolderModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // === REPLICACIÓN DE VARIABLES DE ESTILO ===
  const textColor = darkMode ? '#ffffff' : '#222222';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
  // ==========================================

  // Lógica para obtener el nombre de la carpeta de forma robusta
  const displayedFolderName = actionDetails.folder_name || initialArgs?.folder_name || t('No disponible');

  // La función onConfirm simplemente pasa los initialArgs originales
  const handleConfirm = () => {
    onConfirm(initialArgs!);
  };

  const statusIcon = actionDetails.status === 'success' ? (
    <CheckCircle size={18} className={styles.successIcon} />
  ) : actionDetails.status === 'error' ? (
    <ErrorCircle size={18} className={styles.errorIcon} />
  ) : null;

  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalContent} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={t('common.closeModal')}>
          <XCircle size={20} />
        </button>

        {/* 🚨 MODIFICACIÓN DEL ENCABEZADO PARA CENTRADO ELEGANTE Y TAMAÑO GRANDE 🚨 */}
        <div 
            className={styles.modalHeader} 
            style={{ 
              display: 'flex', 
              flexDirection: 'column', // Apilar verticalmente icono y título
              alignItems: 'center', // Centrado horizontal
              justifyContent: 'center', 
              textAlign: 'center',
              paddingBottom: '1rem', // Añadir padding inferior para separación sutil
            }}
        >
          {/* Uso directo de Image con width/height y margin-bottom para elegancia */}
          <Image
            src={DRIVE_ICON_PATH}
            alt="Google Drive Icon"
            width={48} // 👈 Aumentado a 48px
            height={48} // 👈 Aumentado a 48px
            className={styles.headerIcon}
            style={{ marginBottom: '0.5rem' }} // Separación sutil
          />
          <h2 className={styles.modalTitle}>{t('Crear carpeta')}</h2>
        </div>

        {/* Sección de detalles de la acción (no editable) */}
        <div className={styles.detailsSection}>
          <p className={styles.detailItem}>
            <Folder size={16} className={styles.detailIcon} />
            <strong>{t(' Nombre')}:</strong> {displayedFolderName}
          </p>
          <p className={styles.detailItem}>
            <Info size={16} className={styles.detailIcon} />
            <strong>{t(' ID')}:</strong> {actionDetails.folder_id || t('No disponible')}
          </p>
          <p className={styles.detailItem}>
            <Folder size={16} className={styles.detailIcon} />
            <strong>{t(' Carpeta padre ')}:</strong>{' '}
            {actionDetails.parent_folder_name || initialArgs?.parent_folder_id || t('Carpeta raíz')}
          </p>

          {actionDetails.status && (
            <p className={styles.detailItem}>
              {statusIcon}
              <strong>{t('common.statusLabel')}:</strong>{' '}
              {actionDetails.status === 'success' ? t('common.success') : t('common.error')}
            </p>
          )}
          {actionDetails.message && (
            <p className={styles.detailItem}>
              <strong>{t('common.messageLabel')}:</strong> {actionDetails.message}
            </p>
          )}

          {actionDetails.web_view_link && (
            <p className={styles.detailItem}>
              <LinkIcon size={16} className={styles.detailIcon} />
              <strong>{t('googleDriveCreateFolderModal.viewFolder')}:</strong>{' '}
              <a
                href={actionDetails.web_view_link}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.actionLink}
              >
                {t('common.openLink')}
              </a>
            </p>
          )}
        </div>

        {/* Sección de acciones del modal (botones) MODIFICADA con estilos inline */}
        <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              gap: '1rem',
              marginTop: '1.5rem',
              minHeight: '46px'
            }}
        >
          {/* BOTÓN PRIMARIO: CONFIRMAR (Como SAVE) */}
          <button
            onClick={handleConfirm}
            style={{
              padding: '0.75rem 1.5rem',
              background: saveButtonColor,
              color: '#ffffff',
              border: 'none',
              borderRadius: '0.5rem',
              cursor: 'pointer',
              transition: 'background 0.2s',
              minWidth: '120px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: '600',
              fontSize: '1rem',
            }}
          >
            {t('Confirmar')}
          </button>

          {/* BOTÓN SECUNDARIO: CANCELAR (Como SKIP) */}
          <button
            onClick={onCancel}
            style={{
              padding: '0.75rem 1.5rem',
              background: 'transparent',
              color: textColor,
              border: 'none',
              borderRadius: '0.5rem',
              cursor: 'pointer',
              transition: 'background 0.2s',
              fontWeight: '600',
              fontSize: '1rem',
            }}
          >
            {t('Cancelar')}
          </button>
        </div>
      </div>
    </div>
  );
}