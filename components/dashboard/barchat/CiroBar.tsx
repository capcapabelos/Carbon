'use client';

import { useState, useRef } from 'react';
import { Send, Plus, Paperclip, XCircle, Image as ImageIcon, Sparkles, Square } from 'lucide-react';
import Image from 'next/image';
import DriveLogo from '@/public/logos/drive.png';
import { useDarkMode } from '@/context/DarkModeContext';
import { motion, AnimatePresence } from 'framer-motion';

interface CiroBarProps {
    onSendMessage: (inputValue: string, attachedFiles: File[]) => Promise<void>;
    onCancelResponse: () => void;
    loading: boolean;
    streamingAssistantText: string | null;
    showActionModal: boolean;
    regeneratingMessage: { id: number; content: string } | null;
    isMobile: boolean;
    darkMode: boolean;
    t: (key: string) => string;
    hasSentFirstMessage: boolean;
}

const CiroBar: React.FC<CiroBarProps> = ({
    onSendMessage,
    onCancelResponse,
    loading,
    streamingAssistantText,
    showActionModal,
    regeneratingMessage,
    isMobile,
    darkMode,
    t,
    hasSentFirstMessage,
}) => {
    const [inputValue, setInputValue] = useState<string>('');
    const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
    const [attachedFilePreviews, setAttachedFilePreviews] = useState<string[]>([]);
    const [showAttachModal, setShowAttachModal] = useState(false);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const primaryColor = '#3B82F6';
    const ciroGradient = 'linear-gradient(135deg, #3B82F6, #60A5FA)';
    const textColor = darkMode ? '#E0E0E0' : '#374151';
    const borderColor = darkMode ? '#333333' : '#D1D5DB';
    const modalBg = darkMode ? '#2d3748' : '#fff';
    const modalBorder = darkMode ? '#4a5568' : '#e2e8f0';

    const handleFormSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmedValue = inputValue.trim();
        if (!trimmedValue && attachedFiles.length === 0) return;
        
        await onSendMessage(trimmedValue, attachedFiles);
        setInputValue('');
        setAttachedFiles([]);
        setAttachedFilePreviews([]);
        if (inputRef.current) {
            inputRef.current.style.height = 'auto';
        }
    };
    
    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (!loading && !streamingAssistantText && !regeneratingMessage) {
                handleFormSubmit(e as any);
            }
        }
    };

    const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files || []);
        let newFiles = [...attachedFiles];
        
        for (const file of files) {
            if (newFiles.length >= 3) {
                alert(t('ciroPage.maxFilesWarning') || 'You can only attach up to 3 files.');
                break;
            }
            newFiles.push(file);
        }
        setAttachedFiles(newFiles);
        setAttachedFilePreviews(newFiles.map(file => file.type.startsWith('image/') ? URL.createObjectURL(file) : ''));
        
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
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

    const handleRemoveFile = (indexToRemove: number) => {
        setAttachedFiles(prev => prev.filter((_, index) => index !== indexToRemove));
        setAttachedFilePreviews(prev => prev.filter((_, index) => index !== indexToRemove));
    };

    const handleInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
        const target = e.target as HTMLTextAreaElement;
        setInputValue(target.value);
        target.style.height = 'auto';
        target.style.height = `${target.scrollHeight}px`;
    };
    
    return (
        <motion.div
            initial={{ y: 0 }}
            animate={{
                y: hasSentFirstMessage ? 0 : (isMobile ? -250 : -200),
            }}
            transition={{ type: "spring", stiffness: 100, damping: 20 }}
            style={{
                flexShrink: 0, 
                padding: '1rem 0', 
                display: 'flex', 
                flexDirection: 'column', 
                alignItems: 'center', 
                width: '100%', 
                position: 'relative',
                marginTop: 'auto',
                zIndex: 10,
            }}
        >
            <form onSubmit={handleFormSubmit} style={{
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
                    {/* Contenedor con animación para los archivos adjuntos */}
                    <AnimatePresence>
                        {attachedFiles.length > 0 && (
                            <motion.div
                                initial={{ opacity: 0, height: 0, paddingBottom: 0 }}
                                animate={{ opacity: 1, height: 'auto', paddingBottom: '0.5rem' }}
                                exit={{ opacity: 0, height: 0, paddingBottom: 0 }}
                                transition={{ duration: 0.3 }}
                                style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', paddingLeft: '0.5rem', overflow: 'hidden' }}
                            >
                                {attachedFiles.map((file, index) => (
                                    <motion.div 
                                        key={file.name + index}
                                        initial={{ opacity: 0, scale: 0.8 }}
                                        animate={{ opacity: 1, scale: 1 }}
                                        exit={{ opacity: 0, scale: 0.8 }}
                                        transition={{ duration: 0.2 }}
                                        style={{ 
                                            display: 'flex', 
                                            alignItems: 'center', 
                                            padding: '0.4rem 0.6rem', 
                                            gap: '0.5rem', 
                                            backgroundColor: darkMode ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.03)', 
                                            border: `1px solid ${modalBorder}`, 
                                            borderRadius: '0.5rem', 
                                            maxWidth: '100%', 
                                            boxShadow: '0 2px 8px rgba(0,0,0,0.1)', 
                                            position: 'relative'
                                        }}
                                    >
                                        {file.type.startsWith('image/') && attachedFilePreviews[index] ? (
                                            <img src={attachedFilePreviews[index]} alt="Preview" style={{ width: '24px', height: '24px', objectFit: 'cover', borderRadius: '0.25rem', flexShrink: 0 }} />
                                        ) : (
                                            <Paperclip size={18} style={{ flexShrink: 0, color: primaryColor }} />
                                        )}
                                        <span style={{ flexGrow: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: '0.8rem' }}>{file.name}</span>
                                        <button type="button" onClick={() => handleRemoveFile(index)} style={{ background: 'none', border: 'none', color: textColor, cursor: 'pointer', padding: '0.1rem', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '50%', flexShrink: 0 }} title={t('ciroPage.removeAttachment')}>
                                            <XCircle size={14} />
                                        </button>
                                    </motion.div>
                                ))}
                            </motion.div>
                        )}
                    </AnimatePresence>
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
                                ref={inputRef}
                                name="msg"
                                placeholder=""
                                value={inputValue}
                                onChange={(e) => setInputValue(e.target.value)}
                                onInput={handleInput}
                                onKeyDown={handleKeyDown}
                                disabled={loading || !!showActionModal || !!regeneratingMessage}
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
                            />
                        </div>
                        <button
                            type="submit"
                            disabled={loading || !!showActionModal || !!regeneratingMessage || (!inputValue.trim() && attachedFiles.length === 0)}
                            onClick={e => {
                                if (loading || streamingAssistantText !== null || regeneratingMessage) {
                                    e.preventDefault();
                                    onCancelResponse();
                                }
                            }}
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
                                cursor: (loading || !!showActionModal || !!regeneratingMessage || (!inputValue.trim() && attachedFiles.length === 0)) ? 'not-allowed' : 'pointer',
                                boxShadow: '0 4px 15px rgba(0,0,0,0.2)',
                                transition: 'all 0.2s ease',
                                flexShrink: 0,
                                marginBottom: '0.2rem'
                            }}
                            onMouseEnter={e => { if (!showActionModal && !regeneratingMessage && (inputValue.trim() || attachedFiles.length > 0)) e.currentTarget.style.transform = 'scale(1.05)'; }}
                            onMouseLeave={e => { if (!showActionModal && !regeneratingMessage && (inputValue.trim() || attachedFiles.length > 0)) e.currentTarget.style.transform = 'scale(1)'; }}
                            onMouseDown={e => { if (!showActionModal && !regeneratingMessage && (inputValue.trim() || attachedFiles.length > 0)) e.currentTarget.style.transform = 'scale(0.95)'; }}
                            onMouseUp={e => { if (!showActionModal && !regeneratingMessage && (inputValue.trim() || attachedFiles.length > 0)) e.currentTarget.style.transform = 'scale(1.05)'; }}
                        >
                            {loading || streamingAssistantText !== null || regeneratingMessage ? (<Square size={22} fill="white" strokeWidth={0} />) : (<Send size={22} />)}
                        </button>
                    </div>
                </div>
            </form>
            {showAttachModal && (
                <div style={{ position: 'absolute', bottom: 'calc(100% - 10px)', left: isMobile ? '2.5%' : '15%', transform: isMobile ? 'none' : 'translateX(0)', backgroundColor: modalBg, border: `1px solid ${modalBorder}`, borderRadius: '1.5rem', boxShadow: '0 4px 15px rgba(0,0,0,0.2)', padding: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem', zIndex: 101, minWidth: '160px', animation: 'fadeInUp 0.3s forwards' }}>
                    <style>{`@keyframes fadeInUp { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }`}</style>
                    <button onClick={() => handleAttachFile('image')} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.6rem 0.8rem', borderRadius: '1rem', border: 'none', background: 'none', color: textColor, fontSize: '0.95rem', cursor: 'pointer', transition: 'background-color 0.2s ease' }} onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'} onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}>
                        <ImageIcon size={20} /> {t('Insertar imagen')}
                    </button>
                    <button onClick={() => handleAttachFile('drive')} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.6rem 0.8rem', borderRadius: '1rem', border: 'none', background: 'none', color: textColor, fontSize: '0.95rem', cursor: 'pointer', transition: 'background-color 0.2s ease' }} onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'} onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}>
                        <Image src={DriveLogo} alt="Google Drive Logo" style={{ display: 'block', maxWidth: '20px', height: 'auto' }} /> {t('Añadir desde Drive')}
                    </button>
                    <button onClick={() => handleAttachFile('web')} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.6rem 0.8rem', borderRadius: '1rem', border: 'none', background: 'none', color: textColor, fontSize: '0.95rem', cursor: 'pointer', transition: 'background-color 0.2s ease' }} onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'} onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}>
                        <Sparkles size={20} /> {t('Búsqueda por internet')}
                    </button>
                    <button onClick={() => handleAttachFile('generate')} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.6rem 0.8rem', borderRadius: '1rem', border: 'none', background: 'none', color: textColor, fontSize: '0.95rem', cursor: 'pointer', transition: 'background-color 0.2s ease' }} onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'} onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}>
                        <ImageIcon size={20} /> {t('Generar Imagen')}
                    </button>
                </div>
            )}
        </motion.div>
    );
};

export default CiroBar;