// lib/ai/clients/ChatCiro.ts
import { useRef, useEffect } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { AnimatePresence, motion } from 'framer-motion';
import { User2, Paperclip } from 'lucide-react';
import ImageNext from 'next/image';
import MarkdownMessage from '@/components/dashboard/MarkdownMessage';
import FidgetSpinner from '@/components/dashboard/FidgetSpinner';
import MessageActions from '@/components/dashboard/MessageActions';
import CiroImage from '@/public/avatars/azulcortado.png';

import type { ChatMessage, Role } from '@/lib/ai/types';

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

interface ChatCiroProps {
    messages: ChatMessageWithFile[];
    streamingAssistantText: string | null;
    regeneratingMessage: { id: number; content: string } | null;
    loading: boolean;
    assistantName: string;
    isInputCentered: boolean;
    hasSentFirstMessage: boolean;
    isMobile: boolean;
    darkMode: boolean;
    ephemeralMessageColor: string;
    userBubbleBg: string;
    userBubbleText: string;
    assistantBubbleText: string;
    userIconColor: string;
    onRegenerate: (messageId: number, content: string) => void;
    onShare: (content: string) => void;
    onSendFeedback: (id: number, feedback: 'like' | 'dislike' | null) => void;
    onSaveToBrain: (text: string, messageIndex?: number) => Promise<void>;
    setSelectedImage: (url: string | null) => void;
    messageRefs: React.RefObject<HTMLDivElement>[];
    scrollRef: React.RefObject<HTMLDivElement | null>;
    primaryColor: string;
    t: (key: string) => string;
    // ⭐ Propiedad para la ID del usuario, necesaria para el localStorage
    userId: string;
    // ⭐ Propiedad para actualizar el estado de los mensajes en el componente padre
    setMessages: (messages: ChatMessageWithFile[]) => void;
}

export default function ChatCiro({
    messages,
    streamingAssistantText,
    regeneratingMessage,
    loading,
    assistantName,
    isInputCentered,
    hasSentFirstMessage,
    isMobile,
    darkMode,
    ephemeralMessageColor,
    userBubbleBg,
    userBubbleText,
    assistantBubbleText,
    userIconColor,
    onRegenerate,
    onShare,
    onSendFeedback,
    onSaveToBrain,
    setSelectedImage,
    messageRefs,
    scrollRef,
    primaryColor,
    t,
    userId,
    setMessages
}: ChatCiroProps) {

    // ⭐ NUEVO useEffect para la lógica de resumen y persistencia local.
    useEffect(() => {
        // Verificamos si la carga ha terminado y si hay una respuesta completa del asistente.
        if (!loading && streamingAssistantText && messages.length > 0) {
            const lastMessage = messages[messages.length - 1];

            // Solo procedemos si el último mensaje en la lista era del usuario y no un mensaje efímero del asistente
            if (lastMessage.role === 'user') {
                const assistantMessage = {
                    role: assistantName.toLowerCase() as Role,
                    content: streamingAssistantText,
                };

                // Realiza la llamada asíncrona a la API de resumen
                fetch('/api/summarize', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ textToSummarize: assistantMessage.content }),
                })
                .then(res => {
                    if (!res.ok) throw new Error('Error en la respuesta de la API de resumen.');
                    return res.json();
                })
                .then(data => {
                    const summary = data.summary;
                    const summaryMessage = {
                        role: assistantName.toLowerCase() as Role,
                        content: `**Resumen interno:** ${summary}`,
                        isEphemeral: true // Marcamos este mensaje como efímero para no mostrarlo al usuario
                    };

                    // Crea el historial actualizado con la respuesta del asistente y el resumen.
                    const updatedHistory = [...messages, assistantMessage, summaryMessage];

                    // Guarda el historial completo en el localStorage para la persistencia.
                    localStorage.setItem(`chatHistory_${userId}`, JSON.stringify(updatedHistory));

                    // Actualiza el estado de los mensajes en el componente padre.
                    setMessages(updatedHistory);
                })
                .catch(error => {
                    console.error('❌ Error al resumir la respuesta del asistente:', error);
                });
            }
        }
    }, [loading, streamingAssistantText, messages, assistantName, userId, setMessages]);


    // El resto del código de useEffect y la lógica de renderizado se mantienen igual...
    useEffect(() => {
        const scrollContainer = scrollRef.current;
        if (scrollContainer && !isInputCentered) {
            setTimeout(() => {
                scrollContainer.scrollTo({
                    top: scrollContainer.scrollHeight,
                    behavior: 'smooth',
                });
            }, 100);
        }
    }, [messages, isInputCentered]);

    const allMessagesToRender = [...messages];
    if (regeneratingMessage) {
        allMessagesToRender.push({ role: assistantName.toLowerCase() as Role, content: regeneratingMessage.content, isEphemeral: true });
    }

    // Identificar si el último mensaje del usuario solicita una imagen o una búsqueda
    const lastUserMessage = messages.length > 0 ? messages[messages.length - 1] : null;
    let isGeneratingImage = false;
    let isSearching = false;

    if (loading && lastUserMessage && lastUserMessage.role === 'user') {
        const content = lastUserMessage.content;
        let textContent = '';

        if (typeof content === 'string') {
            textContent = content;
        } else if (Array.isArray(content)) {
            const textPart = content.find(part => part.type === 'text');
            if (textPart && typeof textPart.text === 'string') {
                textContent = textPart.text;
            }
        }

        const lowerCaseContent = textContent.toLowerCase();
        isGeneratingImage = lowerCaseContent.includes('genera una imagen');
        isSearching = lowerCaseContent.startsWith('busca en internet');
    }

    // Estilos para el efecto cromado animado
    const chromeTextStyle = {
        background: 'linear-gradient(90deg, #555 0%, #aaa 20%, #555 40%, #888 60%, #555 80%, #aaa 100%)',
        backgroundSize: '200% auto',
        WebkitBackgroundClip: 'text',
        WebkitTextFillColor: 'transparent',
        animation: 'shine 2s linear infinite',
        display: 'inline-block',
    };

    const animationStyleTag = `
        @keyframes shine {
            to {
                background-position: -200% center;
            }
        }
    `;

    return (
        <div ref={scrollRef} style={{
            flex: 1,
            overflowY: 'auto',
            paddingRight: isMobile ? '0' : '1rem',
            paddingBottom: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '1rem',
            scrollbarWidth: 'thin',
            scrollbarColor: `${darkMode ? '#4A4A4A' : '#C4C4C4'} transparent`,
            justifyContent: isInputCentered ? 'flex-end' : 'flex-start',
            alignItems: 'flex-start',
            transition: 'justify-content 0.5s ease-in-out',
            opacity: isInputCentered && !hasSentFirstMessage ? 0 : 1,
            pointerEvents: isInputCentered && !hasSentFirstMessage ? 'none' : 'auto',
        }}>
            <style dangerouslySetInnerHTML={{ __html: animationStyleTag }} />

            {!isInputCentered && allMessagesToRender.map((msg, i) => (
                <div
                    key={`message-block-${i}`}
                    ref={messageRefs[i]}
                    style={{
                        display: 'flex',
                        flexDirection: msg.role === 'user' ? 'row-reverse' : 'row',
                        gap: '0.75rem',
                        width: '100%',
                        justifyContent: 'center',
                        alignItems: 'flex-start',
                    }}
                >
                    <div style={{ display: 'flex', flexDirection: msg.role === 'user' ? 'row-reverse' : 'row', gap: '0.75rem', maxWidth: '800px', width: '100%' }}>
                        {/* Icono del usuario */}
                        {msg.role === 'user' && (
                            <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                width: '2.5rem',
                                height: '2.5rem',
                                borderRadius: '50%',
                                background: 'transparent',
                                border: `1px solid ${userIconColor}`,
                                flexShrink: 0,
                            }}>
                                <User2 size={24} color={userIconColor} />
                            </div>
                        )}

                        {/* Icono del asistente */}
                        {msg.role !== 'user' && (
                            <div style={{
                                width: '2.25rem',
                                height: '2.25rem',
                                flexShrink: 0,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                alignSelf: 'flex-start',
                                position: 'relative'
                            }}>
                                <AnimatePresence>
                                    {loading && streamingAssistantText === null && i === messages.length && (
                                        <motion.div
                                            initial={{ opacity: 0, scale: 0.5 }}
                                            animate={{ opacity: 1, scale: 1 }}
                                            exit={{ opacity: 0, scale: 0.5 }}
                                            transition={{ duration: 0.3 }}
                                            style={{
                                                position: 'absolute',
                                                zIndex: 2,
                                                display: 'flex',
                                                justifyContent: 'center',
                                                alignItems: 'center'
                                            }}
                                        >
                                            <FidgetSpinner size={42} color={darkMode ? '#60A5FA' : '#3B82F6'} />
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                                <motion.div
                                    initial={{ scale: 1 }}
                                    animate={{ scale: (loading || streamingAssistantText) && i === messages.length ? 0.75 : 1 }}
                                    transition={{
                                        duration: 0.8,
                                        type: "spring",
                                        stiffness: 80,
                                        damping: 15
                                    }}
                                    style={{
                                        position: 'absolute',
                                        zIndex: 3
                                    }}
                                >
                                    <ImageNext src={CiroImage} alt="Ciro Icon" width={36} height={36} style={{ display: 'block', objectFit: 'contain', width: '100%', height: '100%' }} />
                                </motion.div>
                            </div>
                        )}

                        <div style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '0.5rem',
                            maxWidth: isMobile ? '90%' : '75%',
                            alignItems: msg.role === 'user' ? 'flex-end' : 'flex-start',
                            width: 'auto',
                        }}>
                            {msg.role === 'user' && msg.fileAttachments && msg.fileAttachments.length > 0 && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', alignSelf: 'flex-end', maxWidth: '250px', width: '100%' }}>
                                    {msg.fileAttachments.map((attachment, idx) => (
                                        <div key={`attachment-${i}-${idx}`} style={{
                                            borderRadius: '0.75rem',
                                            overflow: 'hidden',
                                            backgroundColor: attachment.type.startsWith('image/') ? 'transparent' : (darkMode ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.03)'),
                                            padding: attachment.type.startsWith('image/') ? '0' : '0.6rem 0.8rem',
                                            boxShadow: attachment.type.startsWith('image/') ? 'none' : '0 1px 4px rgba(0,0,0,0.1)',
                                            border: attachment.type.startsWith('image/') ? 'none' : (darkMode ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(0,0,0,0.08)'),
                                            cursor: attachment.type.startsWith('image/') ? 'pointer' : 'default',
                                            width: '100%',
                                            display: 'flex',
                                            justifyContent: 'flex-end',
                                            alignItems: 'center',
                                        }} onClick={() => { if (attachment.type.startsWith('image/') && attachment.previewUrl) { setSelectedImage(attachment.previewUrl); } }}>
                                            {attachment.previewUrl && attachment.type.startsWith('image/') ? (<img src={attachment.previewUrl} alt={`Archivo adjunto: ${attachment.name}`} style={{ maxWidth: '100%', maxHeight: '180px', width: 'auto', height: 'auto', display: 'block', borderRadius: '0.4rem', objectFit: 'contain', boxShadow: '0 1px 3px rgba(0,0,0,0.08)', border: 'none' }} />) : (<div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexGrow: 1, fontSize: '0.9rem' }}><Paperclip size={24} color={primaryColor} /> <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{attachment.name}</span></div>)}
                                        </div>
                                    ))}
                                </div>
                            )}
                            {msg.isEphemeral ? (
                                <div
                                    style={{
                                        alignSelf: 'center',
                                        color: ephemeralMessageColor,
                                        fontSize: '0.85rem',
                                        padding: '0.2rem 0.5rem',
                                        borderRadius: '0.5rem',
                                        transition: 'color 0.3s ease',
                                        textAlign: 'center',
                                        fontStyle: 'italic',
                                        width: '100%',
                                        maxWidth: '300px'
                                    }}
                                >
                                    <MarkdownMessage text={typeof msg.content === 'string' ? msg.content : ''} />
                                </div>
                            ) : (
                                (typeof msg.content === 'string' ? msg.content : msg.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join('')).trim().length > 0 && (
                                    <div
                                        style={msg.role === 'user' ? {
                                            background: userBubbleBg,
                                            color: userBubbleText,
                                            padding: '0.75rem 1rem', borderRadius: '1.25rem',
                                            borderTopLeftRadius: '1.25rem',
                                            borderTopRightRadius: '0.5rem',
                                            maxWidth: '100%',
                                            boxShadow: '0 3px 8px rgba(0,0,0,0.1)',
                                            position: 'relative', transition: 'all 0.2s ease',
                                            fontSize: isMobile ? '0.95rem' : 'inherit', wordBreak: 'break-word',
                                            alignSelf: 'flex-end',
                                        } : {
                                            background: 'none',
                                            color: assistantBubbleText,
                                            padding: '0',
                                            borderRadius: '0',
                                            maxWidth: '100%',
                                            boxShadow: 'none',
                                            transition: 'all 0.2s ease',
                                            fontSize: isMobile ? '0.95rem' : 'inherit', wordBreak: 'break-word',
                                            alignSelf: 'flex-start',
                                        }}
                                    >
                                        <MarkdownMessage text={typeof msg.content === 'string' ? msg.content : msg.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join('')} />
                                    </div>
                                )
                            )}
                            {msg.role !== 'user' && !msg.isEphemeral && (
                                <div style={{ alignSelf: 'flex-start', marginTop: '0.5rem' }}>
                                    <MessageActions
                                        messageContent={typeof msg.content === 'string' ? msg.content : msg.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join('')}
                                        messageId={i}
                                        onRegenerate={() => {
                                            const messageToRegenerate = messages[i];
                                            if (messageToRegenerate.originalContent) {
                                                onRegenerate(i, messageToRegenerate.originalContent);
                                            } else {
                                                alert(t('chatActions.noOriginalContentToRegenerate') || "No hay contenido original para regenerar.");
                                            }
                                        }}
                                        onShare={onShare}
                                        currentUserFeedback={msg.userFeedback}
                                        onSendFeedback={onSendFeedback}
                                        onSaveToBrain={onSaveToBrain}
                                    />
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            ))}
            {loading && (
                <div
                    style={{
                        display: 'flex',
                        flexDirection: 'row',
                        gap: '0.75rem',
                        width: '100%',
                        justifyContent: 'center',
                        alignItems: 'flex-start',
                    }}
                >
                    <div style={{
                        display: 'flex',
                        flexDirection: 'row',
                        gap: '0.75rem',
                        maxWidth: '800px',
                        width: '100%',
                    }}>
                        {/* Icono del asistente */}
                        <div style={{
                            width: '2.25rem',
                            height: '2.25rem',
                            flexShrink: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            alignSelf: 'flex-start',
                            position: 'relative'
                        }}>
                            <AnimatePresence>
                                {loading && (
                                    <motion.div
                                        initial={{ opacity: 0, scale: 0.5 }}
                                        animate={{ opacity: 1, scale: 1 }}
                                        exit={{ opacity: 0, scale: 0.5 }}
                                        transition={{ duration: 0.3 }}
                                        style={{
                                            position: 'absolute',
                                            zIndex: 2,
                                            display: 'flex',
                                            justifyContent: 'center',
                                            alignItems: 'center'
                                        }}
                                    >
                                        <FidgetSpinner size={42} color={darkMode ? '#60A5FA' : '#3B82F6'} />
                                    </motion.div>
                                )}
                            </AnimatePresence>
                            <motion.div
                                initial={{ scale: 1 }}
                                animate={{ scale: (loading || streamingAssistantText) ? 0.75 : 1 }}
                                transition={{
                                    duration: 0.8,
                                    type: "spring",
                                    stiffness: 80,
                                    damping: 15
                                }}
                                style={{
                                    position: 'absolute',
                                    zIndex: 3
                                }}
                            >
                                <ImageNext src={CiroImage} alt="Ciro Icon" width={36} height={36} style={{ display: 'block', objectFit: 'contain', width: '100%', height: '100%' }} />
                            </motion.div>
                        </div>
                        {/* Contenido del streaming o la animación de carga */}
                        <div style={{
                            padding: '0',
                            background: 'transparent',
                            color: assistantBubbleText,
                            borderRadius: '0',
                            maxWidth: '100%',
                            boxShadow: 'none',
                            wordBreak: 'break-word',
                            display: 'flex',
                            alignItems: 'center',
                        }}>
                             {isGeneratingImage ? (
                                <span style={{ ...chromeTextStyle, marginLeft: '0.5rem', fontSize: isMobile ? '0.95rem' : 'inherit' }}>
                                    Generando imagen...
                                </span>
                            ) : isSearching ? (
                                <span style={{ ...chromeTextStyle, marginLeft: '0.5rem', fontSize: isMobile ? '0.95rem' : 'inherit' }}>
                                    Buscando en Internet...
                                </span>
                            ) : streamingAssistantText ? (
                                <MarkdownMessage text={streamingAssistantText} />
                            ) : (
                                <div style={{ width: '100%', height: '2.4rem' }} />
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}