'use client';

import React, { useRef } from 'react';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  File, 
  Users, 
  UserCheck, 
  UserPen, 
  MessageSquareText, 
  CheckCircle, 
  XCircle as ErrorCircle, 
  Link as LinkIcon, 
  Info, 
  XCircle, 
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css';

// Interfaz para los detalles de la acción
interface ActionDetails {
  file_id: string;
  file_name?: string;
  shared_to: string[];
  role: string;
  status?: string;
  message?: string;
  web_view_link?: string;
}

// Interfaz para los argumentos iniciales
interface InitialArgs {
  file_id: string;
  emails: string[];
  role: string;
}

// Interfaz de propiedades para el componente
interface GoogleDriveShareFileModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

// 📌 Ruta estática de la imagen de Google Drive
const DRIVE_ICON_PATH = '/logos/drive.png'; 

export default function GoogleDriveShareFileModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: GoogleDriveShareFileModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage(); // Mantenemos 't' para las claves de traducción dinámicas

  // === REPLICACIÓN DE VARIABLES DE ESTILO ===
  const textColor = darkMode ? '#ffffff' : '#222222';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
  // ==========================================

  // Traducción fija para nombres comunes (si no están disponibles en la traducción dinámica)
  const T_ABRIR_ENLACE = t('Abrir Enlace') || 'Abrir Enlace';
  const T_NO_DISPONIBLE = t('No Disponible') || 'No Disponible';
  const T_EXITO = t('common.success') || 'Éxito';
  const T_ERROR = t('common.error') || 'Error';

  // El nombre del archivo ahora usa texto en español si no tiene nombre
  const fileName = actionDetails.file_name || (initialArgs ? 'ID del archivo: ' + initialArgs.file_id : 'Archivo Desconocido');

  const getRoleTranslation = (role: string) => {
    let icon;
    let translationText;
    switch (role) {
      case 'reader':
        icon = <UserCheck size={16} className={styles.detailIcon} />;
        translationText = t('googleDriveShareFileModal.roleReader') || 'Lector'; // Usamos traducción dinámica por si está definida
        break;
      case 'writer':
        icon = <UserPen size={16} className={styles.detailIcon} />;
        translationText = t('googleDriveShareFileModal.roleWriter') || 'Editor'; // Usamos traducción dinámica por si está definida
        break;
      case 'commenter':
        icon = <MessageSquareText size={16} className={styles.detailIcon} />;
        translationText = t('googleDriveShareFileModal.roleCommenter') || 'Comentarista'; // Usamos traducción dinámica por si está definida
        break;
      default:
        icon = <Info size={16} className={styles.detailIcon} />;
        translationText = role;
    }
    return (
      <span className={styles.detailItemContent}>
        {icon} {translationText}
      </span>
    );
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
          {/* Título: 'Compartir Archivo' */}
          <h2 className={styles.modalTitle}>Compartir Archivo</h2>
        </div>

        {/* Sección de detalles (etiquetas traducidas) */}
        <div className={styles.detailsSection}>
          <p className={styles.detailItem}>
            <File size={16} className={styles.detailIcon} />
            <strong> Nombre del Archivo:</strong> {fileName}
          </p>
          <p className={styles.detailItem}>
            <Info size={16} className={styles.detailIcon} />
            <strong> ID del Archivo:</strong> {actionDetails.file_id || T_NO_DISPONIBLE}
          </p>
          <p className={styles.detailItem}>
            <Users size={16} className={styles.detailIcon} />
            <strong> Compartido con:</strong>{' '}
            {(actionDetails.shared_to && actionDetails.shared_to.length > 0
              ? actionDetails.shared_to.join(', ')
              : initialArgs?.emails?.join(', ') || T_NO_DISPONIBLE)}
          </p>
          <p className={styles.detailItem}>
            {/* El rol se obtiene de la función traducida */}
            <strong> Rol de Acceso:</strong>{' '}
            {actionDetails.role
              ? getRoleTranslation(actionDetails.role)
              : initialArgs?.role
              ? getRoleTranslation(initialArgs.role)
              : T_NO_DISPONIBLE}
          </p>

          {actionDetails.status && (
            <p className={styles.detailItem}>
              {statusIcon}
              <strong> Estado:</strong>{' '}
              {actionDetails.status === 'success' ? T_EXITO : T_ERROR}
            </p>
          )}
          {actionDetails.message && (
            <p className={styles.detailItem}>
              <strong> Mensaje:</strong> {actionDetails.message}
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

        {/* Sección de botones (traducidos) */}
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
            onClick={() => onConfirm(initialArgs!)}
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
            }}
          >
            Confirmar
          </button>

          {/* BOTÓN SECUNDARIO: CANCELAR */}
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
            }}
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}