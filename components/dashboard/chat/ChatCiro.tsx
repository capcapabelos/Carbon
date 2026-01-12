'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { User2 } from 'lucide-react';
import ImageNext from 'next/image';
import MarkdownMessage from '@/components/dashboard/MarkdownMessage';
import FidgetSpinner from '@/components/dashboard/FidgetSpinner';
import MessageActions from '@/components/dashboard/MessageActions';
import WorkflowCard from '@/components/dashboard/workflows/WorkflowCard';
import WorkflowConsole from '@/components/dashboard/workflows/WorkflowConsole';
import CiroImage from '@/public/avatars/azulcortado.webp';
import type { ChatMessage } from '@/lib/ai/types';

import styles from '@/styles/components/ChatCiro.module.css';

// --- Interfaces ---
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
    isCancelledMessage?: boolean; // 🔥 NUEVO: Flag para mensaje de cancelación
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

// --- Helpers ---
const getLogoSrc = (mimeType: string, fileName: string): string | null => {
    const type = mimeType.toLowerCase();
    const extension = fileName.slice(((fileName.lastIndexOf(".") - 1) >>> 0) + 2).toLowerCase();
    if (type.includes('pdf')) return '/logos/pdf.png';
    if (type.includes('spreadsheet') || extension.includes('xls')) return '/logos/excel.png';
    if (type.includes('docx') || extension === 'docx') return '/logos/docx.png';
    if (type.includes('word') || extension === 'doc') return '/logos/word.png';
    if (type.includes('txt') || extension === 'txt') return '/logos/txt.png';
    if (type.startsWith('image/')) return null;
    return '/logos/file.png';
};

const extractYoutubeId = (content: string): string | null => {
    const youtubeRegex = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e|embed)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i;
    const markdownLinkRegex = /\[.*?\]\((https?:\/\/[^\s)]+)\)/;
    let urlToScan = content;
    const markdownMatch = content.match(markdownLinkRegex);
    if (markdownMatch && markdownMatch[1]) urlToScan = markdownMatch[1];
    const finalMatch = urlToScan.match(youtubeRegex);
    return finalMatch && finalMatch[1].length === 11 ? finalMatch[1] : null;
};

const extractImageUrlAndCleanContent = (content: string): { cleanedContent: string; imageUrl: string | null; } => {
    const imageMarkdownRegex = /!\[.*?\]\((https?:\/\/[^\s)]+)\)/;
    const match = content.match(imageMarkdownRegex);
    if (match && match[1]) {
        return { cleanedContent: content.replace(imageMarkdownRegex, '').trim(), imageUrl: match[1] };
    }
    return { cleanedContent: content, imageUrl: null };
}

const isExecutionLog = (content: string, msg?: ChatMessageWithFile): boolean => {
    if (msg?.isExecutionLog || msg?.isSystemLog) return true;
    const executionKeywords = [
        "___EXECUTION_LOGS_START___",
        "___EXECUTION_LOGS_END___",
        "Conexión establecida",
        "Recibiendo señales",
        "Iniciando:",
        "Detenido:",
        "Misión cumplida",
        "workflow-executor",
        "🎬",
        "⚙️",
        "✅",
        "❌",
        "✨"
    ];
    return executionKeywords.some(keyword => content.includes(keyword));
};

// --- Componente Principal ---
export default function ChatCiro({
    messages,
    streamingAssistantText,
    loading,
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
    t,
    processingWorkflowId,
}: ChatCiroProps) {

    // 1. Scroll Effect
    useEffect(() => {
        const scrollContainer = scrollRef.current;
        if (scrollContainer && !isInputCentered) {
            setTimeout(() => {
                scrollContainer.scrollTo({ top: scrollContainer.scrollHeight, behavior: 'smooth' });
            }, 100);
        }
    }, [messages, isInputCentered, scrollRef, streamingAssistantText]);

    // 2. Logic for loading status
    const lastUserMessage = messages.length > 0 ? messages[messages.length - 1] : null;
    let isGeneratingImage = false;
    let isSearching = false;
    let isContextAnalysis = false;

    if (loading && streamingAssistantText === null && lastUserMessage && lastUserMessage.role === 'user') {
        const content = lastUserMessage.content;
        let textContent = '';
        if (typeof content === 'string') textContent = content;
        else if (Array.isArray(content)) {
            const textPart = content.find(part => part.type === 'text');
            if (textPart && typeof textPart.text === 'string') textContent = textPart.text;
        }
        const lowerCaseContent = textContent.toLowerCase();
        isGeneratingImage = lowerCaseContent.includes('genera una imagen');
        isSearching = lowerCaseContent.startsWith('busca en internet');
        if (!isGeneratingImage && !isSearching) {
            const isFileAttached = (lastUserMessage as any).fileAttachments?.length > 0;
            const isLongPrompt = textContent.length > 100;
            if (isFileAttached || isLongPrompt) isContextAnalysis = true;
        }
    }

    const [statusMessage, setStatusMessage] = useState<'image' | 'search' | 'context' | null>(null);
    const delayTimerRef = useRef<NodeJS.Timeout | null>(null);

    useEffect(() => {
        const shouldShowStatus = loading && streamingAssistantText === null && (isGeneratingImage || isSearching || isContextAnalysis);
        let activeStatus: 'image' | 'search' | 'context' | null = null;
        if (isGeneratingImage) activeStatus = 'image';
        else if (isSearching) activeStatus = 'search';
        else if (isContextAnalysis) activeStatus = 'context';

        if (shouldShowStatus && activeStatus) {
            if (delayTimerRef.current) clearTimeout(delayTimerRef.current);
            delayTimerRef.current = setTimeout(() => setStatusMessage(activeStatus), 1000);
        } else {
            if (delayTimerRef.current) clearTimeout(delayTimerRef.current);
            setStatusMessage(null);
        }
        return () => { if (delayTimerRef.current) clearTimeout(delayTimerRef.current); };
    }, [loading, streamingAssistantText, isGeneratingImage, isSearching, isContextAnalysis]);

    const getStatusText = (status: 'image' | 'search' | 'context'): string => {
        if (status === 'image') return 'Generando imagen...';
        if (status === 'search') return 'Buscando en Internet...';
        return 'Pensando durante más tiempo para una mejor respuesta...';
    };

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
            {!isInputCentered && messages.map((msg, i) => {
                if (msg.isInternalSummary) return null;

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

                const messageHasWorkflow = !!msg.workflow;
                const isLog = msg.isExecutionLog || msg.isSystemLog || isExecutionLog(contentString, msg);
                const isCancelledMsg = msg.isCancelledMessage; // 🔥 Detectar mensaje de cancelación
                
                const userMessageVariants = {
                    hidden: { opacity: 0, y: 20, scale: 0.95 },
                    visible: { 
                        opacity: 1, y: 0, scale: 1,
                        transition: { duration: 0.4, ease: [0.25, 0.1, 0.25, 1] }
                    }
                };

                const assistantMessageVariants = {
                    hidden: { opacity: 0, x: -10 },
                    visible: { 
                        opacity: 1, x: 0,
                        transition: { duration: 0.3, ease: "easeOut" }
                    }
                };
                
                return (
                    <motion.div 
                        key={`message-block-${i}`} 
                        ref={messageRefs[i]}
                        className={`${styles.messageBlock} ${msg.role === 'user' ? styles.userRow : styles.assistantRow}`}
                        variants={msg.role === 'user' ? userMessageVariants : assistantMessageVariants}
                        initial="hidden"
                        animate="visible"
                    >
                        <div className={`${styles.messageInner} ${msg.role === 'user' ? styles.userRow : styles.assistantRow}`}>
                            
                            {msg.role === 'user' && (
                                <motion.div 
                                    className={styles.avatarContainer} 
                                    style={{ border: `1px solid ${userIconColor}`, borderRadius: '50%' }}
                                    initial={{ scale: 0.8, opacity: 0 }}
                                    animate={{ scale: 1, opacity: 1 }}
                                    transition={{ duration: 0.3, delay: 0.1 }}
                                >
                                    <User2 size={24} color={userIconColor} />
                                </motion.div>
                            )}

                            {msg.role !== 'user' && (
                                <div className={`${styles.avatarContainer} ${styles.assistantAvatar}`}>
                                    <AnimatePresence>
                                        {loading && streamingAssistantText === null && i === messages.length - 1 && (
                                            <motion.div
                                                initial={{ opacity: 0, scale: 0.5 }}
                                                animate={{ opacity: 1, scale: 1 }}
                                                exit={{ opacity: 0, scale: 0.5 }}
                                                transition={{ duration: 0.3 }}
                                                className={styles.spinnerWrapper}
                                            >
                                                <FidgetSpinner size={42} color={darkMode ? '#60A5FA' : '#3B82F6'} />
                                            </motion.div>
                                        )}
                                    </AnimatePresence>
                                    <motion.div
                                        initial={{ scale: 1 }}
                                        animate={{ scale: (loading || streamingAssistantText) && i === messages.length - 1 ? 0.75 : 1 }}
                                        transition={{ duration: 0.8, type: "spring", stiffness: 80, damping: 15 }}
                                        className={styles.ciroIconWrapper}
                                    >
                                        <ImageNext 
                                            src={CiroImage} 
                                            alt="Ciro Icon" 
                                            width={36} 
                                            height={36} 
                                            style={{ display: 'block', objectFit: 'contain', width: '100%', height: '100%' }} 
                                        />
                                    </motion.div>
                                </div>
                            )}

                            <div className={`${styles.contentColumn} ${isMobile ? styles.contentMobile : styles.contentDesktop} ${msg.role === 'user' ? styles.alignEnd : styles.alignStart}`}>
                                
                                {messageHasWorkflow ? (
                                    <motion.div 
                                        className="w-full max-w-[550px] my-2 transition-all"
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
                                        {msg.role === 'user' && msg.fileAttachments && msg.fileAttachments.length > 0 && (
                                            <motion.div 
                                                className={styles.attachmentsWrapper}
                                                initial={{ opacity: 0, y: 10 }}
                                                animate={{ opacity: 1, y: 0 }}
                                                transition={{ duration: 0.3, delay: 0.1 }}
                                            >
                                                {msg.fileAttachments.map((attachment, idx) => {
                                                    const logoSrc = getLogoSrc(attachment.type, attachment.name);
                                                    const isImageForPreview = attachment.type.startsWith('image/') && logoSrc === null;
                                                    const fileBg = isImageForPreview ? 'transparent' : (darkMode ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.03)');
                                                    const fileBorder = isImageForPreview ? 'none' : (darkMode ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(0,0,0,0.08)');

                                                    return (
                                                        <motion.div
                                                            key={`attachment-${i}-${idx}`}
                                                            className={`${styles.attachmentCard} ${isImageForPreview ? styles.imagePreviewCard : styles.fileCard}`}
                                                            style={{ backgroundColor: fileBg, border: fileBorder }}
                                                            onClick={() => { if (isImageForPreview && attachment.previewUrl) setSelectedImage(attachment.previewUrl); }}
                                                            initial={{ opacity: 0, scale: 0.9 }}
                                                            animate={{ opacity: 1, scale: 1 }}
                                                            transition={{ duration: 0.2, delay: idx * 0.05 }}
                                                        >
                                                            {isImageForPreview && attachment.previewUrl ? (
                                                                <ImageNext
                                                                    src={attachment.previewUrl}
                                                                    alt={`Archivo adjunto: ${attachment.name}`}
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

                                        {contentString.trim().length > 0 && (
                                            isLog && !isCancelledMsg ? (
                                                <WorkflowConsole 
                                                    rawText={contentString} 
                                                    isStreaming={false} 
                                                    darkMode={darkMode} 
                                                />
                                            ) : (
                                                <motion.div
                                                    className={msg.role === 'user' ? styles.userBubble : styles.assistantBubble}
                                                    style={msg.role === 'user' 
                                                        ? { background: userBubbleBg, color: userBubbleText, fontSize: isMobile ? '0.95rem' : 'inherit' }
                                                        : isCancelledMsg
                                                            ? { 
                                                                color: darkMode ? 'rgba(200, 200, 200, 0.6)' : 'rgba(100, 100, 100, 0.6)', 
                                                                fontSize: isMobile ? '0.95rem' : 'inherit',
                                                                fontStyle: 'italic'
                                                              }
                                                            : { color: assistantBubbleText, fontSize: isMobile ? '0.95rem' : 'inherit' }
                                                    }
                                                    initial={{ opacity: 0 }}
                                                    animate={{ opacity: 1 }}
                                                    transition={{ duration: 0.3, delay: 0.1 }}
                                                >
                                                    <MarkdownMessage text={contentString} />
                                                </motion.div>
                                            )
                                        )}
                                    </>
                                )}

                                {isAssistantMessage && imageUrl && (
                                    <motion.div 
                                        className={styles.generatedImageWrapper} 
                                        onClick={() => setSelectedImage(imageUrl!)}
                                        initial={{ opacity: 0, scale: 0.95 }}
                                        animate={{ opacity: 1, scale: 1 }}
                                        transition={{ duration: 0.4 }}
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

                                {isAssistantMessage && (() => {
                                    if (typeof msg.content !== 'string') return null;
                                    const youtubeId = extractYoutubeId(msg.content);
                                    if (youtubeId) return (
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
                                
                                {msg.role !== 'user' && !msg.isEphemeral && !messageHasWorkflow && !isLog && !isCancelledMsg && (
                                    <motion.div 
                                        style={{ alignSelf: 'flex-start', marginTop: '0.5rem' }}
                                        initial={{ opacity: 0 }}
                                        animate={{ opacity: 1 }}
                                        transition={{ duration: 0.3, delay: 0.2 }}
                                    >
                                        <MessageActions
                                            messageContent={contentString}
                                            messageId={i}
                                            onRegenerate={() => {
                                                if (messages[i].originalContent) onRegenerate(i, messages[i].originalContent!);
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
            
            {/* Bloque de carga (Status / Streaming) */}
            {loading && (
                <motion.div 
                    className={styles.loadingBlock}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.3 }}
                >
                    <div className={styles.messageInner}>
                        <div className={`${styles.avatarContainer} ${styles.assistantAvatar}`}>
                            <AnimatePresence>
                                {loading && streamingAssistantText === null && (
                                    <motion.div
                                        initial={{ opacity: 0, scale: 0.5 }}
                                        animate={{ opacity: 1, scale: 1 }}
                                        exit={{ opacity: 0, scale: 0.5 }}
                                        transition={{ duration: 0.3 }}
                                        className={styles.spinnerWrapper}
                                    >
                                        <FidgetSpinner size={42} color={darkMode ? '#60A5FA' : '#3B82F6'} />
                                    </motion.div>
                                )}
                            </AnimatePresence>
                            <motion.div className={styles.ciroIconWrapper}>
                                <ImageNext src={CiroImage} alt="Ciro Icon" width={36} height={36} />
                            </motion.div>
                        </div>
                        
                        <div className={styles.streamingContainer} style={{ color: assistantBubbleText, width: '100%' }}>
                            {streamingAssistantText ? (
                                isExecutionLog(streamingAssistantText) ? (
                                    <WorkflowConsole 
                                        rawText={streamingAssistantText} 
                                        isStreaming={true} 
                                        darkMode={darkMode} 
                                    />
                                ) : (
                                    <MarkdownMessage text={streamingAssistantText} />
                                )
                            ) : (
                                <AnimatePresence initial={false}>
                                    {statusMessage && (
                                        <motion.span
                                            key={`status-${statusMessage}`}
                                            initial={{ opacity: 0, y: 10 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            exit={{ opacity: 0, y: 10 }}
                                            className={styles.chromeText}
                                        >
                                            {getStatusText(statusMessage)}
                                        </motion.span>
                                    )}
                                </AnimatePresence>
                            )}
                        </div>
                    </div>
                </motion.div>
            )}
        </div>
    );
}