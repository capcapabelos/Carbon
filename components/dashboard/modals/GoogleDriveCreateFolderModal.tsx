import React, { useRef } from 'react'; 
import Image from 'next/image'; // 👈 Importamos el componente Image
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Folder, // Para la carpeta padre (se mantiene)
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
  Info, // Para detalles
  Link as LinkIcon, // Para el enlace de la carpeta
  XCircle, // Para botón de cerrar
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  folder_id: string;
  folder_name: string;
  parent_folder_id?: string;
  parent_folder_name?: string;
  status?: string;
  message?: string;
  web_view_link?: string; // Enlace para ver la carpeta en Drive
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

// 📌 Ruta estática de la imagen de Google Drive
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

  // La función onConfirm simplemente pasa los initialArgs originales
  const handleConfirm = () => {
    onConfirm(initialArgs!); // Aseguramos que initialArgs no sea null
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

        {/* MODIFICACIÓN: Se reemplaza FolderPlus por el logo de Drive */}
        <div className={styles.modalHeader} style={{ justifyContent: 'center', textAlign: 'center' }}>
          {/* Contenedor con dimensiones explícitas y posición relativa para Image con 'fill' */}
          <div style={{ position: 'relative', width: '32px', height: '32px', marginRight: '0.5rem' }}>
             <Image 
                src={DRIVE_ICON_PATH} 
                alt="Google Drive Icon" 
                fill // Ocupa el 100% del contenedor padre
                style={{ objectFit: 'contain' }} // 👈 CLAVE: Mantiene proporciones sin estirar
                className={styles.headerIcon} 
                sizes="32px"
            />
          </div>
          <h2 className={styles.modalTitle}>{t('Crear carpeta')}</h2>
        </div>

        {/* Sección de detalles de la acción (no editable) */}
        <div className={styles.detailsSection}>
          <p className={styles.detailItem}>
            {/* Se reemplaza FolderPlus por una imagen con Folder, ya que el icono principal ahora es Drive */}
            <Folder size={16} className={styles.detailIcon} /> 
            <strong>{t(' Nombre')}:</strong> {actionDetails.folder_name || t('No disponible')}
          </p>
          <p className={styles.detailItem}>
            <Info size={16} className={styles.detailIcon} />
            <strong>{t(' ID')}:</strong> {actionDetails.folder_id || t('No dsponible')}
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