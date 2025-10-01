'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { MessageSquare, Image as ImageIcon, Video, XCircle, Info, ChevronDown, PenTool, Upload, FileText } from 'lucide-react'; 
import styles from '@/styles/modals/CalendarEventModal.module.css';

interface ActionDetails {
    platform?: string;
    text?: string;
    mediaUrl?: string; // URL de la imagen/video adjunto
    postType?: string; // 'post', 'ad', 'reel', 'script'
    message?: string;
}

interface InitialArgs {
    platform: string;
    text: string;
    mediaUrl?: string; // Asumimos que initialArgs podría traer una URL existente
    postType?: string;
}

// Extend ModifiedToolArgs to include base64 for file uploads
interface ModifiedToolArgs {
    platform: string;
    text: string;
    media_url?: string; // Changed to media_url to match API expectation
    image_base64?: string; // New field for base64 image
    post_type?: string; // Changed to post_type
}

interface SocialMediaPostModalProps {
    isOpen: boolean;
    onConfirm: (modifiedArgs: ModifiedToolArgs) => void; 
    onCancel: () => void;
    actionDetails: ActionDetails;
    initialArgs?: InitialArgs;
    t: (key: string, options?: Record<string, any>) => string;
}

export default function SocialMediaPostModal({ isOpen, onConfirm, onCancel, actionDetails, initialArgs, t }: SocialMediaPostModalProps) {
    const modalRef = useRef<HTMLDivElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null); // Ref for file input

    if (!isOpen) return null;

    const { darkMode } = useDarkMode();

    // === REPLICACIÓN DE VARIABLES DE ESTILO ===
    const textColor = darkMode ? '#ffffff' : '#222222';
    const saveButtonColor = darkMode ? '#5C2D91' : '#1E88E5';
    // ==========================================

    // Traducciones fijas para el componente:
    const T_TITULO = 'Confirmar Publicación en Red Social';
    const T_CERRAR_MODAL = 'Cerrar Modal';
    const T_PLATAFORMA = 'Plataforma';
    const P_PLATAFORMA = 'Facebook, Instagram, X, TikTok';
    const T_TEXTO = 'Texto de la Publicación';
    const T_SUBIR_MEDIO = 'Subir Imagen/Video';
    const T_SELECCIONAR_ARCHIVO = 'Seleccionar archivo';
    const T_URL_MEDIO = 'URL de Imagen/Video (Si no subes archivo)';
    const P_URL_MEDIO = 'https://ejemplo.com/imagen.jpg';
    const T_TIPO_CONTENIDO = 'Tipo de Contenido';
    const P_TIPO_CONTENIDO = 'Post, Anuncio, Reel, Script';
    const T_VER_DETALLES = 'Ver detalles originales';
    const T_PLATAFORMA_ORIGINAL = 'Plataforma Original';
    const T_TEXTO_ORIGINAL = 'Texto Original';
    const T_MEDIO_ORIGINAL = 'Medio Original';
    const T_TIPO_POST_ORIGINAL = 'Tipo de Publicación Original';
    const T_MENSAJE = 'Mensaje';
    const T_CONFIRMAR = 'Confirmar';
    const T_CANCELAR = 'Cancelar';
    const T_NO_DISPONIBLE = 'No Disponible';
    const T_QUITAR = 'Quitar';


    const [editedPlatform, setEditedPlatform] = useState(initialArgs?.platform || '');
    const [editedText, setEditedText] = useState(initialArgs?.text || '');
    const [editedMediaUrl, setEditedMediaUrl] = useState(initialArgs?.mediaUrl || ''); 
    const [editedPostType, setEditedPostType] = useState(initialArgs?.postType || '');

    const [attachedFile, setAttachedFile] = useState<File | null>(null); 
    const [attachedFilePreview, setAttachedFilePreview] = useState<string | null>(null); 

    useEffect(() => {
        if (initialArgs) {
            setEditedPlatform(initialArgs.platform || '');
            setEditedText(initialArgs.text || '');
            setEditedMediaUrl(initialArgs.mediaUrl || ''); 
            setEditedPostType(initialArgs.postType || '');
        }
    }, [initialArgs]);

    // Handle file selection
    const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (file) {
            setAttachedFile(file);
            // Clear media URL if a file is attached
            setEditedMediaUrl('');

            if (file.type.startsWith('image/') || file.type.startsWith('video/')) {
                const reader = new FileReader();
                reader.onloadend = () => {
                    setAttachedFilePreview(reader.result as string); // For image/video preview
                };
                reader.readAsDataURL(file);
            } else {
                setAttachedFilePreview(file.name); // For other file types, just show name
            }
        } else {
            setAttachedFile(null);
            setAttachedFilePreview(null);
        }
    };

    // Trigger hidden file input click
    const triggerFileInput = () => {
        fileInputRef.current?.click();
    };
    
    // Handle file removal
    const handleRemoveFile = () => {
        setAttachedFile(null);
        setAttachedFilePreview(null);
        if (fileInputRef.current) {
            fileInputRef.current.value = ""; // Reset file input value
        }
    }


    const handleConfirm = async () => {
        let base64Media: string | undefined;
        if (attachedFile) {
            const reader = new FileReader();
            base64Media = await new Promise<string>((resolve, reject) => {
                reader.onloadend = () => resolve(reader.result as string);
                reader.onerror = reject;
                reader.readAsDataURL(attachedFile);
            });
        }

        const confirmedArgs: ModifiedToolArgs = {
            platform: editedPlatform.trim(),
            text: editedText.trim(),
            post_type: editedPostType.trim() || undefined,
        };

        // Prioritize base64 over mediaUrl if a file is attached
        if (base64Media) {
            confirmedArgs.image_base64 = base64Media;
            confirmedArgs.media_url = undefined; // Ensure media_url is clean if base64 is used
        } else if (editedMediaUrl.trim()) {
            confirmedArgs.media_url = editedMediaUrl.trim();
            confirmedArgs.image_base64 = undefined;
        }

        onConfirm(confirmedArgs);
    };

    return (
        <div className={styles.modalOverlay}>
            <div className={`${styles.modalContent} ${darkMode ? styles.darkMode : ''}`} ref={modalRef}>
                <button className={styles.closeButton} onClick={onCancel} aria-label={T_CERRAR_MODAL}>
                    <XCircle size={20} />
                </button>
                {/* MODIFICACIÓN: Centrar título y eliminar icono */}
                <div className={styles.modalHeader} style={{ justifyContent: 'center', textAlign: 'center' }}>
                    {/* ICONO ELIMINADO */}
                    <h2 className={styles.modalTitle}>{T_TITULO}</h2>
                </div>
                {/* ELIMINACIÓN: Se eliminó la descripción del modal */}
                
                <div className={styles.formSection}>
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}><MessageSquare size={16} /> {T_PLATAFORMA}</span>
                        <input type="text" value={editedPlatform} onChange={(e) => setEditedPlatform(e.target.value)} className={styles.inputField} placeholder={P_PLATAFORMA} />
                    </label>
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}><PenTool size={16} /> {T_TEXTO}</span>
                        <textarea value={editedText} onChange={(e) => setEditedText(e.target.value)} rows={5} className={styles.inputField} />
                    </label>

                    {/* Sección de carga de archivos (traducida) */}
                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}><Upload size={16} /> {T_SUBIR_MEDIO}</span>
                        <input
                            type="file"
                            ref={fileInputRef}
                            onChange={handleFileChange}
                            style={{ display: 'none' }}
                            accept="image/*,video/*" 
                        />
                        <button
                            type="button"
                            onClick={triggerFileInput}
                            className={`${styles.button} ${styles.cancelButton}`}
                            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', width: 'auto', padding: '0.6rem 1rem' }}
                        >
                            <Upload size={18} /> {attachedFile ? (attachedFile.name.length > 20 ? attachedFile.name.substring(0, 17) + '...' : attachedFile.name) : T_SELECCIONAR_ARCHIVO}
                        </button>
                        {attachedFilePreview && (
                            <div style={{ marginTop: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                {attachedFilePreview.startsWith('data:image') ? (
                                    <img src={attachedFilePreview} alt="Previsualización" style={{ maxWidth: '100px', maxHeight: '100px', borderRadius: '0.5rem', objectFit: 'contain' }} />
                                ) : attachedFilePreview.startsWith('data:video') ? (
                                    <video src={attachedFilePreview} controls style={{ maxWidth: '100px', maxHeight: '100px', borderRadius: '0.5rem', objectFit: 'contain' }} />
                                ) : (
                                    <FileText size={24} />
                                )}
                                <span style={{ fontSize: '0.85rem', color: darkMode ? '#a0a0a0' : '#6b7280' }}>
                                    {attachedFile ? attachedFile.name : ''}
                                </span>
                                <button
                                    type="button"
                                    onClick={handleRemoveFile}
                                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: darkMode ? '#a0a0a0' : '#6b7280' }}
                                    title={T_QUITAR}
                                >
                                    <XCircle size={16} />
                                </button>
                            </div>
                        )}
                        {/* URL de medios (traducida) */}
                        <span className={styles.labelTitle} style={{ marginTop: '1rem' }}><ImageIcon size={16} /> {T_URL_MEDIO}</span>
                        <input type="text" value={editedMediaUrl} onChange={(e) => setEditedMediaUrl(e.target.value)} className={styles.inputField} placeholder={P_URL_MEDIO} disabled={!!attachedFile} />
                    </label>
                    {/* Fin sección de carga de archivos */}


                    <label className={styles.formLabel}>
                        <span className={styles.labelTitle}><Video size={16} /> {T_TIPO_CONTENIDO}</span>
                        <input type="text" value={editedPostType} onChange={(e) => setEditedPostType(e.target.value)} className={styles.inputField} placeholder={P_TIPO_CONTENIDO} />
                    </label>
                    
                    {/* Detalles originales (traducidos) */}
                    <details className={styles.originalDetails}>
                        <summary className={styles.originalDetailsSummary}>
                            <Info size={18} /> {T_VER_DETALLES}
                            <ChevronDown size={18} className={styles.summaryChevron} />
                        </summary>
                        <div className={styles.originalDetailsContent}>
                            <p className={styles.detailItem}><strong>{T_PLATAFORMA_ORIGINAL}:</strong> {actionDetails.platform || T_NO_DISPONIBLE}</p>
                            <p className={styles.detailItem}><strong>{T_TEXTO_ORIGINAL}:</strong> {actionDetails.text || T_NO_DISPONIBLE}</p>
                            <p className={styles.detailItem}><strong>{T_MEDIO_ORIGINAL}:</strong> {actionDetails.mediaUrl || T_NO_DISPONIBLE}</p>
                            <p className={styles.detailItem}><strong>{T_TIPO_POST_ORIGINAL}:</strong> {actionDetails.postType || T_NO_DISPONIBLE}</p>
                            {actionDetails.message && <p className={styles.detailItem}><strong>{T_MENSAJE}:</strong> {actionDetails.message}</p>}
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