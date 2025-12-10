'use client';

import React, { useState, useEffect, useRef } from 'react';
import Image from 'next/image'; // 👈 Importamos el componente Image
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import {
    AtSign, // Para 'To'
    Mail, // Para 'Subject'
    Edit3, // Para 'Body'
    Copy, // Para 'CC'
    EyeOff, // Para 'BCC'
    Paperclip, // Para adjuntos
    Info, // Para detalles originales
    XCircle, // Para botón de cerrar
    ChevronDown, // Para detalles colapsables
    CheckCircle, // Para éxito
    XCircle as ErrorCircle, // Para error
    FileText, // Para extracto de cuerpo
} from 'lucide-react';
import styles from '@/styles/modals/CalendarEventModal.module.css'; // Importa el CSS Module

interface ActionDetails {
    message_id?: string; // ID del mensaje enviado
    to: string[];
    subject: string;
    body?: string; // El cuerpo completo o un fragmento si tu API lo devuelve
}

interface InitialArgs {
    to: string[];
    subject: string;
    body: string;
    cc?: string[];
    bcc?: string[];
    attachments?: Array<{ filename: string; content: string }>;
}

interface SendGmailEmailModalProps {
    isOpen: boolean;
    onConfirm: (modifiedArgs: InitialArgs) => void;
    onCancel: () => void;
    actionDetails: ActionDetails;
    initialArgs?: InitialArgs;
}

// 📌 Ruta estática de la imagen de Gmail
const GMAIL_ICON_PATH = '/logos/gmail.png'; 

export default function SendGmailEmailModal({
    isOpen,
    onConfirm,
    onCancel,
    actionDetails,
    initialArgs,
}: SendGmailEmailModalProps) {
    const modalRef = useRef<HTMLDivElement>(null);

    if (!isOpen) return null;

    const { darkMode } = useDarkMode();
    const { t } = useLanguage();

    // === REPLICACIÓN DE VARIABLES DE ESTILO ===
    const textColor = darkMode ? '#ffffff' : '#222222';
    const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
    // ==========================================

    // Traducciones fijas para el componente:
    const T_TITULO = 'Enviar Correo Electrónico';
    const T_CERRAR_MODAL = 'Cerrar Modal';
    const T_DESTINATARIO = 'Destinatario';
    const T_ASUNTO = 'Asunto';
    const T_CUERPO = 'Cuerpo del Mensaje';
    const T_CC = 'Copia (CC)';
    const T_BCC = 'Copia Oculta (BCC)';
    const T_ADJUNTOS = 'Archivos Adjuntos';
    const T_VER_DETALLES = 'Ver Detalles Originales';
    const T_DESTINATARIO_ORIGINAL = 'Destinatario(s) Originales';
    const T_ASUNTO_ORIGINAL = 'Asunto Original';
    const T_EXTRACTO_CUERPO_ORIGINAL = 'Extracto del Cuerpo Original';
    const T_ID_MENSAJE = 'ID del Mensaje';
    const T_CONFIRMAR = 'Confirmar';
    const T_CANCELAR = 'Cancelar';
    const T_NO_DISPONIBLE = 'No Disponible';


    const [editedTo, setEditedTo] = useState(initialArgs?.to?.join(', ') || '');
    const [editedSubject, setEditedSubject] = useState(initialArgs?.subject || '');
    const [editedBody, setEditedBody] = useState(initialArgs?.body || '');
    const [editedCc, setEditedCc] = useState(initialArgs?.cc?.join(', ') || '');
    const [editedBcc, setEditedBcc] = useState(initialArgs?.bcc?.join(', ') || '');

    useEffect(() => {
        if (initialArgs) {
            setEditedTo(initialArgs.to?.join(', ') || '');
            setEditedSubject(initialArgs.subject || '');
            setEditedBody(initialArgs.body || '');
            setEditedCc(initialArgs.cc?.join(', ') || '');
            setEditedBcc(initialArgs.bcc?.join(', ') || '');
        }
    }, [initialArgs]);

    const handleConfirm = () => {
        const modifiedArgs: InitialArgs = {
            to: editedTo.split(',').map((s) => s.trim()).filter((s) => s.length > 0),
            subject: editedSubject,
            body: editedBody,
            cc: editedCc.split(',').map((s) => s.trim()).filter((s) => s.length > 0),
            bcc: editedBcc.split(',').map((s) => s.trim()).filter((s) => s.length > 0),
            attachments: initialArgs?.attachments,
        };
        onConfirm(modifiedArgs);
    };

    const statusIcon = actionDetails.message_id ? (
        <CheckCircle size={18} className={styles.successIcon} />
    ) : (
        <Info size={18} className={styles.detailIcon} />
    );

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
                        src={GMAIL_ICON_PATH} 
                        alt="Icono de Gmail" 
                        width={48} // 👈 Aumentado a 48px
                        height={48} // 👈 Aumentado a 48px
                        className={styles.headerIcon}
                        style={{ marginBottom: '0.5rem', objectFit: 'contain' }} // <--- AÑADIDO: 'objectFit: "contain"' para asegurar que no se estire
                    />
                    <h2 className={styles.modalTitle}>{T_TITULO}</h2>
                </div>

                {/* ELIMINACIÓN: Se eliminó el párrafo de descripción (sendGmailEmailModal.description) */}

                <div className={styles.formSection}>
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}>
                            <AtSign size={16} /> {T_DESTINATARIO}
                        </span>
                        <input
                            type="text"
                            value={editedTo}
                            onChange={(e) => setEditedTo(e.target.value)}
                            className={styles.inputField}
                            placeholder="recipient@example.com"
                        />
                    </label>

                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}>
                            <Mail size={16} /> {T_ASUNTO}
                        </span>
                        <input
                            type="text"
                            value={editedSubject}
                            onChange={(e) => setEditedSubject(e.target.value)}
                            className={styles.inputField}
                        />
                    </label>

                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}>
                            <Edit3 size={16} /> {T_CUERPO}
                        </span>
                        <textarea
                            value={editedBody}
                            onChange={(e) => setEditedBody(e.target.value)}
                            rows={8}
                            className={styles.inputField}
                        />
                    </label>

                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}>
                            <Copy size={16} /> {T_CC}
                        </span>
                        <input
                            type="text"
                            value={editedCc}
                            onChange={(e) => setEditedCc(e.target.value)}
                            placeholder="opcional@ejemplo.com"
                            className={styles.inputField}
                        />
                    </label>

                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}>
                            <EyeOff size={16} /> {T_BCC}
                        </span>
                        <input
                            type="text"
                            value={editedBcc}
                            onChange={(e) => setEditedBcc(e.target.value)}
                            placeholder="opcional@ejemplo.com"
                            className={styles.inputField}
                        />
                    </label>

                    {initialArgs?.attachments && initialArgs.attachments.length > 0 && (
                        <div className={styles.attachmentsSection}>
                            <p className={styles.detailItem}>
                                <Paperclip size={16} className={styles.detailIcon} />
                                <strong>{T_ADJUNTOS}:</strong>
                            </p>
                            <ul className={styles.attachmentsList}>
                                {initialArgs.attachments.map((att, index) => (
                                    <li key={index} className={styles.attachmentItem}>
                                        {att.filename}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {/* Detalles originales (traducido) */}
                    <details className={styles.originalDetails}>
                        <summary className={styles.originalDetailsSummary}>
                            <Info size={18} /> {T_VER_DETALLES}
                            <ChevronDown size={18} className={styles.summaryChevron} />
                        </summary>
                        <div className={styles.originalDetailsContent}>
                            <p className={styles.detailItem}>
                                <strong>{T_DESTINATARIO_ORIGINAL}:</strong>{' '}
                                {actionDetails.to && actionDetails.to.length > 0 ? actionDetails.to.join(', ') : T_NO_DISPONIBLE}
                            </p>
                            <p className={styles.detailItem}>
                                <strong>{T_ASUNTO_ORIGINAL}:</strong>{' '}
                                {actionDetails.subject || T_NO_DISPONIBLE}
                            </p>
                            {actionDetails.body && (
                                <p className={styles.detailItem}>
                                    <FileText size={16} className={styles.detailIcon} />
                                    <strong>{T_EXTRACTO_CUERPO_ORIGINAL}:</strong>{' '}
                                    {actionDetails.body.substring(0, 150)}
                                    {actionDetails.body.length > 150 ? '...' : ''}
                                </p>
                            )}
                            {actionDetails.message_id && (
                                <p className={styles.detailItem}>
                                    {statusIcon}
                                    <strong>{T_ID_MENSAJE}:</strong> {actionDetails.message_id}
                                </p>
                            )}
                        </div>
                    </details>
                </div>

                {/* Sección de acciones del modal (botones traducidos) */}
                <div 
                    style={{ 
                        display: 'flex', 
                        flexDirection: 'column', // Apilados verticalmente
                        justifyContent: 'center', 
                        gap: '1rem', // Espacio de 1rem entre botones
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
                        {T_CONFIRMAR}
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
                        {T_CANCELAR}
                    </button>
                </div>
            </div>
        </div>
    );
}