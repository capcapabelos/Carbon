'use client';

import React, { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
    Heading1,
    FileText,
    Folder,
    Database,
    Key,
    Info,
    Link as LinkIcon,
    XCircle,
    ChevronDown,
    CheckCircle,
    XCircle as ErrorCircle,
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css';

interface ActionDetails {
    page_id?: string;
    page_title?: string;
    page_url?: string;
    status?: string;
    message?: string;
}

interface InitialArgs {
    title: string;
    content?: string | string[]; // ✅ CORRECCIÓN CLAVE: Permite string o array de strings
    parent_id?: string;
    is_database_item?: boolean;
    properties?: { [key: string]: any };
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

// ✅ FUNCIÓN DE UTILIDAD: Normaliza el contenido a un solo string para el <textarea> y la previsualización.
const contentToString = (content: string | string[] | undefined): string => {
    if (Array.isArray(content)) {
        // Unimos el array con dos saltos de línea para simular la separación de párrafos
        return content.join('\n\n');
    }
    return content || '';
}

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

    // ✅ CORRECCIÓN 2: Usar contentToString para inicializar editedContent
    const [editedTitle, setEditedTitle] = useState(initialArgs?.title || '');
    const [editedContent, setEditedContent] = useState(contentToString(initialArgs?.content));

    useEffect(() => {
        if (initialArgs) {
            setEditedTitle(initialArgs.title || '');
            // ✅ CORRECCIÓN 3: Usar contentToString en useEffect
            setEditedContent(contentToString(initialArgs.content));
        }
    }, [initialArgs]);

    const handleConfirm = () => {
        // ✅ CORRECCIÓN 4: Convertir la cadena editada de nuevo a un array de párrafos.
        // Usamos split por dos o más saltos de línea para preservar los párrafos.
        const paragraphs = editedContent
            .split(/\n\s*\n+/)
            .map(p => p.trim())
            .filter(p => p.length > 0);

        const modifiedArgs: InitialArgs = {
            ...initialArgs!,
            title: editedTitle,
            content: paragraphs, // Enviamos el array de strings al backend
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

    // Guardamos la versión string del contenido original para la vista previa
    const contentAsString = contentToString(initialArgs?.content);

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

                            {/* ✅ CORRECCIÓN 5: Usar contentAsString para el substring y la validación */}
                            {initialArgs?.content && (
                                <p className={styles.detailItem}>
                                    <FileText size={16} className={styles.detailIcon} />
                                    <strong>{T_EXTRACTO_CONTENIDO_ORIGINAL}:</strong>{' '}
                                    {contentAsString.substring(0, 150)}
                                    {contentAsString.length > 150 ? '...' : ''}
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
                                    <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontSize: '0.8rem', opacity: 0.8, margin: 0 }}>{JSON.stringify(initialArgs.properties, null, 2)}</pre>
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