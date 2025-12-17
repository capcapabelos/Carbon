'use client';

import { useEffect, useRef, useState } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { AnimatePresence, motion } from 'framer-motion';
import { User2 } from 'lucide-react';
import ImageNext from 'next/image';
import MarkdownMessage from '@/components/dashboard/MarkdownMessage';
import FidgetSpinner from '@/components/dashboard/FidgetSpinner';
import MessageActions from '@/components/dashboard/MessageActions';
import CiroImage from '@/public/avatars/azulcortado.webp';
import type { ChatMessage, Role } from '@/lib/ai/types';

// Definición de tipos de mensaje
interface ChatMessageWithFile extends ChatMessage {
    fileAttachments?: {
        name: string;
        type: string;
        previewUrl?: string;
    }[];
    isEphemeral?: boolean;
    isInternalSummary?: boolean;
    userFeedback?: 'like' | 'dislike' | null;
    originalContent?: string;
}

// Definición de props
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
    // ⭐ IMPORTANTE: Mantengo el prop original, pero su implementación se manejará en la nueva función interna.
    onSaveToBrain: (text: string, messageIndex?: number) => Promise<void>;
    setSelectedImage: (url: string | null) => void;
    messageRefs: React.RefObject<HTMLDivElement>[];
    scrollRef: React.RefObject<HTMLDivElement | null>;
    primaryColor: string;
    t: (key: string) => string;
    userId: string; // ✅ Propiedad clave para el requisito
    setMessages: (messages: ChatMessageWithFile[]) => void;
}

// ====================================================================================================
// ⭐ FUNCIÓN AUXILIAR PARA DETERMINAR EL LOGO (SIN CAMBIOS)
// ====================================================================================================
const getLogoSrc = (mimeType: string, fileName: string): string | null => {
    const type = mimeType.toLowerCase();
    const extension = fileName.slice(((fileName.lastIndexOf(".") - 1) >>> 0) + 2).toLowerCase();

    if (type.includes('pdf')) {
        return '/logos/pdf.png';
    }
    if (type.includes('spreadsheet') || extension.includes('xls')) {
        return '/logos/excel.png';
    }
    if (type.includes('docx') || extension === 'docx') {
        return '/logos/docx.png';
    }
    if (type.includes('word') || extension === 'doc') {
        return '/logos/word.png';
    }
    if (type.includes('txt') || extension === 'txt') {
        return '/logos/txt.png';
    }

    // Si es imagen, devolvemos null para que muestre la vista previa de la imagen real.
    if (type.startsWith('image/')) {
        return null;
    }

    // Fallback genérico
    return '/logos/file.png';
};
// ====================================================================================================

/**
 * Extrae el ID del video de YouTube a partir de una URL presente en el contenido. (SIN CAMBIOS)
 */
const extractYoutubeId = (content: string): string | null => {
    // Regex para detectar URLs de YouTube (watch?v= o youtu.be/ o embed/)
    const youtubeRegex = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e|embed)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i;

    // Regex para encontrar el patrón de link Markdown: [texto](link)
    const markdownLinkRegex = /\[.*?\]\((https?:\/\/[^\s)]+)\)/;

    let urlToScan = content;

    const markdownMatch = content.match(markdownLinkRegex);
    if (markdownMatch && markdownMatch[1]) {
        // Si hay un link Markdown, priorizamos el contenido del link para la búsqueda del ID
        urlToScan = markdownMatch[1];
    }

    const finalMatch = urlToScan.match(youtubeRegex);

    // Devuelve el ID de 11 caracteres si se encuentra
    return finalMatch && finalMatch[1].length === 11 ? finalMatch[1] : null;
};
// ====================================================================================================

/**
 * Extrae la URL del tag Markdown de IMAGEN y elimina el tag del contenido. (SIN CAMBIOS)
 */
const extractImageUrlAndCleanContent = (content: string): { cleanedContent: string; imageUrl: string | null; } => {
    // Regex para encontrar el patrón de imagen Markdown: ![alt](url)
    const imageMarkdownRegex = /!\[.*?\]\((https?:\/\/[^\s)]+)\)/;
    const match = content.match(imageMarkdownRegex);

    if (match && match[1]) {
        const imageUrl = match[1];
        const cleanedContent = content.replace(imageMarkdownRegex, '').trim();
        return { cleanedContent, imageUrl };
    }

    return { cleanedContent: content, imageUrl: null };
}

export default function ChatCiro(props: ChatCiroProps) {
    const {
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
        onSaveToBrain, // Lo mantenemos por si es necesario para lógica externa
        setSelectedImage,
        messageRefs,
        scrollRef,
        primaryColor,
        t,
        userId,
        setMessages
    } = props;


    // ⭐⭐⭐ NUEVA FUNCIÓN IMPLEMENTADA PARA EL REQUISITO "STOREKEY BLUE" ⭐⭐⭐
    // Esta función realizará la llamada al API Route con los parámetros correctos.
    const handleBrainSave = async (content: string) => {
        if (!userId) {
            console.error("User ID no disponible para guardar en Brain.");
            return;
        }

        const payload = {
            userId: userId,
            content: content,
            storeKey: 'blue', // ⭐ CRÍTICO: Clave de la tienda Blue
            type: 'text',
            title: content.length > 50 ? content.substring(0, 50).trim() + '...' : content.trim(),
            source: 'chat_assistant',
        };

        try {
            // console.log(`🧠 Iniciando guardado en /api/brain con storeKey: ${payload.storeKey}`);
            const response = await fetch('/api/brain', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });

            if (!response.ok) {
                const errorData = await response.json();
                console.error('❌ Fallo al guardar en Brain (storeKey blue):', errorData);
                // Si tenías una función onSaveToBrain original, podrías llamarla aquí si aún fuera necesaria
                // await onSaveToBrain(content, 0);

            } else {
                console.log('✅ Mensaje guardado y embedding generado en storeKey blue.');
                // Si tenías una función onSaveToBrain original, podrías llamarla aquí si aún fuera necesaria
                // await onSaveToBrain(content, 0);
            }
        } catch (error) {
            console.error('❌ Error al llamar a la API /api/brain:', error);
        }
    };
    // ⭐⭐⭐ FIN NUEVA FUNCIÓN ⭐⭐⭐


    // Lógica para asegurar el scroll al final (SIN CAMBIOS)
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

    // LÓGICA DE DETECCIÓN DE ESTADO DE CARGA ESPECÍFICO (SIN CAMBIOS)
    const lastUserMessage = messages.length > 0 ? messages[messages.length - 1] : null;
    let isGeneratingImage = false;
    let isSearching = false;
    let isContextAnalysis = false;

    // Determina el tipo de carga
    if (loading && streamingAssistantText === null && lastUserMessage && lastUserMessage.role === 'user') {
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

        // LÓGICA DE INFERENCIA PARA 'CONTEXT_QUESTION' (Si no es imagen o búsqueda)
        if (!isGeneratingImage && !isSearching) {
            const isFileAttached = (lastUserMessage as any).fileAttachments && (lastUserMessage as any).fileAttachments.length > 0;
            const isLongPrompt = textContent.length > 100;

            if (isFileAttached || isLongPrompt) {
                 isContextAnalysis = true;
            }
        }
    }

    // ⭐ LÓGICA UNIFICADA DE GESTIÓN DE MENSAJES DE ESTADO (DELAY DE 1 SEGUNDO) (SIN CAMBIOS)
    // Este estado ahora controla cuál de los tres mensajes de estado debe mostrarse DESPUÉS del delay.
    const [statusMessage, setStatusMessage] = useState<'image' | 'search' | 'context' | null>(null);
    const delayTimerRef = useRef<NodeJS.Timeout | null>(null);

    useEffect(() => {
        // 1. Determinar si DEBERÍA aparecer un mensaje de estado
        const shouldShowStatus = loading && streamingAssistantText === null && (isGeneratingImage || isSearching || isContextAnalysis);

        // 2. Determinar qué mensaje es
        let activeStatus: 'image' | 'search' | 'context' | null = null;
        if (isGeneratingImage) activeStatus = 'image';
        else if (isSearching) activeStatus = 'search';
        else if (isContextAnalysis) activeStatus = 'context';


        if (shouldShowStatus && activeStatus) {
            // Si hay un mensaje de estado activo y es diferente al que se mostró por última vez,
            // o si acabamos de empezar a cargar (loading es true), iniciamos el temporizador.
            if (delayTimerRef.current) {
                clearTimeout(delayTimerRef.current);
            }

            // Aplicar el retraso de 1 segundo (1000ms)
            delayTimerRef.current = setTimeout(() => {
                setStatusMessage(activeStatus);
            }, 1000);

        } else {
            // Reinicia el estado y el temporizador cuando la carga se detiene o el streaming comienza
            if (delayTimerRef.current) {
                clearTimeout(delayTimerRef.current);
            }
            setStatusMessage(null);
        }

        return () => {
            // Limpieza al desmontar o antes de ejecutar un nuevo efecto
            if (delayTimerRef.current) {
                clearTimeout(delayTimerRef.current);
            }
        };

    }, [loading, streamingAssistantText, isGeneratingImage, isSearching, isContextAnalysis]);


    // Estilos para el efecto cromado animado (se mantienen igual)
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

    // ⭐ FUNCIÓN AUXILIAR PARA OBTENER EL TEXTO DE ESTADO (SIN CAMBIOS)
    const getStatusText = (status: 'image' | 'search' | 'context'): string => {
        if (status === 'image') return 'Generando imagen...';
        if (status === 'search') return 'Buscando en Internet...';
        return 'Pensando durante más tiempo para una mejor respuesta...'; // 'context'
    };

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

            {/* Bloque de renderizado de mensajes mapeados (SIN CAMBIOS, EXCEPTO onSaveToBrain) */}
            {!isInputCentered && messages.map((msg, i) => {
                if (msg.isInternalSummary) {
                    return null;
                }

                const isAssistantMessage = msg.role !== 'user';
                let contentString = typeof msg.content === 'string'
                    ? msg.content
                    : Array.isArray(msg.content)
                        ? msg.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join('')
                        : '';

                let imageUrl: string | null = null;
                if (isAssistantMessage && contentString) {
                    const extracted = extractImageUrlAndCleanContent(contentString);
                    contentString = extracted.cleanedContent;
                    imageUrl = extracted.imageUrl;
                }

                return (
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
                            {/* Icono del usuario (SIN CAMBIOS) */}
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
                                    alignSelf: 'flex-start'
                                    }}>
                                    <User2 size={24} color={userIconColor} />
                                </div>
                            )}

                            {/* Icono del asistente (SIN CAMBIOS) */}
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
                                {/* Bloque de Renderizado de Archivos Adjuntos del USUARIO (SIN CAMBIOS) */}
                                {msg.role === 'user' && msg.fileAttachments && msg.fileAttachments.length > 0 && (
                                    <div
                                        style={{
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: '0.5rem',
                                            alignSelf: 'flex-end',
                                            maxWidth: '300px',
                                            width: '100%',
                                            alignItems: 'flex-end'
                                        }}
                                    >
                                        {msg.fileAttachments.map((attachment, idx) => {
                                            const logoSrc = getLogoSrc(attachment.type, attachment.name);
                                            const isImageForPreview = attachment.type.startsWith('image/') && logoSrc === null;

                                            return (
                                                <div
                                                    key={`attachment-${i}-${idx}`}
                                                    style={{
                                                        borderRadius: '0.75rem',
                                                        overflow: 'hidden',
                                                        backgroundColor: isImageForPreview ? 'transparent' : (darkMode ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.03)'),
                                                        padding: isImageForPreview ? '0' : '0.6rem 0.8rem',
                                                        boxShadow: isImageForPreview ? 'none' : '0 1px 4px rgba(0,0,0,0.1)',
                                                        border: isImageForPreview ? 'none' : (darkMode ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(0,0,0,0.08)'),
                                                        cursor: isImageForPreview ? 'pointer' : 'default',
                                                        width: '100%',
                                                        display: 'flex',
                                                        justifyContent: 'flex-end',
                                                        maxWidth: '250px'
                                                    }}
                                                    onClick={() => { if (isImageForPreview && attachment.previewUrl) { setSelectedImage(attachment.previewUrl); } }}
                                                >
                                                    {isImageForPreview && attachment.previewUrl ? (
                                                        <ImageNext
                                                            src={attachment.previewUrl}
                                                            alt={`Archivo adjunto: ${attachment.name}`}
                                                            width={250}
                                                            height={180}
                                                            style={{
                                                                maxWidth: '100%',
                                                                maxHeight: '180px',
                                                                width: 'auto',
                                                                height: 'auto',
                                                                display: 'block',
                                                                borderRadius: '0.4rem',
                                                                objectFit: 'contain',
                                                                boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
                                                                border: 'none'
                                                            }}
                                                        />
                                                    ) : logoSrc ? (
                                                        <div style={{
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            gap: '0.75rem',
                                                            flexGrow: 1,
                                                            fontSize: '0.9rem',
                                                            minWidth: 0,
                                                            width: '100%',
                                                        }}>
                                                            <ImageNext
                                                                src={logoSrc}
                                                                alt="Icono de archivo"
                                                                width={24}
                                                                height={24}
                                                                style={{ flexShrink: 0 }}
                                                            />
                                                            <span style={{
                                                                overflow: 'hidden',
                                                                textOverflow: 'ellipsis',
                                                                whiteSpace: 'nowrap',
                                                                minWidth: '0%',
                                                                flexGrow: 1,
                                                            }}>
                                                                {attachment.name}
                                                            </span>
                                                        </div>
                                                    ) : (
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexGrow: 1, fontSize: '0.9rem', color: darkMode ? userBubbleText : assistantBubbleText }}>
                                                            <span style={{ flexShrink: 0, fontSize: '1.2rem' }}>📄</span>
                                                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: '0%', flexGrow: 1 }}>{attachment.name}</span>
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}

                                {/* Bloque de Renderizado de Imagen Generada (Asistente) (SIN CAMBIOS) */}
                                {isAssistantMessage && imageUrl && (
                                    <div
                                        style={{
                                            maxWidth: '100%',
                                            width: 'auto',
                                            height: 'auto',
                                            padding: '0.5rem 0',
                                            alignSelf: 'flex-start',
                                            cursor: 'pointer'
                                        }}
                                        onClick={() => setSelectedImage(imageUrl)}
                                    >
                                        <ImageNext
                                            src={imageUrl}
                                            alt="Imagen generada por la IA"
                                            width={300}
                                            height={300}
                                            priority={true}
                                            style={{
                                                width: 'auto',
                                                height: 'auto',
                                                maxWidth: '100%',
                                                maxHeight: '400px',
                                                borderRadius: '0.75rem',
                                                objectFit: 'contain',
                                                boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
                                            }}
                                        />
                                    </div>
                                )}

                                {/* Bloque de Renderizado de Video de YouTube (ASISTENTE) (SIN CAMBIOS) */}
                                {isAssistantMessage && (() => {
                                    // Aseguramos que solo se intente con contenido string
                                    if (typeof msg.content !== 'string') return null;

                                    const youtubeId = extractYoutubeId(msg.content);

                                    if (youtubeId) {
                                        // La URL de embed de YouTube
                                        const embedUrl = `https://www.youtube.com/embed/${youtubeId}?rel=0&showinfo=0&autoplay=0`;

                                        return (
                                            <div
                                                key={`youtube-embed-${i}`}
                                                style={{
                                                    position: 'relative',
                                                    paddingTop: '56.25%', // Relación de aspecto 16:9
                                                    width: '100%',
                                                    maxWidth: '480px', // Limite el tamaño
                                                    alignSelf: 'flex-start',
                                                    borderRadius: '0.75rem',
                                                    overflow: 'hidden',
                                                    boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
                                                }}
                                            >
                                                <iframe
                                                    style={{
                                                        position: 'absolute',
                                                        top: 0,
                                                        left: 0,
                                                        width: '100%',
                                                        height: '100%',
                                                        border: 0
                                                    }}
                                                    src={embedUrl}
                                                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                                    allowFullScreen
                                                    title="Embedded YouTube Video"
                                                ></iframe>
                                            </div>
                                        );
                                    }
                                    return null; // No hay ID de YouTube
                                })()}

                                {/* Bloque de renderizado para mensajes efímeros y normales (con contenido limpio) (SIN CAMBIOS) */}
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
                                        <MarkdownMessage text={contentString} />
                                    </div>
                                ) : (
                                    contentString.trim().length > 0 && (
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
                                            }
                                            }
                                        >
                                            <MarkdownMessage text={contentString} />
                                        </div>
                                    )
                                )}
                                {/* ⭐ Bloque de Acciones: Modificado para usar handleBrainSave */}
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
                                            // ⭐ Lógica modificada aquí:
                                            onSaveToBrain={(content, messageIndex) => handleBrainSave(content)}
                                        />
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                );
            })}

            {/* Bloque de carga (al final del chat) (SIN CAMBIOS) */}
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
                        {/* Icono del asistente con animaciones (SIN CAMBIOS) */}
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
                                {/* Muestra el FidgetSpinner solo si no hay texto de streaming (fase de pre-carga/análisis) */}
                                {loading && streamingAssistantText === null && (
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

                        {/* Contenido del streaming o la animación de carga (SIN CAMBIOS) */}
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
                            {/* PRIORIDAD 1: Muestra el texto de streaming si está disponible. */}
                            {streamingAssistantText ? (
                                <MarkdownMessage text={streamingAssistantText} />
                            ) : (
                                // PRIORIDAD 2: Muestra el mensaje de estado con delay y animación.
                                <AnimatePresence initial={false}>
                                    {statusMessage && (
                                        <motion.span
                                            key={`status-message-ciro-${statusMessage}`}
                                            initial={{ opacity: 0, y: 10 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            exit={{ opacity: 0, y: 10 }}
                                            transition={{ duration: 0.3 }}
                                            style={{
                                                ...chromeTextStyle,
                                                marginLeft: '0.5rem',
                                                fontSize: isMobile ? '0.95rem' : 'inherit',
                                                display: 'block'
                                            }}
                                        >
                                            {getStatusText(statusMessage)}
                                        </motion.span>
                                    )}
                                </AnimatePresence>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}