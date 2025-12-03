'use client';

import React, { useRef } from 'react';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  File, // Para el nombre del archivo
  Tag, // Para el tipo MIME
  Folder, // Para la carpeta padre
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
  Link as LinkIcon, // Para el enlace al archivo
  Info, // Para detalles generales
  XCircle, // Para botón de cerrar
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  file_id: string;
  file_name: string;
  mime_type: string;
  web_view_link?: string; // URL para ver el archivo en Google Drive
  status?: string;
  message?: string;
}

interface InitialArgs {
  filename: string;
  mime_type: string;
  content_base64: string; // El LLM no lo genera, pero se inyecta para la acción
  parent_folder_id?: string;
}

interface GoogleDriveUploadModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void; // Prop para confirmar (no hay edición aquí)
  onCancel: () => void; // Para cancelar el modal
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs; // Argumentos originales
}

// 📌 Ruta estática de la imagen de Google Drive
const DRIVE_ICON_PATH = '/logos/drive.png'; 

export default function GoogleDriveUploadModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: GoogleDriveUploadModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // === REPLICACIÓN DE VARIABLES DE ESTILO ===
  const textColor = darkMode ? '#ffffff' : '#222222';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
  // ==========================================

  // Traducciones fijas
  const T_TITULO = 'Subir Archivo a Drive';
  // T_DESCRIPCION ha sido eliminado por petición del usuario.
  const T_NO_DISPONIBLE = t('common.notAvailable') || 'No Disponible';
  const T_EXITO = t('common.success') || 'Éxito';
  const T_ERROR = t('common.error') || 'Error';
  const T_ABRIR_ENLACE = t('common.openLink') || 'Abrir Enlace';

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
        {/* Etiqueta de cierre: 'Cerrar Modal' */}
        <button className={styles.closeButton} onClick={onCancel} aria-label={'Cerrar Modal'}>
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
              alt="Icono de Google Drive" 
              width={48} // 👈 Aumentado a 48px
              height={48} // 👈 Aumentado a 48px
              className={styles.headerIcon}
              style={{ marginBottom: '0.5rem' }} // Separación sutil
          />
          <h2 className={styles.modalTitle}>{T_TITULO}</h2>
        </div>
        
        {/* LA DESCRIPCIÓN HA SIDO ELIMINADA */}

        {/* Sección de detalles de la acción (etiquetas traducidas) */}
        <div className={styles.detailsSection}>
          <p className={styles.detailItem}>
            <File size={16} className={styles.detailIcon} />
            <strong> Nombre del Archivo:</strong>{' '}
            {actionDetails.file_name || initialArgs?.filename || T_NO_DISPONIBLE}
          </p>
          <p className={styles.detailItem}>
            <Info size={16} className={styles.detailIcon} />
            <strong> ID del Archivo:</strong>{' '}
            {actionDetails.file_id || T_NO_DISPONIBLE}
          </p>
          <p className={styles.detailItem}>
            <Tag size={16} className={styles.detailIcon} />
            <strong> Tipo MIME:</strong>{' '}
            {actionDetails.mime_type || initialArgs?.mime_type || T_NO_DISPONIBLE}
          </p>
          {initialArgs?.parent_folder_id && (
            <p className={styles.detailItem}>
              <Folder size={16} className={styles.detailIcon} />
              <strong> Carpeta Padre ID:</strong>{' '}
              {initialArgs.parent_folder_id}
            </p>
          )}

          {actionDetails.status && (
            <p className={styles.detailItem}>
              {statusIcon}
              <strong>Estado:</strong>{' '}
              {actionDetails.status === 'success' ? T_EXITO : T_ERROR}
            </p>
          )}
          {actionDetails.message && (
            <p className={styles.detailItem}>
              <strong>Mensaje:</strong> {actionDetails.message}
            </p>
          )}

          {actionDetails.web_view_link && (
            <p className={styles.detailItem}>
              <LinkIcon size={16} className={styles.detailIcon} />
              <strong>Ver Archivo:</strong>{' '}
              <a
                href={actionDetails.web_view_link}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.actionLink}
              >
                {T_ABRIR_ENLACE}
              </a>
            </p>
          )}
        </div>

        {/* Sección de acciones del modal (botones traducidos) */}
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
          {/* BOTÓN PRIMARIO: CONFIRMAR */}
          <button
            onClick={handleConfirm}
            style={{
                padding: '0.75rem 1.5rem', 
                background: saveButtonColor, // Color primario dinámico
                color: '#ffffff', // Texto siempre blanco
                border: 'none',
                borderRadius: '0.5rem', 
                cursor: 'pointer',
                transition: 'background 0.2s',
                minWidth: '120px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
            }}
          >
            Confirmar
          </button>

          {/* BOTÓN SECUNDARIO: CANCELAR */}
          <button
            onClick={onCancel}
            style={{
                padding: '0.75rem 1.5rem', 
                background: 'transparent', // Fondo transparente
                color: textColor, // Color de texto dinámico
                border: 'none',
                borderRadius: '0.5rem',
                cursor: 'pointer',
                transition: 'background 0.2s',
            }}
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}