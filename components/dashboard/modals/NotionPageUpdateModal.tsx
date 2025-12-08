'use client';

import React, { useState, useEffect, useRef } from 'react';
import Image from 'next/image'; // 👈 Importamos el componente Image
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Notebook, // Para el título de la página
  FileText, // Para el contenido a actualizar
  Key, // Para propiedades actualizadas
  Info, // Para detalles generales
  Link as LinkIcon, // Para la URL de la página
  XCircle, // Para botón de cerrar
  ChevronDown, // Para detalles colapsables
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  page_id: string;
  page_title?: string;
  page_url?: string;
  status?: string;
  message?: string;
}

interface InitialArgs {
  page_id: string;
  properties?: { [key: string]: any }; // Propiedades que se intentaron actualizar
  new_content?: string; // Contenido que se intentó añadir o actualizar
}

interface NotionPageUpdateModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

// 📌 Ruta estática de la imagen de Notion
const NOTION_ICON_PATH = '/logos/notion.png'; 

export default function NotionPageUpdateModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: NotionPageUpdateModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // === REPLICACIÓN DE VARIABLES DE ESTILO ===
  const textColor = darkMode ? '#ffffff' : '#222222';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
  // ==========================================

  // Traducciones fijas para el componente:
  const T_TITULO = 'Actualizar Contenido';
  const T_CERRAR_MODAL = 'Cerrar Modal';
  const T_TITULO_PAGINA = ' Título de la Página';
  const T_ID_PAGINA = ' ID de la Página';
  const T_CONTENIDO_ACTUALIZAR = 'Contenido a Añadir/Actualizar';
  const T_VER_DETALLES = 'Ver Detalles Originales';
  const T_PROPIEDADES_ACTUALIZADAS = 'Propiedades a Actualizar';
  const T_EXTRACTO_CONTENIDO_ORIGINAL = 'Extracto del Contenido Original';
  const T_ESTADO = 'Estado';
  const T_MENSAJE = 'Mensaje';
  const T_VER_PAGINA = 'Ver Página en Notion';
  const T_CONFIRMAR = 'Confirmar';
  const T_CANCELAR = 'Cancelar';
  const T_NO_DISPONIBLE = 'No Disponible';
  const T_PAGINA_DESCONOCIDA = t('notionModals.unknownPage') || 'Página Desconocida';
  const T_EXITO = 'Éxito';
  const T_ERROR = 'Error';
  const T_ABRIR_ENLACE = 'Abrir Enlace';


  const [editedNewContent, setEditedNewContent] = useState(initialArgs?.new_content || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedNewContent(initialArgs.new_content || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      page_id: initialArgs?.page_id!, 
      properties: initialArgs?.properties, 
      new_content: editedNewContent, 
    };
    onConfirm(modifiedArgs);
  };

  const pageTitle = actionDetails.page_title || initialArgs?.page_id || T_PAGINA_DESCONOCIDA;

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
            src={NOTION_ICON_PATH}
            alt="Icono de Notion"
            width={48} // 👈 Aumentado a 48px
            height={48} // 👈 Aumentado a 48px
            className={styles.headerIcon}
            style={{ marginBottom: '0.5rem' }} // Separación sutil
          />
          <h2 className={styles.modalTitle}>{T_TITULO}</h2>
        </div>

        {/* ELIMINACIÓN: Se elimina la descripción del modal (notionPageUpdateModal.description) */}

        <div className={styles.formSection}>
          {/* Información de la página a actualizar (traducido) */}
          <p className={styles.detailItem}>
            <Notebook size={16} className={styles.detailIcon} />
            <strong>{T_TITULO_PAGINA}:</strong> {pageTitle}
          </p>
          <p className={styles.detailItem}>
            <Info size={16} className={styles.detailIcon} />
            <strong>{T_ID_PAGINA}:</strong> {actionDetails.page_id || T_NO_DISPONIBLE}
          </p>

          {/* CAMPO EDITABLE: Contenido a añadir/actualizar (traducido) */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <FileText size={16} /> {T_CONTENIDO_ACTUALIZAR}
            </span>
            <textarea
              value={editedNewContent}
              onChange={(e) => setEditedNewContent(e.target.value)}
              rows={8} 
              className={styles.inputField}
            />
          </label>

          {/* Detalles originales y propiedades (traducido) */}
          <details className={styles.originalDetails}>
            <summary className={styles.originalDetailsSummary}>
              <Info size={18} /> {T_VER_DETALLES}
              <ChevronDown size={18} className={styles.summaryChevron} />
            </summary>
            <div className={styles.originalDetailsContent}>
              {initialArgs?.properties && Object.keys(initialArgs.properties).length > 0 && (
                <p className={styles.detailItem}>
                  <Key size={16} className={styles.detailIcon} />
                  <strong>{T_PROPIEDADES_ACTUALIZADAS}:</strong>{' '}
                  <pre style={{whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontSize: '0.8rem', opacity: 0.8, margin: 0}}>{JSON.stringify(initialArgs.properties, null, 2)}</pre>
                </p>
              )}
              {initialArgs?.new_content && (
                <p className={styles.detailItem}>
                  <FileText size={16} className={styles.detailIcon} />
                  <strong>{T_EXTRACTO_CONTENIDO_ORIGINAL}:</strong>{' '}
                  {initialArgs.new_content.substring(0, 150)}
                  {initialArgs.new_content.length > 150 ? '...' : ''}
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
              {actionDetails.page_url && (
                <p className={styles.detailItem}>
                  <LinkIcon size={16} className={styles.detailIcon} />
                  <strong>{T_VER_PAGINA}:</strong>{' '}
                  <a
                    href={actionDetails.page_url}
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