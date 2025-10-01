'use client';

import React, { useState, useEffect, useRef } from 'react';
import Image from 'next/image'; // 👈 Importamos el componente Image
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  FileText, // Para el contenido del texto
  Eye, // Para visibilidad
  Users, // Para visibilidad "Connections"
  Globe, // Para visibilidad "Public"
  Link as LinkIcon, // Para share_url
  Image as ImageIcon, // Para image_url / image_base64
  Info, // Para detalles generales
  XCircle, // Para botón de cerrar
  ChevronDown, // Para detalles colapsables
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css'; // Importa el CSS Module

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

// 📌 Ruta estática de la imagen de LinkedIn
const LINKEDIN_ICON_PATH = '/logos/linkedin.png'; 

export default function LinkedInPostModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: LinkedInPostModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // === REPLICACIÓN DE VARIABLES DE ESTILO ===
  const textColor = darkMode ? '#ffffff' : '#222222';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
  // ==========================================

  // Traducciones fijas para el componente:
  const T_TITULO = 'Publicar en LinkedIn';
  const T_CERRAR_MODAL = 'Cerrar Modal';
  const T_IMAGEN_URL_LABEL = 'URL de la Imagen';
  const T_URL_COMPARTIR_LABEL = 'URL a Compartir';
  const T_CONTENIDO_LABEL = 'Contenido del Post';
  const T_VISIBILIDAD_LABEL = 'Visibilidad';
  const T_VISIBILIDAD_PUBLICO = 'Público';
  const T_VISIBILIDAD_CONEXIONES = 'Conexiones';
  const T_VER_DETALLES = 'Ver Detalles Originales';
  const T_CONTENIDO_ORIGINAL = 'Contenido Original';
  const T_VISIBILIDAD_ORIGINAL = 'Visibilidad Original';
  const T_TARGET_URN = 'Destinatario (URN)';
  const T_POST_ID = 'ID de la Publicación';
  const T_ESTADO = 'Estado';
  const T_MENSAJE = 'Mensaje';
  const T_VER_POST = 'Ver Publicación';
  const T_CONFIRMAR = 'Confirmar';
  const T_CANCELAR = 'Cancelar';
  const T_NO_DISPONIBLE = 'No Disponible';
  const T_EXITO = 'Éxito';
  const T_ERROR = 'Error';
  const T_ABRIR_ENLACE = 'Abrir Enlace';


  const [editedTextContent, setEditedTextContent] = useState(initialArgs?.text_content || '');
  const [editedVisibility, setEditedVisibility] = useState(initialArgs?.visibility || 'PUBLIC');

  useEffect(() => {
    if (initialArgs) {
      setEditedTextContent(initialArgs.text_content || '');
      setEditedVisibility(initialArgs.visibility || 'PUBLIC');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      ...initialArgs!, // Mantener target_urn, share_url, image_url, image_base64 originales
      text_content: editedTextContent, // Modificar el texto
      visibility: editedVisibility, // Modificar la visibilidad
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

        {/* MODIFICACIÓN: Centrar título y usar logo de LinkedIn */}
        <div className={styles.modalHeader} style={{ justifyContent: 'center', textAlign: 'center' }}>
          {/* Contenedor con dimensiones explícitas y posición relativa para Image con 'fill' */}
          <div style={{ position: 'relative', width: '32px', height: '32px', marginRight: '0.5rem' }}>
             <Image 
                src={LINKEDIN_ICON_PATH} 
                alt="Icono de LinkedIn" 
                fill // Ocupa el 100% del contenedor padre
                style={{ objectFit: 'contain' }} // Mantiene proporciones sin estirar
                className={styles.headerIcon} 
                sizes="32px"
            />
          </div>
          <h2 className={styles.modalTitle}>{T_TITULO}</h2>
        </div>

        {/* ELIMINACIÓN: Se eliminó el párrafo de descripción */}
        
        <div className={styles.formSection}>
          {/* Sección de previsualización de medios/enlaces (Etiquetas traducidas) */}
          {(initialArgs?.image_base64 || initialArgs?.image_url || initialArgs?.share_url) && (
            <div className={styles.mediaPreview}>
              {initialArgs.image_base64 && (
                <img
                  src={initialArgs.image_base64}
                  alt="Previsualización de Contenido"
                  className={styles.previewImage}
                />
              )}
              {initialArgs.image_url && !initialArgs.image_base64 && (
                <p className={styles.detailItem}>
                  <ImageIcon size={16} className={styles.detailIcon} />
                  <strong>{T_IMAGEN_URL_LABEL}:</strong> {initialArgs.image_url}
                </p>
              )}
              {initialArgs.share_url && (
                <p className={styles.detailItem}>
                  <LinkIcon size={16} className={styles.detailIcon} />
                  <strong>{T_URL_COMPARTIR_LABEL}:</strong> {initialArgs.share_url}
                </p>
              )}
            </div>
          )}

          {/* CAMPO EDITABLE: Contenido de texto (Etiqueta traducida) */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <FileText size={16} /> {T_CONTENIDO_LABEL}
            </span>
            <textarea
              value={editedTextContent}
              onChange={(e) => setEditedTextContent(e.target.value)}
              rows={6} /* Más filas para el contenido del post */
              className={styles.inputField}
            />
          </label>

          {/* CAMPO EDITABLE: Visibilidad (Etiqueta y opciones traducidas) */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Eye size={16} /> {T_VISIBILIDAD_LABEL}
            </span>
            <select
              value={editedVisibility}
              onChange={(e) => setEditedVisibility(e.target.value as 'PUBLIC' | 'CONNECTIONS')}
              className={styles.selectField}
            >
              <option value="PUBLIC">
                {T_VISIBILIDAD_PUBLICO}
              </option>
              <option value="CONNECTIONS">
                {T_VISIBILIDAD_CONEXIONES}
              </option>
            </select>
          </label>

          {/* Detalles originales (colapsables con textos traducidos) */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {T_VER_DETALLES}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              <p className={styles.detailItem}>
                <strong>{T_CONTENIDO_ORIGINAL}:</strong>{' '}
                {initialArgs?.text_content || T_NO_DISPONIBLE}
              </p>
              <p className={styles.detailItem}>
                <strong>{T_VISIBILIDAD_ORIGINAL}:</strong>{' '}
                {initialArgs?.visibility ? (
                  <>
                    {initialArgs.visibility === 'PUBLIC' ? (
                      <Globe size={16} className={styles.detailIcon} />
                    ) : (
                      <Users size={16} className={styles.detailIcon} />
                    )}
                    {initialArgs.visibility === 'PUBLIC' ? T_VISIBILIDAD_PUBLICO : T_VISIBILIDAD_CONEXIONES}
                  </>
                ) : (
                  T_NO_DISPONIBLE
                )}
              </p>
              {initialArgs?.target_urn && (
                <p className={styles.detailItem}>
                  <strong>{T_TARGET_URN}:</strong> {initialArgs.target_urn}
                </p>
              )}
              {actionDetails.post_id && (
                <p className={styles.detailItem}>
                  <strong>{T_POST_ID}:</strong> {actionDetails.post_id}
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