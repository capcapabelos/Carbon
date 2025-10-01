'use client';

import React, { useState, useEffect, useRef } from 'react';
import Image from 'next/image'; // 👈 Se mantiene la importación de Image
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
  Heading1, // Para el título de la página
  FileText, // Para el contenido de la página
  Folder, // Para el parent_id (página o base de datos padre)
  Database, // Para is_database_item (si es un ítem de base de datos)
  Key, // Para propiedades de base de datos
  Info, // Para detalles generales
  Link as LinkIcon, // Para la URL de la página
  XCircle, // Para botón de cerrar
  ChevronDown, // Para detalles colapsables
  CheckCircle, // Para éxito
  XCircle as ErrorCircle, // Para error
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css'; // Importa el CSS Module

interface ActionDetails {
  page_id?: string;
  page_title?: string;
  page_url?: string; // URL de la página creada en Notion
  status?: string;
  message?: string;
}

interface InitialArgs {
  title: string;
  content?: string;
  parent_id?: string; // ID de la página o base de datos padre
  is_database_item?: boolean; // Si es un ítem de base de datos
  properties?: { [key: string]: any }; // Propiedades si es un ítem de base de datos
}

interface NotionPageModalProps {
  isOpen: boolean;
  onConfirm: (modifiedArgs: InitialArgs) => void;
  onCancel: () => void;
  actionDetails: ActionDetails;
  initialArgs?: InitialArgs;
}

// 📌 Ruta estática de la imagen de Notion
const NOTION_ICON_PATH = '/logos/notion.png'; 

export default function NotionPageModal({
  isOpen,
  onConfirm,
  onCancel,
  actionDetails,
  initialArgs,
}: NotionPageModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  // === REPLICACIÓN DE VARIABLES DE ESTILO ===
  const textColor = darkMode ? '#ffffff' : '#222222';
  const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
  // ==========================================

  // Traducciones fijas para el componente:
  const T_TITULO = 'Crear Página en Notion';
  const T_CERRAR_MODAL = 'Cerrar Modal';
  const T_TITULO_LABEL = 'Título de la Página';
  const T_CONTENIDO_LABEL = 'Contenido (Texto)';
  const T_VER_DETALLES = 'Ver Detalles Originales';
  const T_TITULO_ORIGINAL = 'Título Original';
  const T_EXTRACTO_CONTENIDO_ORIGINAL = 'Extracto del Contenido Original';
  const T_ID_PADRE = 'ID Padre (Página/Base de Datos)';
  const T_ES_ITEM_BD = '¿Es Ítem de Base de Datos?';
  const T_PROPIEDADES = 'Propiedades de Base de Datos';
  const T_ID_PAGINA = 'ID de la Página';
  const T_ESTADO = 'Estado';
  const T_MENSAJE = 'Mensaje';
  const T_VER_PAGINA = 'Ver Página en Notion';
  const T_CONFIRMAR = 'Confirmar';
  const T_CANCELAR = 'Cancelar';
  const T_NO_DISPONIBLE = 'No Disponible';
  const T_EXITO = 'Éxito';
  const T_ERROR = 'Error';
  const T_SI = 'Sí';
  const T_NO = 'No';
  const T_ABRIR_ENLACE = 'Abrir Enlace';


  const [editedTitle, setEditedTitle] = useState(initialArgs?.title || '');
  const [editedContent, setEditedContent] = useState(initialArgs?.content || '');

  useEffect(() => {
    if (initialArgs) {
      setEditedTitle(initialArgs.title || '');
      setEditedContent(initialArgs.content || '');
    }
  }, [initialArgs]);

  const handleConfirm = () => {
    const modifiedArgs: InitialArgs = {
      ...initialArgs!, 
      title: editedTitle,
      content: editedContent,
    };
    onConfirm(modifiedArgs);
  };

  const statusIcon = actionDetails.status === 'success' ? (
    <CheckCircle size={18} className={styles.successIcon} />
  ) : actionDetails.status === 'error' ? (
    <ErrorCircle size={18} className={styles.errorIcon} />
  ) : null;

  // Función de ayuda para la traducción de booleano
  const translateBoolean = (value: boolean | undefined) => {
      if (value === true) return T_SI;
      if (value === false) return T_NO;
      return T_NO_DISPONIBLE;
  };

  return (
    <div className={styles.modalOverlay}>
      <div className={styles.modalContent} ref={modalRef}>
        <button className={styles.closeButton} onClick={onCancel} aria-label={T_CERRAR_MODAL}>
          <XCircle size={20} />
        </button>

        {/* MODIFICACIÓN: Aumento del tamaño del icono a 48px */}
        <div className={styles.modalHeader} style={{ justifyContent: 'center', textAlign: 'center' }}>
          {/* Contenedor con dimensiones explícitas (48px) y posición relativa */}
          <div style={{ position: 'relative', width: '48px', height: '48px', marginRight: '0.75rem' }}> 
             <Image 
                src={NOTION_ICON_PATH} 
                alt="Icono de Notion" 
                fill // Ocupa el 100% del contenedor padre
                style={{ objectFit: 'contain' }} // CLAVE: Mantiene proporciones sin estirar
                className={styles.headerIcon} 
                sizes="48px" // Ajustar sizes
            />
          </div>
          <h2 className={styles.modalTitle}>{T_TITULO}</h2>
        </div>

        <div className={styles.formSection}>
          {/* CAMPO EDITABLE: Título traducido */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <Heading1 size={16} /> {T_TITULO_LABEL}
            </span>
            <input
              type="text"
              value={editedTitle}
              onChange={(e) => setEditedTitle(e.target.value)}
              className={styles.inputField}
            />
          </label>

          {/* CAMPO EDITABLE: Contenido traducido */}
          <label className={styles.formLabel}>
            <span className={styles.labelTitle}>
              <FileText size={16} /> {T_CONTENIDO_LABEL}
            </span>
            <textarea
              value={editedContent}
              onChange={(e) => setEditedContent(e.target.value)}
              rows={8} /* Más filas para el contenido de la página */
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
                <strong>{T_TITULO_ORIGINAL}:</strong>{' '}
                {initialArgs?.title || T_NO_DISPONIBLE}
              </p>
              {initialArgs?.content && (
                <p className={styles.detailItem}>
                  <FileText size={16} className={styles.detailIcon} />
                  <strong>{T_EXTRACTO_CONTENIDO_ORIGINAL}:</strong>{' '}
                  {initialArgs.content.substring(0, 150)}
                  {initialArgs.content.length > 150 ? '...' : ''}
                </p>
              )}
              {initialArgs?.parent_id && (
                <p className={styles.detailItem}>
                  <Folder size={16} className={styles.detailIcon} />
                  <strong>{T_ID_PADRE}:</strong> {initialArgs.parent_id}
                </p>
              )}
              {initialArgs?.is_database_item !== undefined && (
                <p className={styles.detailItem}>
                  <Database size={16} className={styles.detailIcon} />
                  <strong>{T_ES_ITEM_BD}:</strong>{' '}
                  {translateBoolean(initialArgs.is_database_item)}
                </p>
              )}
              {initialArgs?.properties && Object.keys(initialArgs.properties).length > 0 && (
                <p className={styles.detailItem}>
                  <Key size={16} className={styles.detailIcon} />
                  <strong>{T_PROPIEDADES}:</strong>{' '}
                  <pre style={{whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontSize: '0.8rem', opacity: 0.8, margin: 0}}>{JSON.stringify(initialArgs.properties, null, 2)}</pre>
                </p>
              )}

              {actionDetails.page_id && (
                <p className={styles.detailItem}>
                  <Info size={16} className={styles.detailIcon} />
                  <strong>{T_ID_PAGINA}:</strong> {actionDetails.page_id}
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