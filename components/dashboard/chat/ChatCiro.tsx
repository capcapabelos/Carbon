'use client';

import { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import { AnimatePresence, motion, type Variants } from 'framer-motion';
import { User2, StopCircle } from 'lucide-react';
import ImageNext from 'next/image';
import MarkdownMessage from '@/components/dashboard/MarkdownMessage';
import FidgetSpinner from '@/components/dashboard/FidgetSpinner';
import MessageActions from '@/components/dashboard/MessageActions';
import WorkflowCard from '@/components/dashboard/workflows/WorkflowCard';
import WorkflowConsole from '@/components/dashboard/workflows/WorkflowConsole';
import CiroImage from '@/public/avatars/azulcortado.webp';
import type { ChatMessage } from '@/lib/ai/types';

import styles from '@/styles/components/ChatCiro.module.css';

// ============================================================
// 📦 TIPOS E INTERFACES
// ============================================================

interface ChatMessageWithFile extends ChatMessage {
    fileAttachments?: {
        name: string;
        type: string;
        previewUrl?: string;
    }[];
    isEphemeral?: boolean;
    isInternalSummary?: boolean;
    isExecutionLog?: boolean;
    isSystemLog?: boolean;
    isCancelledMessage?: boolean;
    userFeedback?: 'like' | 'dislike' | null;
    originalContent?: string;
    workflow?: any;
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
    userId: string;
    setMessages: (messages: ChatMessageWithFile[]) => void;
    processingWorkflowId: string | null | undefined;
}

// ============================================================
// 🎯 CONSTANTES Y MARCADORES
// ============================================================

const WORKFLOW_START_MARKER = '___WORKFLOW_START___';
const WORKFLOW_END_MARKER = '___WORKFLOW_END___';

// Keywords para detectar logs de ejecución
const EXECUTION_KEYWORDS = [
    WORKFLOW_START_MARKER,
    WORKFLOW_END_MARKER,
    '___EXECUTION_LOGS_START___',
    '___EXECUTION_LOGS_END___',
    'Conexión establecida',
    'Recibiendo señales',
    'Iniciando:',
    'Detenido:',
    'Misión cumplida',
    'Iniciando ejecución',
    'workflow-executor',
    '🎬',
    '⚙️',
    '✅',
    '❌',
    '✨',
];

// ============================================================
// 🛠️ FUNCIONES HELPER
// ============================================================

/**
 * Detecta si el contenido es un log de ejecución de workflow
 */
const isExecutionLog = (content: string, msg?: ChatMessageWithFile): boolean => {
    if (msg?.isExecutionLog || msg?.isSystemLog) return true;
    if (!content) return false;
    return EXECUTION_KEYWORDS.some(keyword => content.includes(keyword));
};

/**
 * Limpia los marcadores de workflow del contenido para mostrar
 */
const cleanWorkflowMarkers = (content: string): string => {
    return content
        .replace(new RegExp(WORKFLOW_START_MARKER, 'g'), '')
        .replace(new RegExp(WORKFLOW_END_MARKER, 'g'), '')
        .trim();
};

/**
 * Obtiene el icono del tipo de archivo
 */
const getLogoSrc = (mimeType: string, fileName: string): string | null => {
    const type = mimeType.toLowerCase();
    const extension = fileName.slice(((fileName.lastIndexOf('.') - 1) >>> 0) + 2).toLowerCase();
    
    if (type.includes('pdf')) return '/logos/pdf.png';
    if (type.includes('spreadsheet') || extension.includes('xls')) return '/logos/excel.png';
    if (type.includes('docx') || extension === 'docx') return '/logos/docx.png';
    if (type.includes('word') || extension === 'doc') return '/logos/word.png';
    if (type.includes('txt') || extension === 'txt') return '/logos/txt.png';
    if (type.startsWith('image/')) return null;
    return '/logos/file.png';
};

/**
 * Extrae ID de YouTube de una URL
 */
const extractYoutubeId = (content: string): string | null => {
    const youtubeRegex = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e|embed)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i;
    const markdownLinkRegex = /\[.*?\]\((https?:\/\/[^\s)]+)\)/;
    
    let urlToScan = content;
    const markdownMatch = content.match(markdownLinkRegex);
    if (markdownMatch?.[1]) urlToScan = markdownMatch[1];
    
    const finalMatch = urlToScan.match(youtubeRegex);
    return finalMatch?.[1]?.length === 11 ? finalMatch[1] : null;
};

/**
 * Extrae URL de imagen de markdown y limpia el contenido
 */
const extractImageUrlAndCleanContent = (content: string): { cleanedContent: string; imageUrl: string | null } => {
    const imageMarkdownRegex = /!\[.*?\]\((https?:\/\/[^\s)]+)\)/;
    const match = content.match(imageMarkdownRegex);
    
    if (match?.[1]) {
        return { 
            cleanedContent: content.replace(imageMarkdownRegex, '').trim(), 
            imageUrl: match[1] 
        };
    }
    return { cleanedContent: content, imageUrl: null };
};

// ============================================================
// 🎨 VARIANTES DE ANIMACIÓN
// 🔥 FIX: Usar tipos explícitos para Framer Motion Variants
// ============================================================

const messageVariants: { user: Variants; assistant: Variants } = {
    user: {
        hidden: { opacity: 0, y: 20, scale: 0.95 },
        visible: {
            opacity: 1,
            y: 0,
            scale: 1,
            transition: { duration: 0.4, ease: [0.25, 0.1, 0.25, 1] }
        },
        exit: { opacity: 0, scale: 0.95, transition: { duration: 0.2 } }
    },
    assistant: {
        hidden: { opacity: 0, x: -10 },
        visible: {
            opacity: 1,
            x: 0,
            // 🔥 FIX: Cambiar 'easeOut' string por cubic-bezier equivalente
            // easeOut = [0, 0, 0.58, 1]
            transition: { duration: 0.3, ease: [0, 0, 0.58, 1] }
        },
        exit: { opacity: 0, x: -10, transition: { duration: 0.2 } }
    }
};

const avatarVariants: Variants = {
    hidden: { scale: 0.8, opacity: 0 },
    visible: { 
        scale: 1, 
        opacity: 1,
        transition: { duration: 0.3, delay: 0.1 }
    }
};

const contentVariants: Variants = {
    hidden: { opacity: 0 },
    visible: { 
        opacity: 1,
        transition: { duration: 0.3, delay: 0.1 }
    }
};

// ============================================================
// 🚀 COMPONENTE PRINCIPAL
// ============================================================

export default function ChatCiro({
    messages,
    streamingAssistantText,
    loading,
    isInputCentered,
    hasSentFirstMessage,
    isMobile,
    darkMode,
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
    processingWorkflowId,
}: ChatCiroProps) {
    
    // ========================================
    // 📊 ESTADO LOCAL
    // ========================================
    
    const [statusMessage, setStatusMessage] = useState<'image' | 'search' | 'context' | 'workflow' | null>(null);
    const delayTimerRef = useRef<NodeJS.Timeout | null>(null);
    
    // ========================================
    // 🔍 DETECCIÓN DE ESTADO DE CARGA
    // ========================================
    
    const loadingStatus = useMemo(() => {
        if (!loading || streamingAssistantText !== null) {
            return { isGeneratingImage: false, isSearching: false, isContextAnalysis: false, isWorkflow: false };
        }
        
        const lastUserMessage = messages[messages.length - 1];
        if (!lastUserMessage || lastUserMessage.role !== 'user') {
            return { isGeneratingImage: false, isSearching: false, isContextAnalysis: false, isWorkflow: false };
        }
        
        const content = lastUserMessage.content;
        let textContent = '';
        
        if (typeof content === 'string') {
            textContent = content;
        } else if (Array.isArray(content)) {
            const textPart = content.find(part => part.type === 'text');
            if (textPart && 'text' in textPart) textContent = textPart.text as string;
        }
        
        const lowerContent = textContent.toLowerCase();
        
        return {
            isGeneratingImage: lowerContent.includes('genera una imagen') || lowerContent.includes('create an image'),
            isSearching: lowerContent.startsWith('busca en internet') || lowerContent.includes('search the web'),
            isContextAnalysis: (lastUserMessage as any).fileAttachments?.length > 0 || textContent.length > 100,
            isWorkflow: lowerContent.includes('workflow') || lowerContent.includes('ejecuta'),
        };
    }, [loading, streamingAssistantText, messages]);
    
    // ========================================
    // 🎭 DETECCIÓN DE WORKFLOW EN STREAMING
    // ========================================
    
    const isStreamingWorkflow = useMemo(() => {
        if (!streamingAssistantText) return false;
        return isExecutionLog(streamingAssistantText);
    }, [streamingAssistantText]);
    
    // ========================================
    // ⏱️ EFECTO DE MENSAJE DE ESTADO
    // ========================================
    
    useEffect(() => {
        const { isGeneratingImage, isSearching, isContextAnalysis, isWorkflow } = loadingStatus;
        const shouldShowStatus = loading && streamingAssistantText === null;
        
        let activeStatus: typeof statusMessage = null;
        
        if (shouldShowStatus) {
            if (isWorkflow) activeStatus = 'workflow';
            else if (isGeneratingImage) activeStatus = 'image';
            else if (isSearching) activeStatus = 'search';
            else if (isContextAnalysis) activeStatus = 'context';
        }
        
        if (activeStatus) {
            if (delayTimerRef.current) clearTimeout(delayTimerRef.current);
            delayTimerRef.current = setTimeout(() => setStatusMessage(activeStatus), 800);
        } else {
            if (delayTimerRef.current) clearTimeout(delayTimerRef.current);
            setStatusMessage(null);
        }
        
        return () => {
            if (delayTimerRef.current) clearTimeout(delayTimerRef.current);
        };
    }, [loading, streamingAssistantText, loadingStatus]);
    
    // ========================================
    // 📜 AUTO-SCROLL
    // ========================================
    
    useEffect(() => {
        const scrollContainer = scrollRef.current;
        if (scrollContainer && !isInputCentered) {
            requestAnimationFrame(() => {
                scrollContainer.scrollTo({ 
                    top: scrollContainer.scrollHeight, 
                    behavior: 'smooth' 
                });
            });
        }
    }, [messages, isInputCentered, scrollRef, streamingAssistantText]);
    
    // ========================================
    // 🎨 HELPERS DE UI
    // ========================================
    
    const getStatusText = useCallback((status: typeof statusMessage): string => {
        switch (status) {
            case 'image': return 'Generando imagen...';
            case 'search': return 'Buscando en Internet...';
            case 'workflow': return 'Preparando ejecución...';
            case 'context': return 'Analizando contexto...';
            default: return '';
        }
    }, []);
    
    // ========================================
    // 🖼️ RENDER
    // ========================================
    
    return (
        <div
            ref={scrollRef as React.RefObject<HTMLDivElement>}
            className={`${styles.chatContainer} ${darkMode ? styles.dark : styles.light}`}
            style={{
                paddingRight: isMobile ? '0' : '1rem',
                justifyContent: isInputCentered ? 'flex-end' : 'flex-start',
                opacity: isInputCentered && !hasSentFirstMessage ? 0 : 1,
                pointerEvents: isInputCentered && !hasSentFirstMessage ? 'none' : 'auto',
            }}
        >
            <AnimatePresence mode="popLayout">
                {!isInputCentered && messages.map((msg, i) => {
                    // Skip mensajes internos
                    if (msg.isInternalSummary) return null;
                    
                    const isAssistantMessage = msg.role !== 'user';
                    
                    // Procesar contenido
                    let contentString = typeof msg.content === 'string'
                        ? msg.content
                        : Array.isArray(msg.content)
                            ? msg.content
                                .filter(part => part.type === 'text')
                                .map(part => (part as { text: string }).text)
                                .join('')
                            : '';
                    
                    // Extraer imagen si es mensaje del asistente
                    let imageUrl: string | null = null;
                    if (isAssistantMessage && contentString) {
                        const extracted = extractImageUrlAndCleanContent(contentString);
                        contentString = extracted.cleanedContent;
                        imageUrl = extracted.imageUrl;
                    }
                    
                    // Detectar tipos de mensaje
                    const messageHasWorkflow = !!msg.workflow;
                    const isLog = msg.isExecutionLog || msg.isSystemLog || isExecutionLog(contentString, msg);
                    const isCancelledMsg = msg.isCancelledMessage;
                    
                    // Limpiar marcadores si es log
                    const displayContent = isLog ? cleanWorkflowMarkers(contentString) : contentString;
                    
                    return (
                        <motion.div
                            key={`message-${i}-${msg.role}`}
                            ref={messageRefs[i]}
                            className={`${styles.messageBlock} ${msg.role === 'user' ? styles.userRow : styles.assistantRow}`}
                            variants={msg.role === 'user' ? messageVariants.user : messageVariants.assistant}
                            initial="hidden"
                            animate="visible"
                            exit="exit"
                            layout
                        >
                            <div className={`${styles.messageInner} ${msg.role === 'user' ? styles.userRow : styles.assistantRow}`}>
                                
                                {/* Avatar Usuario */}
                                {msg.role === 'user' && (
                                    <motion.div
                                        className={styles.avatarContainer}
                                        style={{ border: `1px solid ${userIconColor}`, borderRadius: '50%' }}
                                        variants={avatarVariants}
                                        initial="hidden"
                                        animate="visible"
                                    >
                                        <User2 size={24} color={userIconColor} />
                                    </motion.div>
                                )}
                                
                                {/* Avatar Asistente */}
                                {msg.role !== 'user' && (
                                    <div className={`${styles.avatarContainer} ${styles.assistantAvatar}`}>
                                        <AnimatePresence mode="wait">
                                            {loading && i === messages.length - 1 && !streamingAssistantText && (
                                                <motion.div
                                                    key="spinner"
                                                    initial={{ opacity: 0, scale: 0.5 }}
                                                    animate={{ opacity: 1, scale: 1 }}
                                                    exit={{ opacity: 0, scale: 0.5 }}
                                                    transition={{ duration: 0.2 }}
                                                    className={styles.spinnerWrapper}
                                                >
                                                    <FidgetSpinner size={42} color={darkMode ? '#60A5FA' : '#3B82F6'} />
                                                </motion.div>
                                            )}
                                        </AnimatePresence>
                                        <motion.div
                                            className={styles.ciroIconWrapper}
                                            animate={{
                                                scale: (loading || streamingAssistantText) && i === messages.length - 1 ? 0.75 : 1
                                            }}
                                            transition={{ duration: 0.5, type: 'spring', stiffness: 100 }}
                                        >
                                            <ImageNext
                                                src={CiroImage}
                                                alt="Ciro"
                                                width={36}
                                                height={36}
                                                style={{ display: 'block', objectFit: 'contain', width: '100%', height: '100%' }}
                                            />
                                        </motion.div>
                                    </div>
                                )}
                                
                                {/* Contenido del mensaje */}
                                <div className={`${styles.contentColumn} ${isMobile ? styles.contentMobile : styles.contentDesktop} ${msg.role === 'user' ? styles.alignEnd : styles.alignStart}`}>
                                    
                                    {/* Workflow Card */}
                                    {messageHasWorkflow ? (
                                        <motion.div
                                            className={styles.workflowCardWrapper}
                                            initial={{ opacity: 0, scale: 0.95 }}
                                            animate={{ opacity: 1, scale: 1 }}
                                            transition={{ duration: 0.3 }}
                                        >
                                            <WorkflowCard
                                                workflow={msg.workflow}
                                                isExpanded={false}
                                                isExiting={false}
                                                processingId={processingWorkflowId ?? null}
                                                isDocked={true}
                                                onToggleExpand={() => {}}
                                                onOpenDetails={() => setSelectedImage(null)}
                                                onDiscard={(e) => e.stopPropagation()}
                                                onConfigure={(e) => e.stopPropagation()}
                                                onExecute={(e) => e.stopPropagation()}
                                            />
                                        </motion.div>
                                    ) : (
                                        <>
                                            {/* Adjuntos del usuario */}
                                            {msg.role === 'user' && msg.fileAttachments && msg.fileAttachments.length > 0 && (
                                                <motion.div
                                                    className={styles.attachmentsWrapper}
                                                    initial={{ opacity: 0, y: 10 }}
                                                    animate={{ opacity: 1, y: 0 }}
                                                    transition={{ duration: 0.3, delay: 0.1 }}
                                                >
                                                    {msg.fileAttachments.map((attachment, idx) => {
                                                        const logoSrc = getLogoSrc(attachment.type, attachment.name);
                                                        const isImagePreview = attachment.type.startsWith('image/') && !logoSrc;
                                                        
                                                        return (
                                                            <motion.div
                                                                key={`attachment-${i}-${idx}`}
                                                                className={`${styles.attachmentCard} ${isImagePreview ? styles.imagePreviewCard : styles.fileCard}`}
                                                                style={{
                                                                    backgroundColor: isImagePreview ? 'transparent' : (darkMode ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.03)'),
                                                                    border: isImagePreview ? 'none' : (darkMode ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(0,0,0,0.08)')
                                                                }}
                                                                onClick={() => isImagePreview && attachment.previewUrl && setSelectedImage(attachment.previewUrl)}
                                                                initial={{ opacity: 0, scale: 0.9 }}
                                                                animate={{ opacity: 1, scale: 1 }}
                                                                transition={{ duration: 0.2, delay: idx * 0.05 }}
                                                                whileHover={{ scale: 1.02 }}
                                                                whileTap={{ scale: 0.98 }}
                                                            >
                                                                {isImagePreview && attachment.previewUrl ? (
                                                                    <ImageNext
                                                                        src={attachment.previewUrl}
                                                                        alt={attachment.name}
                                                                        width={250}
                                                                        height={180}
                                                                        className={styles.imageNext}
                                                                    />
                                                                ) : (
                                                                    <div className={styles.fileCardContent}>
                                                                        <ImageNext
                                                                            src={logoSrc || '/logos/file.png'}
                                                                            alt="Icono"
                                                                            width={24}
                                                                            height={24}
                                                                            style={{ flexShrink: 0 }}
                                                                        />
                                                                        <span className={styles.fileName}>{attachment.name}</span>
                                                                    </div>
                                                                )}
                                                            </motion.div>
                                                        );
                                                    })}
                                                </motion.div>
                                            )}
                                            
                                            {/* Contenido de texto */}
                                            {displayContent.trim().length > 0 && (
                                                isLog && !isCancelledMsg ? (
                                                    <WorkflowConsole
                                                        rawText={displayContent}
                                                        isStreaming={false}
                                                        darkMode={darkMode}
                                                    />
                                                ) : (
                                                    <motion.div
                                                        className={msg.role === 'user' ? styles.userBubble : styles.assistantBubble}
                                                        style={
                                                            msg.role === 'user'
                                                                ? { background: userBubbleBg, color: userBubbleText, fontSize: isMobile ? '0.95rem' : 'inherit' }
                                                                : isCancelledMsg
                                                                    ? { color: darkMode ? 'rgba(200,200,200,0.6)' : 'rgba(100,100,100,0.6)', fontStyle: 'italic' }
                                                                    : { color: assistantBubbleText, fontSize: isMobile ? '0.95rem' : 'inherit' }
                                                        }
                                                        variants={contentVariants}
                                                        initial="hidden"
                                                        animate="visible"
                                                    >
                                                        {isCancelledMsg ? (
                                                            <div className={styles.cancelledMessage}>
                                                                <StopCircle size={16} className={styles.cancelledIcon} />
                                                                <span>{displayContent}</span>
                                                            </div>
                                                        ) : (
                                                            <MarkdownMessage text={displayContent} />
                                                        )}
                                                    </motion.div>
                                                )
                                            )}
                                        </>
                                    )}
                                    
                                    {/* Imagen generada */}
                                    {isAssistantMessage && imageUrl && (
                                        <motion.div
                                            className={styles.generatedImageWrapper}
                                            onClick={() => setSelectedImage(imageUrl!)}
                                            initial={{ opacity: 0, scale: 0.95 }}
                                            animate={{ opacity: 1, scale: 1 }}
                                            transition={{ duration: 0.4 }}
                                            whileHover={{ scale: 1.02 }}
                                        >
                                            <ImageNext
                                                src={imageUrl}
                                                alt="Imagen generada"
                                                width={300}
                                                height={300}
                                                className={styles.generatedImage}
                                            />
                                        </motion.div>
                                    )}
                                    
                                    {/* YouTube embed */}
                                    {isAssistantMessage && typeof msg.content === 'string' && (() => {
                                        const youtubeId = extractYoutubeId(msg.content);
                                        if (!youtubeId) return null;
                                        return (
                                            <motion.div
                                                className={styles.youtubeWrapper}
                                                initial={{ opacity: 0, scale: 0.95 }}
                                                animate={{ opacity: 1, scale: 1 }}
                                                transition={{ duration: 0.4 }}
                                            >
                                                <iframe
                                                    className={styles.youtubeIframe}
                                                    src={`https://www.youtube.com/embed/${youtubeId}`}
                                                    allowFullScreen
                                                    title="YouTube Video"
                                                />
                                            </motion.div>
                                        );
                                    })()}
                                    
                                    {/* Acciones del mensaje */}
                                    {msg.role !== 'user' && !msg.isEphemeral && !messageHasWorkflow && !isLog && !isCancelledMsg && (
                                        <motion.div
                                            className={styles.messageActions}
                                            initial={{ opacity: 0 }}
                                            animate={{ opacity: 1 }}
                                            transition={{ duration: 0.3, delay: 0.2 }}
                                        >
                                            <MessageActions
                                                messageContent={displayContent}
                                                messageId={i}
                                                onRegenerate={() => {
                                                    if (messages[i].originalContent) {
                                                        onRegenerate(i, messages[i].originalContent!);
                                                    }
                                                }}
                                                onShare={onShare}
                                                currentUserFeedback={msg.userFeedback}
                                                onSendFeedback={onSendFeedback}
                                                onSaveToBrain={onSaveToBrain}
                                            />
                                        </motion.div>
                                    )}
                                </div>
                            </div>
                        </motion.div>
                    );
                })}
            </AnimatePresence>
            
            {/* ========================================
                🔄 BLOQUE DE CARGA / STREAMING
                ======================================== */}
            <AnimatePresence>
                {loading && (
                    <motion.div
                        className={styles.loadingBlock}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        transition={{ duration: 0.3 }}
                    >
                        <div className={styles.messageInner}>
                            {/* Avatar con spinner */}
                            <div className={`${styles.avatarContainer} ${styles.assistantAvatar}`}>
                                <AnimatePresence mode="wait">
                                    {!streamingAssistantText && (
                                        <motion.div
                                            key="loading-spinner"
                                            initial={{ opacity: 0, scale: 0.5 }}
                                            animate={{ opacity: 1, scale: 1 }}
                                            exit={{ opacity: 0, scale: 0.5 }}
                                            transition={{ duration: 0.2 }}
                                            className={styles.spinnerWrapper}
                                        >
                                            <FidgetSpinner size={42} color={darkMode ? '#60A5FA' : '#3B82F6'} />
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                                <motion.div
                                    className={styles.ciroIconWrapper}
                                    animate={{ scale: streamingAssistantText ? 1 : 0.75 }}
                                    transition={{ duration: 0.3 }}
                                >
                                    <ImageNext src={CiroImage} alt="Ciro" width={36} height={36} />
                                </motion.div>
                            </div>
                            
                            {/* Contenido de streaming */}
                            <div className={styles.streamingContainer} style={{ color: assistantBubbleText }}>
                                {streamingAssistantText ? (
                                    isStreamingWorkflow ? (
                                        <WorkflowConsole
                                            rawText={cleanWorkflowMarkers(streamingAssistantText)}
                                            isStreaming={true}
                                            darkMode={darkMode}
                                        />
                                    ) : (
                                        <motion.div
                                            initial={{ opacity: 0 }}
                                            animate={{ opacity: 1 }}
                                            className={styles.streamingText}
                                        >
                                            <MarkdownMessage text={streamingAssistantText} />
                                        </motion.div>
                                    )
                                ) : (
                                    <AnimatePresence mode="wait">
                                        {statusMessage && (
                                            <motion.div
                                                key={`status-${statusMessage}`}
                                                initial={{ opacity: 0, y: 5 }}
                                                animate={{ opacity: 1, y: 0 }}
                                                exit={{ opacity: 0, y: -5 }}
                                                className={styles.statusContainer}
                                            >
                                                <span className={styles.chromeText}>
                                                    {getStatusText(statusMessage)}
                                                </span>
                                            </motion.div>
                                        )}
                                    </AnimatePresence>
                                )}
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}