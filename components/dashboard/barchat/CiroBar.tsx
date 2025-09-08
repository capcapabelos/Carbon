'use client';

import { useState, useRef, useEffect } from 'react';
import { Send, Sparkles, Plus, Square, XCircle, Paperclip, Image as ImageIcon } from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import { motion, AnimatePresence } from 'framer-motion';
import ImageNext from 'next/image';
import DriveLogo from '@/public/logos/drive.png';
import type { ActionModalState, ChatMessage, Role, ContentPart } from '@/lib/ai/types';

interface ChatMessageWithFile extends ChatMessage {
    fileAttachments?: {
        name: string;
        type: string;
        previewUrl?: string;
    }[];
    isEphemeral?: boolean;
    userFeedback?: 'like' | 'dislike' | null;
    originalContent?: string;
}

interface CiroBarchatProps {
    isInputCentered: boolean;
    isMobile: boolean;
    showActionModal: ActionModalState | null; // El padre todavía gestiona este modal
    setShowActionModal: React.Dispatch<React.SetStateAction<ActionModalState | null>>; // Y su setter
    setMessages: React.Dispatch<React.SetStateAction<ChatMessageWithFile[]>>;
    messages: ChatMessageWithFile[]; // Necesario para la lógica de regeneración y últimos mensajes
    inputRef: React.RefObject<HTMLTextAreaElement>; // Referencia para el input (opcional, se puede manejar internamente si no se necesita acceso desde el padre)
    handleModalCloseAndAssistantResponse: (status: 'confirmed' | 'cancelled', modifiedArgs?: any, originalModalState?: ActionModalState) => Promise<void>;
}

export default function CiroBarchat({
    isInputCentered,
    isMobile,
    showActionModal,
    setShowActionModal,
    setMessages,
    messages, // Recibimos messages del padre para la funcionalidad de cancelar/regenerar
    inputRef: propInputRef, // Usamos un nombre diferente para evitar conflictos si usamos un ref interno
    handleModalCloseAndAssistantResponse,
}: CiroBarchatProps) {
    const { darkMode } = useDarkMode();
    const { t } = useLanguage();

    // -- ESTADOS INTERNOS DEL COMPONENTE DE LA BARRA DE CHAT --
    const [loading, setLoading] = useState(false);
    const [streamingAssistantText, setStreamingAssistantText] = useState<string | null>(null);
    const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
    const [attachedFilePreviews, setAttachedFilePreviews] = useState<string[]>([]);
    const [showAttachModal, setShowAttachModal] = useState(false);
    const [inputValue, setInputValue] = useState('');

    // -- REFERENCIAS INTERNAS --
    const fileInputRef = useRef<HTMLInputElement>(null);
    const abortControllerRef = useRef<AbortController | null>(null);
    const internalInputRef = useRef<HTMLTextAreaElement>(null); // Referencia interna para el textarea

    // Usar la ref pasada por props si existe, de lo contrario, usar la interna.
    const effectiveInputRef = propInputRef || internalInputRef;

    // -- ESTILOS --
    const borderColor = darkMode ? '#333333' : '#D1D5DB';
    const ciroGradient = 'linear-gradient(135deg, #3B82F6, #60A5FA)';
    const modalBg = darkMode ? '#2d3748' : '#fff';
    const modalBorder = darkMode ? '#4a5568' : '#e2e8f0';
    const textColor = darkMode ? '#E0E0E0' : '#374151';

    // -- FUNCIONES DE LÓGICA DE LA BARRA DE CHAT --

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setShowActionModal(null); // Es importante resetear el modal de acciones
        const value = effectiveInputRef.current?.value.trim();
        const trimmedValue = value || '';
        if (!trimmedValue && attachedFiles.length === 0) return;

        setLoading(true);
        setStreamingAssistantText(null);
        let accumulatedContent = '';
        const controller = new AbortController();
        abortControllerRef.current = controller;

        const filesToSendProcessed: { base64: string; name: string; type: string; }[] = [];
        const messageFileAttachments: { name: string; type: string; previewUrl?: string; }[] = [];

        if (attachedFiles.length > 0) {
            try {
                const fileReadingPromises = attachedFiles.map(file => {
                    return new Promise<{ base64: string; name: string; type: string; previewUrl?: string }>((resolve, reject) => {
                        const reader = new FileReader();
                        reader.onloadend = () => {
                            const base64Content = reader.result as string;
                            resolve({
                                base64: base64Content,
                                name: file.name,
                                type: file.type,
                                previewUrl: file.type.startsWith('image/') ? base64Content : undefined,
                            });
                        };
                        reader.onerror = reject;
                        reader.readAsDataURL(file);
                    });
                });
                const resolvedFiles = await Promise.all(fileReadingPromises);
                resolvedFiles.forEach(fileData => {
                    filesToSendProcessed.push({
                        base64: fileData.base64,
                        name: fileData.name,
                        type: fileData.type,
                    });
                    messageFileAttachments.push({
                        name: fileData.name,
                        type: fileData.type,
                        previewUrl: fileData.previewUrl,
                    });
                });
            } catch (err) {
                console.error("❌ Error leyendo los archivos adjuntos:", err);
                setLoading(false);
                return;
            }
        }

        const userMessage: ChatMessageWithFile = {
            role: 'user',
            content: trimmedValue,
            fileAttachments: messageFileAttachments.length > 0 ? messageFileAttachments : undefined,
        };
        setMessages(prev => [...prev, userMessage]); // Actualiza el estado de mensajes en el padre

        if (effectiveInputRef.current) {
            effectiveInputRef.current.value = '';
            effectiveInputRef.current.style.height = 'auto';
            effectiveInputRef.current.rows = 1;
        }
        setInputValue(''); // Limpiar también el estado de inputValue
        setAttachedFiles([]);
        setAttachedFilePreviews([]);

        try {
            const res = await fetch('/api/ciro', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ prompt: trimmedValue, files: filesToSendProcessed, history: messages.slice(-10) }), // Pasar historial para contexto
                signal: controller.signal,
            });

            if (!res.ok) {
                let errorData;
                try { errorData = await res.json(); } catch (e) { errorData = await res.text(); }
                throw new Error(`HTTP error! status: ${res.status}. Details: ${JSON.stringify(errorData)}`);
            }

            const contentType = res.headers.get('content-type');
            if (contentType && contentType.includes('application/json')) {
                const actionResponse: ActionModalState = await res.json();
                setShowActionModal(actionResponse); // Activa el modal en el padre
                setLoading(false);
                return;
            } else {
                const reader = res.body!.getReader();
                const decoder = new TextDecoder();
                const readStream = async () => {
                    try {
                        while (true) {
                            const { done, value } = await reader.read();
                            if (done) break;
                            const chunk = decoder.decode(value, { stream: true });
                            accumulatedContent += chunk;
                            setStreamingAssistantText(accumulatedContent);
                        }
                    } catch (readError: any) {
                        if (readError.name !== 'AbortError') throw readError;
                    }
                };
                await readStream();
                setMessages(prev => [...prev, { role: 'ciro' as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
            }
        } catch (error: any) {
            if (error.name === 'AbortError') {
                if (accumulatedContent.trim().length > 0) {
                    setMessages(prev => [...prev, { role: 'ciro' as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                } else {
                    setMessages(prev => [...prev, { role: 'ciro' as Role, content: t('Has pausado la respuesta'), isEphemeral: true, originalContent: t('Has pausado la respuesta') }]);
                }
            } else {
                console.error('❌ Error fetching stream:', error);
                setMessages(prev => {
                    const newMessages = [...prev];
                    const errorKey = accumulatedContent.trim() ? 'ciroPage.processErrorPartial' : 'ciroPage.contactError';
                    const errorText = accumulatedContent.trim() ? accumulatedContent + "\n\n" + t(errorKey) : t(errorKey);
                    newMessages.push({ role: 'ciro' as Role, content: errorText, originalContent: errorText });
                    return newMessages;
                });
            }
        } finally {
            setLoading(false);
            setStreamingAssistantText(null);
            setAttachedFiles([]);
            setAttachedFilePreviews([]);
            abortControllerRef.current = null;
        }
    };

    const handleCancelResponse = () => {
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            setLoading(false);
            setStreamingAssistantText(null);
        }
        const lastUserMessage = messages.findLast(m => m.role === 'user');
        if (lastUserMessage && effectiveInputRef.current) {
            const userQueryText = typeof lastUserMessage.content === 'string'
                ? lastUserMessage.content
                : lastUserMessage.content.map(part => (part as { text: string }).text).join(' ');
            setInputValue(userQueryText);
            effectiveInputRef.current.value = userQueryText;
            effectiveInputRef.current.style.height = 'auto';
            effectiveInputRef.current.style.height = `${effectiveInputRef.current.scrollHeight}px`;
            effectiveInputRef.current.focus();
        }
    };

    const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files || []);
        let newFiles = [...attachedFiles];
        let newPreviews = [...attachedFilePreviews];
        for (const file of files) {
            if (newFiles.length >= 3) {
                alert(t('ciroPage.maxFilesWarning') || 'You can only attach up to 3 files.');
                break;
            }
            newFiles.push(file);
            if (file.type.startsWith('image/')) {
                const reader = new FileReader();
                reader.onloadend = () => {
                    newPreviews.push(reader.result as string);
                    setAttachedFilePreviews([...newPreviews]);
                };
                reader.readAsDataURL(file);
            } else {
                newPreviews.push('');
            }
        }
        setAttachedFiles(newFiles);
    };

    const handleAttachFile = (fileType: 'image' | 'drive' | 'web' | 'generate') => {
        setShowAttachModal(false);
        if (fileInputRef.current) {
            fileInputRef.current.multiple = true;
            switch (fileType) {
                case 'image':
                    fileInputRef.current.accept = 'image/png, image/jpeg, image/gif, image/webp';
                    fileInputRef.current.click();
                    break;
                case 'drive':
                    alert('Función de "Añadir desde Drive" en desarrollo.');
                    break;
                case 'web':
                    alert('Función de "Búsqueda por internet" en desarrollo.');
                    break;
                case 'generate':
                    alert('Función de "Generar Imagen" en desarrollo.');
                    break;
            }
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (!loading && !streamingAssistantText) {
                handleSubmit(e as unknown as React.FormEvent);
            }
        }
    };

    // -- RENDERIZADO DEL COMPONENTE --
    return (
        <motion.div
            initial={{ y: 0 }}
            animate={{
                y: isInputCentered ? (isMobile ? -250 : -200) : 0,
            }}
            transition={{ type: "spring", stiffness: 100, damping: 20 }}
            style={{
                flexShrink: 0, padding: '1rem 0', display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%', position: 'relative',
                marginTop: 'auto',
                zIndex: 10,
            }}
        >
            <form onSubmit={handleSubmit} style={{
                display: 'flex',
                alignItems: 'center',
                width: isMobile ? '95%' : '60%',
                maxWidth: '800px',
                borderRadius: '2rem',
                border: `1px solid ${borderColor}`,
                boxShadow: '0 4px 15px rgba(0,0,0,0.1)',
                padding: '0.25rem',
                background: darkMode ? '#2d3748' : '#fff',
                justifyContent: 'space-between',
                gap: '0.5rem',
                boxSizing: 'border-box'
            }}>
                <input type="file" ref={fileInputRef} onChange={onFileChange} style={{ display: 'none' }} multiple />
                <div style={{ display: 'flex', flexDirection: 'column', flexGrow: 1, width: '100%' }}>
                    {attachedFiles.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.5rem', paddingLeft: '0.5rem' }}>
                            {attachedFiles.map((file, index) => (
                                <div key={`preview-${index}`} style={{ display: 'flex', alignItems: 'center', padding: '0.4rem 0.6rem', gap: '0.5rem', backgroundColor: darkMode ? '#2d3748' : '#fff', border: `1px solid ${modalBorder}`, borderRadius: '0.5rem', maxWidth: '100%', boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}>
                                    {file.type.startsWith('image/') && attachedFilePreviews[index] ? (<img src={attachedFilePreviews[index]} alt="Preview" style={{ width: '24px', height: '24px', objectFit: 'cover', borderRadius: '0.25rem', flexShrink: 0 }} />) : (<Paperclip size={18} style={{ flexShrink: 0, color: '#3B82F6' }} />)}
                                    <span style={{ flexGrow: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: '0.8rem' }}>{file.name}</span>
                                    <button type="button" onClick={() => { setAttachedFiles(prev => prev.filter((_, i) => i !== index)); setAttachedFilePreviews(prev => prev.filter((_, i) => i !== index)); }} style={{ background: 'none', border: 'none', color: textColor, cursor: 'pointer', padding: '0.1rem', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '50%', flexShrink: 0 }} title="Remove attachment">
                                        <XCircle size={14} />
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                    <div style={{ display: 'flex', alignItems: 'flex-end', width: '100%', padding: '0 0.5rem' }}>
                        <button type="button" onClick={() => setShowAttachModal(!showAttachModal)} style={{
                            background: 'none',
                            border: 'none',
                            color: textColor,
                            padding: '0.6rem',
                            borderRadius: '50%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            transition: 'background-color 0.2s ease',
                            flexShrink: 0,
                            marginBottom: '0.4rem'
                        }} onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'} onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}>
                            <Plus size={24} />
                        </button>
                        <div style={{ flex: 1, position: 'relative', display: 'flex', alignItems: 'center', gap: '0.5rem', margin: '0 0.5rem' }}>
                            {inputValue.trim().length === 0 && (
                                <span style={{ fontSize: '1rem', color: textColor, opacity: 0.7, position: 'absolute', left: '0', pointerEvents: 'none', paddingLeft: '0.5rem', transition: 'opacity 0.2s ease' }}>
                                    {t('Pregunta a Ciro')}
                                </span>
                            )}
                            <textarea
                                ref={effectiveInputRef}
                                name="msg"
                                placeholder=""
                                disabled={loading || !!showActionModal}
                                rows={1}
                                style={{
                                    width: '100%',
                                    flex: 1,
                                    padding: '0.8rem 0',
                                    borderRadius: '1.5rem',
                                    border: 'none',
                                    fontSize: '1rem',
                                    backgroundColor: 'transparent',
                                    color: textColor,
                                    outline: 'none',
                                    resize: 'none',
                                    minHeight: '2.4rem',
                                    maxHeight: '150px',
                                    overflowY: 'auto',
                                    scrollbarWidth: 'thin',
                                    scrollbarColor: `${darkMode ? '#4a5568' : '#cbd5e0'} transparent`,
                                    textAlign: 'left'
                                }}
                                onInput={(e) => {
                                    const target = e.target as HTMLTextAreaElement;
                                    setInputValue(target.value);
                                    target.style.height = 'auto';
                                    target.style.height = `${target.scrollHeight}px`;
                                }}
                                onKeyDown={handleKeyDown}
                            />
                        </div>
                        <button
                            type="button" // Cambiado a type="button" para evitar el envío doble
                            onClick={() => {
                                if (loading || streamingAssistantText !== null) {
                                    handleCancelResponse();
                                } else {
                                    handleSubmit({ preventDefault: () => {} } as React.FormEvent);
                                }
                            }}
                            disabled={!!showActionModal}
                            style={{
                                background: ciroGradient,
                                color: '#fff',
                                border: 'none',
                                padding: '0.8rem',
                                borderRadius: '50%',
                                width: '48px',
                                height: '48px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: !!showActionModal ? 'not-allowed' : 'pointer',
                                boxShadow: '0 4px 10px rgba(0,0,0,0.2)',
                                transition: 'all 0.2s ease',
                                flexShrink: 0,
                                marginBottom: '0.2rem'
                            }}
                            onMouseEnter={e => { if (!showActionModal) e.currentTarget.style.transform = 'scale(1.05)'; }}
                            onMouseLeave={e => { if (!showActionModal) e.currentTarget.style.transform = 'scale(1)'; }}
                            onMouseDown={e => { if (!showActionModal) e.currentTarget.style.transform = 'scale(0.95)'; }}
                            onMouseUp={e => { if (!showActionModal) e.currentTarget.style.transform = 'scale(1.05)'; }}
                        >
                            {loading || streamingAssistantText !== null ? (<Square size={22} fill="white" strokeWidth={0} />) : (<Send size={22} />)}
                        </button>
                    </div>
                </div>
            </form>
            {showAttachModal && (
                <div style={{ position: 'absolute', bottom: 'calc(100% - 10px)', left: isMobile ? '2.5%' : '15%', transform: isMobile ? 'none' : 'translateX(0)', backgroundColor: modalBg, border: `1px solid ${modalBorder}`, borderRadius: '1.5rem', boxShadow: '0 4px 15px rgba(0,0,0,0.2)', padding: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem', zIndex: 101, minWidth: '160px', animation: 'fadeInUp 0.3s forwards' }}>
                    <style>{`@keyframes fadeInUp { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }`}</style>
                    <button onClick={() => handleAttachFile('image')} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.6rem 0.8rem', borderRadius: '1rem', border: 'none', background: 'none', color: textColor, fontSize: '0.95rem', cursor: 'pointer', transition: 'background-color 0.2s ease' }} onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'} onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}>
                        <ImageIcon size={20} /> Insertar imagen
                    </button>
                    <button
                        onClick={() => handleAttachFile('drive')}
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.75rem',
                            padding: '0.6rem 0.8rem',
                            borderRadius: '1rem',
                            border: 'none',
                            background: 'none',
                            color: textColor,
                            fontSize: '0.95rem',
                            cursor: 'pointer',
                            transition: 'background-color 0.2s ease'
                        }}
                        onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}
                        onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
                    >
                        <ImageNext
                            src={DriveLogo}
                            alt="Google Drive Logo"
                            style={{
                                display: 'block',
                                maxWidth: '20px',
                                height: 'auto',
                            }}
                        /> Añadir desde Drive
                    </button>
                    <button onClick={() => handleAttachFile('web')} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.6rem 0.8rem', borderRadius: '1rem', border: 'none', background: 'none', color: textColor, fontSize: '0.95rem', cursor: 'pointer', transition: 'background-color 0.2s ease' }} onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'} onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}>
                        <Sparkles size={20} /> Búsqueda por internet
                    </button>
                    <button onClick={() => handleAttachFile('generate')} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.6rem 0.8rem', borderRadius: '1rem', border: 'none', background: 'none', color: textColor, fontSize: '0.95rem', cursor: 'pointer', transition: 'background-color 0.2s ease' }} onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'} onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}>
                        <ImageIcon size={20} /> Generar Imagen
                    </button>
                </div>
            )}
        </motion.div>
    );
}