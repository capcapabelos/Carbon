'use client';

import React, { useState, useEffect, useRef } from 'react';
import Image from 'next/image'; // 👈 Importamos el componente Image
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Image as ImageIcon, // Para imagen
  Video as VideoIcon, // Para video
  FileText, // Para caption
  Link as LinkIcon, // Para URL de medios
  Info, // Para detalles generales
  XCircle, // Para botón de cerrar
  ChevronDown, // Para detalles colapsables
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  media_id?: string;
  post_url?: string; // Enlace al post publicado en Instagram (si lo devuelve tu API)
  status?: string;
  message?: string;
}

interface InitialArgs {
  facebook_page_id: string; // ID de la página FB vinculada a IG
  media_url?: string; // URL pública de la imagen/video (si no es Base64)
  image_base64?: string; // Contenido Base64 de la imagen/video
  caption: string;
  is_video?: boolean; // Indica si el medio es un video
}

interface InstagramPostModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

// 📌 Ruta estática de la imagen de Instagram
const INSTAGRAM_ICON_PATH = '/logos/instagram.png'; 

export default function InstagramPostModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: InstagramPostModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // === REPLICACIÓN DE VARIABLES DE ESTILO ===
  const textColor = darkMode ? '#ffffff' : '#222222';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
  // ==========================================

  // Traducciones fijas para el componente:
  const T_TITULO = 'Publicar en Instagram';
  const T_CERRAR_MODAL = 'Cerrar Modal';
  const T_CAPTION_LABEL = 'Descripción del Post';
  const T_MEDIA_URL_LABEL = ' URL del Contenido';
  const T_VER_DETALLES = 'Ver Detalles Originales';
  const T_CAPTION_ORIGINAL = 'Descripción Original';
  const T_FACEBOOK_PAGE_ID = 'ID de la Página de Facebook';
  const T_MEDIA_ID = 'ID del Contenido';
  const T_ESTADO = 'Estado';
  const T_MENSAJE = 'Mensaje';
  const T_VER_POST = 'Ver Publicación';
  const T_CONFIRMAR = 'Confirmar';
  const T_CANCELAR = 'Cancelar';
  const T_NO_DISPONIBLE = 'No Disponible';
  const T_EXITO = 'Éxito';
  const T_ERROR = 'Error';
  const T_ABRIR_ENLACE = 'Abrir Enlace';


  const [editedCaption, setEditedCaption] = useState(initialArgs?.caption || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedCaption(initialArgs.caption || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      ...initialArgs!, // Mantener facebook_page_id, media_url, image_base64, is_video originales
      caption: editedCaption, // Solo modificar el caption
    };
    onConfirm(modifiedArgs);
  };

  const statusIcon = actionDetails.status === 'success' ? (
    <CheckCircle size={18} className={styles.successIcon} />
  ) : actionDetails.status === 'error' ? (
    <ErrorCircle size={18} className={styles.errorIcon} />
  ) : null;


  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalContent} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={T_CERRAR_MODAL}>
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
              src={INSTAGRAM_ICON_PATH} 
              alt="Icono de Instagram" 
              width={48} // 👈 Aumentado a 48px
              height={48} // 👈 Aumentado a 48px
              className={styles.headerIcon}
              style={{ marginBottom: '0.5rem' }} // Separación sutil
          />
          <h2 className={styles.modalTitle}>{T_TITULO}</h2>
        </div>

        {/* ELIMINACIÓN: Se elimina la descripción del modal (instagramPostModal.description) */}

        <div className={styles.formSection}>
          {/* Sección de previsualización de medios */}
          {(initialArgs?.image_base64 || initialArgs?.media_url) && (
            <div className={styles.mediaPreview}>
              {initialArgs.image_base64 && (
                <img
                  src={initialArgs.image_base64}
                  alt="Previsualización de Contenido"
                  className={styles.previewImage}
                />
              )}
              {initialArgs.media_url && !initialArgs.image_base64 && (
                <p className={styles.detailItem}>
                  {initialArgs.is_video ? (
                    <VideoIcon size={16} className={styles.detailIcon} />
                  ) : (
                    <ImageIcon size={16} className={styles.detailIcon} />
                  )}
                  <strong>{T_MEDIA_URL_LABEL}:</strong> {initialArgs.media_url}
                </p>
              )}
            </div>
          )}

          {/* CAMPO EDITABLE: Descripción (Caption) del post */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <FileText size={16} /> {T_CAPTION_LABEL}
            </span>
            <textarea
              value={editedCaption}
              onChange={(e) => setEditedCaption(e.target.value)}
              rows={4} /* Ajustar filas para caption */
              className={styles.inputField}
            />
          </label>

          {/* Detalles originales (colapsables con textos traducidos) */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {T_VER_DETALLES}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}>
                <strong>{T_CAPTION_ORIGINAL}:</strong>{' '}
                {initialArgs?.caption || T_NO_DISPONIBLE}
              </p>
              <p className={styles.detailItem}>
                <strong>{T_FACEBOOK_PAGE_ID}:</strong>{' '}
                {initialArgs?.facebook_page_id || T_NO_DISPONIBLE}
              </p>
              {initialArgs?.media_url && (
                <p className={styles.detailItem}>
                  {initialArgs.is_video ? (
                    <VideoIcon size={16} className={styles.detailIcon} />
                  ) : (
                    <ImageIcon size={16} className={styles.detailIcon} />
                  )}
                  <strong>{T_MEDIA_URL_LABEL}:</strong> {initialArgs.media_url}
                </p>
              )}
              {actionDetails.media_id && (
                <p className={styles.detailItem}>
                  <strong>{T_MEDIA_ID}:</strong> {actionDetails.media_id}
                </p>
              )}
              {actionDetails.status && (
                <p className={styles.detailItem}>
                  {statusIcon}
                  <strong>{T_ESTADO}:</strong>{' '}
                  {actionDetails.status === 'success' ? T_EXITO : T_ERROR}
                </p>
              )}
              {actionDetails.message && (
                <p className={styles.detailItem}>
                  <strong>{T_MENSAJE}:</strong> {actionDetails.message}
                </p>
              )}
              {actionDetails.post_url && (
                <p className={styles.detailItem}>
                  <LinkIcon size={16} className={styles.detailIcon} />
                  <strong>{T_VER_POST}:</strong>{' '}
                  <a
                    href={actionDetails.post_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.actionLink}
                  >
                    {T_ABRIR_ENLACE}
                  </a>
                </p>
              )}
            </div>
          </details>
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
            {T_CONFIRMAR}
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
            {T_CANCELAR}
          </button>
        </div>
      </div>
    </div>
  );
}