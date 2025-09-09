'use client';

import { useState, useRef, useEffect } from 'react';
import { Menu, User2, XCircle, Paperclip } from 'lucide-react';
import { summarizeMessage } from '@/lib/ai/utils/summarize';
import { useMessageRefs } from '@/hooks/useMessageRefs';
import { useDarkMode } from '@/context/DarkModeContext';
import MarkdownMessage from '@/components/dashboard/MarkdownMessage';
import { useUser } from '@clerk/nextjs';
import { useLanguage } from '@/context/LanguageContext';
import { ChatMessage, Role, ContentPart } from '@/lib/ai/types';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import ImageNext from 'next/image';
import ThaliaImage from '@/public/avatars/moradocortado.png';

import MessageActions from '@/components/dashboard/MessageActions';
import type { ActionModalState } from '@/lib/ai/types';
import FidgetSpinner from '@/components/dashboard/FidgetSpinner';
import ThaliaSidebar from '@/components/dashboard/sidebar/ThaliaSidebar';
import ThaliaBar from '@/components/dashboard/barchat/ThaliaBar';
import ActionModalManager from '@/components/dashboard/modals/ActionModalManager';
import type { ModifiedToolArgs } from '@/components/dashboard/modals/ActionModalManager';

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

export default function ThaliaPage() {
    const { darkMode } = useDarkMode();
    const { user, isLoaded } = useUser();
    const { t } = useLanguage();

    const assistantName = "Thalia";
    const savedMessagesStoreKey = 'blue';

    const [messages, setMessages] = useState<ChatMessageWithFile[]>([]);
    const [historyItems, setHistoryItems] = useState<{ summary: string; index: number }[]>([]);
    const [loading, setLoading] = useState(false);
    const [streamingAssistantText, setStreamingAssistantText] = useState<string | null>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    const messageRefs = useMessageRefs(messages.length + (streamingAssistantText ? 1 : 0) + (messages.filter(m => m.role === 'user' && m.fileAttachments).length));
    const abortControllerRef = useRef<AbortController | null>(null);

    const [isMobile, setIsMobile] = useState(false);
    const [showMobileSidebar, setShowMobileSidebar] = useState(false);
    const [showActionModal, setShowActionModal] = useState<ActionModalState | null>(null);
    const [selectedImage, setSelectedImage] = useState<string | null>(null);
    const [regeneratingMessage, setRegeneratingMessage] = useState<{ id: number; content: string } | null>(null);

    const [isInputCentered, setIsInputCentered] = useState(messages.length === 0);
    const [hasSentFirstMessage, setHasSentFirstMessage] = useState(false);
    const [displayedUserName, setDisplayedUserName] = useState<string | null>(null);

    const welcomeMessages = [
        { text: "Hola, soy Thalia.", weight: 55 },
        { text: "Me alegro de verte", weight: 20 },
        { text: "¿En qué puedo ayudarte?", weight: 15 },
        { text: "¿Por dónde empezamos?", weight: 10 },
        { text: "Cuando quieras.", weight: 10 },
        { text: "¿En qué puedo ayudar?", weight: 15 },
    ];

    const getRandomWelcomeMessage = () => {
        const totalWeight = welcomeMessages.reduce((sum, msg) => sum + msg.weight, 0);
        let randomNum = Math.random() * totalWeight;

        for (const msg of welcomeMessages) {
            if (randomNum < msg.weight) {
                return msg.text;
            }
            randomNum -= msg.weight;
        }
        return "Hola, soy Thalia.";
    };
    
    const initialWelcomeMessage = useRef<string | null>(null);

    useEffect(() => {
        const loadUserName = async () => {
            if (isLoaded && user?.id) {
                try {
                    const response = await fetch(`/api/brain?userId=${user.id}&storeKey=${savedMessagesStoreKey}`);
                    const data = await response.json();

                    if (response.ok) {
                        const settingsItem = data.items.find(
                            (item: any) => item.source === 'general-settings' && item.type === 'text'
                        );
                        if (settingsItem && settingsItem.content) {
                            const parsedContent = JSON.parse(settingsItem.content);
                            setDisplayedUserName(parsedContent.userName || user.fullName || user.firstName);
                        } else {
                            setDisplayedUserName(user.fullName || user.firstName);
                        }
                    } else {
                        console.error('Error al cargar ajustes del usuario:', data?.error || 'Error desconocido');
                        setDisplayedUserName(user.fullName || user.firstName);
                    }
                } catch (error) {
                    console.error('Error de red al cargar ajustes del usuario:', error);
                    setDisplayedUserName(user.fullName || user.firstName);
                }
            } else if (isLoaded && !user) {
                setDisplayedUserName(null);
            }
        };
        loadUserName();
    }, [isLoaded, user]);

    useEffect(() => {
        if (isLoaded && initialWelcomeMessage.current === null) {
            initialWelcomeMessage.current = getRandomWelcomeMessage();
        }
    }, [isLoaded]);

    const primaryColor = '#8B5CF6';
    const thaliaGradient = 'linear-gradient(135deg, #8B5CF6, #A78BFA)';
    const userBubbleBg = thaliaGradient;
    const userBubbleText = '#fff';
    const assistantBubbleText = darkMode ? '#E0E0E0' : '#374151';
    const pageBg = darkMode ? '#171717' : '#F9FAFB';
    const textColor = darkMode ? '#E0E0E0' : '#374151';
    const borderColor = darkMode ? '#333333' : '#D1D5DB';
    const modalBg = darkMode ? '#2d3748' : '#fff';
    const userIconColor = darkMode ? '#888888' : '#777777';

    useEffect(() => {
        const mediaQuery = window.matchMedia('(max-width: 767px)');
        const handleMediaQueryChange = (event: MediaQueryListEvent) => {
            setIsMobile(event.matches);
            if (!event.matches) {
                setShowMobileSidebar(false);
            }
        };
        setIsMobile(mediaQuery.matches);
        mediaQuery.addEventListener('change', handleMediaQueryChange);
        return () => {
            mediaQuery.removeEventListener('change', handleMediaQueryChange);
        };
    }, []);

    useEffect(() => {
        if (messages.length > 0) {
            setIsInputCentered(false);
            setHasSentFirstMessage(true);
        } else {
            setIsInputCentered(true);
            setHasSentFirstMessage(false);
        }
    }, [messages.length]);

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

    const saveToBrain = async (text: string, messageIndex?: number) => {
        if (!user || !user.id) {
            console.error('Error: Usuario no autenticado o ID no disponible para guardar en Brain.');
            return;
        }
        const body = {
            userId: user.id,
            storeKey: savedMessagesStoreKey,
            type: 'text',
            title: `Mensaje de ${assistantName} - ${new Date().toLocaleTimeString()}`,
            content: text,
            source: `chat-${assistantName.toLowerCase()}`,
            category: null,
            fileUrl: null,
            position: 0,
            createdAt: new Date().toISOString(),
        };
        try {
            const res = await fetch('/api/brain', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
            const data = await res.json();
            if (!data.success) {
                console.error('❌ Error guardando en Brain:', data.error);
            }
        } catch (err) {
            console.error('❌ Error de red o al procesar la respuesta al guardar en Brain:', err);
        }
    };
    
    const handleSubmit = async (value: string, files: File[]) => {
        const trimmedValue = value || '';
        if (!trimmedValue && files.length === 0) return;
        if (!isLoaded || !user || !user.id) {
            setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('maraPage.authError') }]);
            return;
        }

        if (!hasSentFirstMessage) {
            setHasSentFirstMessage(true);
        }
        setIsInputCentered(false);

        const currentUserId = user.id;
        let userMessage: ChatMessageWithFile;
        const contentParts: ContentPart[] = [];
        const messageFileAttachments: { name: string; type: string; previewUrl?: string; }[] = [];
        const filesToSend: { base64: string; name: string; type: string; }[] = [];

        if (trimmedValue) {
            contentParts.push({ type: 'text', text: trimmedValue });
        }
        
        if (files.length > 0) {
            const fileReadingPromises = files.map(file => {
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
            try {
                const resolvedFiles = await Promise.all(fileReadingPromises);
                resolvedFiles.forEach(fileData => {
                    filesToSend.push({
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

        userMessage = {
            role: 'user',
            content: contentParts,
            fileAttachments: messageFileAttachments.length > 0 ? messageFileAttachments : undefined,
        };

        setMessages(prev => [...prev, userMessage]);
        setLoading(true);
        setStreamingAssistantText(null);
        let accumulatedContent = '';
        const controller = new AbortController();
        abortControllerRef.current = controller;

        try {
            const prevHistory = messages.slice(-10).filter(m => m.role === 'user' || m.role === assistantName.toLowerCase()).map(m => ({
                role: m.role,
                content: typeof m.content === 'string' ? m.content : m.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(' ')
            }));
            const body: { prompt: string; userId: string; history: any[]; files?: { base64: string; name: string; type: string; }[]; } = {
                prompt: trimmedValue,
                userId: currentUserId,
                history: prevHistory,
            };
            if (filesToSend.length > 0) {
                body.files = filesToSend;
            }
            const res = await fetch('/api/thalia', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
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
                setShowActionModal(actionResponse);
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
                setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                setStreamingAssistantText(null);
                setLoading(false);
                if (trimmedValue && trimmedValue.length > 8) {
                    const summary = summarizeMessage(trimmedValue);
                    setHistoryItems(prev => [...prev, { summary, index: messages.length }]);
                }
            }
        } catch (error: any) {
            if (error.name === 'AbortError') {
                if (accumulatedContent.trim().length > 0) {
                    setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                } else {
                    setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('Has pausado la respuesta'), isEphemeral: true, originalContent: t('Has pausado la respuesta') }]);
                }
            } else {
                console.error('❌ Error fetching stream:', error);
                setMessages(prev => {
                    const newMessages = [...prev];
                    const errorKey = accumulatedContent.trim() ? 'thaliaPage.processErrorPartial' : 'thaliaPage.contactError';
                    const errorText = accumulatedContent.trim() ? accumulatedContent + "\n\n" + t(errorKey) : t(errorKey);
                    newMessages.push({ role: assistantName.toLowerCase() as Role, content: errorText, originalContent: errorText });
                    return newMessages;
                });
            }
            setStreamingAssistantText(null);
            setLoading(false);
        } finally {
            abortControllerRef.current = null;
        }
    };


    const handleCancelResponse = () => {
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            setLoading(false);
            setStreamingAssistantText(null);
        }
        if (regeneratingMessage) {
            setRegeneratingMessage(null);
            setMessages(prev => prev.map((msg, i) => i === regeneratingMessage.id ? { ...msg, content: regeneratingMessage.content } : msg));
        }
    };

    const handleModalCloseAndAssistantResponse = async (
        status: 'confirmed' | 'cancelled',
        modifiedArgs?: ModifiedToolArgs,
        originalModalState?: ActionModalState
    ) => {
        setShowActionModal(null);
        if (!user || !user.id || !originalModalState) {
            console.error('Error: Usuario no autenticado, ID no disponible o estado original del modal faltante para generar respuesta tras confirmación/cancelación.');
            setLoading(false);
            return;
        }
        setLoading(true);
        setStreamingAssistantText(null);
        let accumulatedContent = '';
        const currentUserId = user.id;
        const controller = new AbortController();
        abortControllerRef.current = controller;
        const filesToSendProcessed: { base64: string; name: string; type: string; }[] = [];
        
        try {
            const prevHistory = messages.slice(-10)
                .filter(m => m.role === 'user' || m.role === assistantName.toLowerCase())
                .map(m => ({
                    role: m.role,
                    content: typeof m.content === 'string'
                        ? m.content
                        : m.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(' ')
                }));
            let requestBody: {
                prompt: string;
                userId: string;
                history: any[];
                files?: { base64: string; name: string; type: string; }[];
                isModalConfirmation?: boolean;
                isModalCancelled?: boolean;
                confirmedAction?: {
                    functionName: string;
                    arguments: ModifiedToolArgs;
                };
            };
            if (status === 'cancelled') {
                requestBody = {
                    prompt: `El usuario ha cancelado la acción de herramienta '${originalModalState.functionName}' con los detalles preliminares: ${JSON.stringify(originalModalState.arguments)}.`,
                    userId: currentUserId,
                    history: prevHistory,
                    isModalCancelled: true,
                };
            } else {
                const internalPrompt = `El usuario ha confirmado la acción de herramienta '${originalModalState.functionName}' con los siguientes detalles: ${JSON.stringify(modifiedArgs || originalModalState.arguments)}. Por favor, genera una breve confirmación para el usuario y cualquier información relevante que deba saber sobre la acción ejecutada.`;
                requestBody = {
                    prompt: internalPrompt,
                    userId: currentUserId,
                    history: prevHistory,
                    isModalConfirmation: true,
                    confirmedAction: {
                        functionName: originalModalState.functionName,
                        arguments: modifiedArgs || originalModalState.arguments,
                    },
                    files: filesToSendProcessed,
                };
            }
            const res = await fetch('/api/thalia', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(requestBody),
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
                setShowActionModal(actionResponse);
                setLoading(false);
                return;
            } else {
                const reader = res.body!.getReader();
                const decoder = new TextDecoder();
                const readStream = async () => {
                    try {
                        while (true) {
                            const { done, value } = await reader.read();
                            if (done) { break; }
                            const chunk = decoder.decode(value, { stream: true });
                            accumulatedContent += chunk;
                            setStreamingAssistantText(accumulatedContent);
                        }
                    } catch (readError: any) {
                        if (readError.name === 'AbortError') {
                            console.log("ℹ️ Lectura del stream abortada durante handleModalCloseAndAssistantResponse.");
                        } else {
                            throw readError;
                        }
                    }
                };
                await readStream();
                setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                setStreamingAssistantText(null);
                setLoading(false);
            }
        } catch (error: any) {
            if (error.name === 'AbortError') {
                if (accumulatedContent.trim().length > 0) {
                    setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                } else {
                    setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('Has pausado la respuesta'), isEphemeral: true, originalContent: t('Has pausado la respuesta') }]);
                }
            } else {
                console.error('❌ Error generating assistant response after modal:', error);
                setMessages(prev => {
                    const newMessages = [...prev];
                    const errorContactKey = assistantName.toLowerCase() + 'Page.contactError';
                    const errorPartialKey = assistantName.toLowerCase() + 'Page.processErrorPartial';
                    if (!accumulatedContent.trim()) {
                        newMessages.push({ role: assistantName.toLowerCase() as Role, content: t(errorContactKey), originalContent: t(errorContactKey) });
                    } else {
                        newMessages.push({ role: assistantName.toLowerCase() as Role, content: accumulatedContent + "\n\n" + t(errorPartialKey), originalContent: accumulatedContent + "\n\n" + t(errorPartialKey) });
                    }
                    return newMessages;
                });
            }
            setStreamingAssistantText(null);
            setLoading(false);
        } finally {
            abortControllerRef.current = null;
        }
    };

    const handleRegenerateStream = async (messageId: number, contentToRegenerate: string) => {
        if (!user || !user.id) {
            console.error('Error: Usuario no autenticado para regenerar mensaje.');
            return;
        }

        const userMessageIndex = messages.findLastIndex((m, i) => m.role === 'user' && i < messageId);
        if (userMessageIndex === -1) {
            console.error('No se encontró el mensaje de usuario original para regenerar.');
            return;
        }
        const originalUserMessage = messages[userMessageIndex];
    
        setMessages(prev => prev.filter((_, idx) => idx !== messageId && idx !== userMessageIndex));
    
        setLoading(true);
        setStreamingAssistantText(null);
        let accumulatedContent = '';
        const controller = new AbortController();
        abortControllerRef.current = controller;
    
        try {
            const prevHistory = messages.slice(0, userMessageIndex).filter(m => m.role === 'user' || m.role === assistantName.toLowerCase())
                .map(m => ({
                    role: m.role,
                    content: typeof m.content === 'string'
                        ? m.content
                        : m.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(' ')
                }));
        
            const originalUserPrompt = typeof originalUserMessage.content === 'string'
                ? originalUserMessage.content
                : originalUserMessage.content.map(part => (part as { text: string }).text).join(' ');
        
            const body: { prompt: string; userId: string; history: any[]; } = {
                prompt: originalUserPrompt,
                userId: user.id,
                history: prevHistory,
            };
        
            const res = await fetch('/api/thalia', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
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
                setShowActionModal(actionResponse);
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
                setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                setStreamingAssistantText(null);
                setLoading(false);
            }
        } catch (error: any) {
            if (error.name === 'AbortError') {
                if (accumulatedContent.trim().length > 0) {
                    setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                } else {
                    setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('Has pausado la respuesta'), isEphemeral: true, originalContent: t('Has pausado la respuesta') }]);
                }
            } else {
                console.error('❌ Error fetching stream:', error);
                setMessages(prev => {
                    const newMessages = [...prev];
                    const errorKey = accumulatedContent.trim() ? 'thaliaPage.processErrorPartial' : 'thaliaPage.contactError';
                    const errorText = accumulatedContent.trim() ? accumulatedContent + "\n\n" + t(errorKey) : t(errorKey);
                    newMessages.push({ role: assistantName.toLowerCase() as Role, content: errorText, originalContent: errorText });
                    return newMessages;
                });
            }
            setStreamingAssistantText(null);
            setLoading(false);
        } finally {
            abortControllerRef.current = null;
        }
    };

    const handleNewChat = () => {
        setMessages([]);
        setHistoryItems([]);
        setStreamingAssistantText(null);
        setSelectedImage(null);
        setShowActionModal(null);
        setRegeneratingMessage(null);
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            abortControllerRef.current = null;
        }
        if (isMobile) {
            setShowMobileSidebar(false);
        }
        setIsInputCentered(true);
        setHasSentFirstMessage(false);
        initialWelcomeMessage.current = getRandomWelcomeMessage();
    };

    const scrollToMessage = (index: number) => {
        const messageElement = messageRefs[index]?.current;
        const container = scrollRef.current;
        if (messageElement && container) {
            const relativeOffset = messageElement.offsetTop - container.offsetTop;
            container.scrollTo({ top: relativeOffset - 40, behavior: 'smooth' });
            if (isMobile) {
                setShowMobileSidebar(false);
            }
        }
    };
    
    // Aquí está la función centralizada que maneja el envío de mensajes, ahora es un callback
    // que se pasará a ThaliaBar. Se ha modificado para aceptar un valor y archivos.
    const handleSendMessage = async (value: string, files: File[]) => {
        const trimmedValue = value || '';
        if (!trimmedValue && files.length === 0) return;
        if (!isLoaded || !user || !user.id) {
            setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('maraPage.authError') }]);
            return;
        }
        if (!hasSentFirstMessage) {
            setHasSentFirstMessage(true);
        }
        setIsInputCentered(false);
        const currentUserId = user.id;
        let userMessage: ChatMessageWithFile;
        const contentParts: ContentPart[] = [];
        const messageFileAttachments: { name: string; type: string; previewUrl?: string; }[] = [];
        const filesToSend: { base64: string; name: string; type: string; }[] = [];
        if (trimmedValue) {
            contentParts.push({ type: 'text', text: trimmedValue });
        }
        if (files.length > 0) {
            const fileReadingPromises = files.map(file => {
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
            try {
                const resolvedFiles = await Promise.all(fileReadingPromises);
                resolvedFiles.forEach(fileData => {
                    filesToSend.push({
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
        userMessage = {
            role: 'user',
            content: contentParts,
            fileAttachments: messageFileAttachments.length > 0 ? messageFileAttachments : undefined,
        };
        setMessages(prev => [...prev, userMessage]);
        setLoading(true);
        setStreamingAssistantText(null);
        let accumulatedContent = '';
        const controller = new AbortController();
        abortControllerRef.current = controller;
        try {
            const prevHistory = messages.slice(-10).filter(m => m.role === 'user' || m.role === assistantName.toLowerCase())
                .map(m => ({
                    role: m.role,
                    content: typeof m.content === 'string' ? m.content : m.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(' ')
                }));
            const body: { prompt: string; userId: string; history: any[]; files?: { base64: string; name: string; type: string; }[]; } = {
                prompt: trimmedValue,
                userId: currentUserId,
                history: prevHistory,
            };
            if (filesToSend.length > 0) {
                body.files = filesToSend;
            }
            const res = await fetch('/api/thalia', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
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
                setShowActionModal(actionResponse);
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
                setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                setStreamingAssistantText(null);
                setLoading(false);
                if (trimmedValue && trimmedValue.length > 8) {
                    const summary = summarizeMessage(trimmedValue);
                    setHistoryItems(prev => [...prev, { summary, index: messages.length }]);
                }
            }
        } catch (error: any) {
            if (error.name === 'AbortError') {
                if (accumulatedContent.trim().length > 0) {
                    setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                } else {
                    setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('Has pausado la respuesta'), isEphemeral: true, originalContent: t('Has pausado la respuesta') }]);
                }
            } else {
                console.error('❌ Error fetching stream:', error);
                setMessages(prev => {
                    const newMessages = [...prev];
                    const errorKey = accumulatedContent.trim() ? 'thaliaPage.processErrorPartial' : 'thaliaPage.contactError';
                    const errorText = accumulatedContent.trim() ? accumulatedContent + "\n\n" + t(errorKey) : t(errorKey);
                    newMessages.push({ role: assistantName.toLowerCase() as Role, content: errorText, originalContent: errorText });
                    return newMessages;
                });
            }
            setStreamingAssistantText(null);
            setLoading(false);
        } finally {
            abortControllerRef.current = null;
        }
    };
    
    // Eliminar esta función ya que su lógica se maneja ahora dentro del componente hijo ThaliaBar.
    // const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    //     if (e.key === 'Enter' && !e.shiftKey) {
    //         e.preventDefault();
    //         const value = e.currentTarget.value.trim();
    //         if (!loading && !streamingAssistantText && !regeneratingMessage) {
    //             if (value || attachedFiles.length > 0) {
    //                 handleSubmit({ preventDefault: () => {} } as React.FormEvent, value, attachedFiles);
    //             }
    //         }
    //     }
    // };

    if (!isLoaded) {
        return (
            <div style={{ display: 'flex', height: '100vh', background: pageBg, justifyContent: 'center', alignItems: 'center' }}>
                Cargando asistente...
            </div>
        );
    }

    if (!user) {
        return (
            <div style={{ display: 'flex', height: '100vh', background: pageBg, justifyContent: 'center', alignItems: 'center' }}>
                {t('thaliaPage.notAuthenticated')}
            </div>
        );
    }

    const allMessagesToRender = [...messages];
    if (regeneratingMessage) {
        allMessagesToRender.push({ role: assistantName.toLowerCase() as Role, content: regeneratingMessage.content, isEphemeral: true });
    }
    const ephemeralMessageColor = darkMode ? '#7a7a7a' : '#999999';

    const titleGradient = {
        background: 'linear-gradient(90deg, #4B0082, #800080, #BA55D3)',
        WebkitBackgroundClip: 'text',
        WebkitTextFillColor: 'transparent',
    };
    
    const welcomeMessageText = initialWelcomeMessage.current;
    const dynamicMessage = welcomeMessageText
        ? (welcomeMessageText.includes("Me alegro de verte") || welcomeMessageText.includes("¿En qué puedo ayudarte?") || welcomeMessageText.includes("¿En qué puedo ayudar?")) && displayedUserName
            ? `${welcomeMessageText}, ${displayedUserName}`
            : welcomeMessageText
        : 'Cargando...';

    return (
        <>
            <div style={{ display: 'flex', height: '100vh', background: pageBg, color: textColor, fontFamily: `'Inter', 'Segoe UI', sans-serif`, borderRadius: isMobile ? '0' : '1rem', overflow: 'hidden', boxShadow: isMobile ? 'none' : '0 8px 30px rgba(0,0,0,0.2)', flexDirection: isMobile ? 'column' : 'row' }}>
                {isMobile && !showMobileSidebar && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '1rem', borderBottom: `1px solid ${borderColor}`, flexShrink: 0 }}>
                        <button onClick={() => setShowMobileSidebar(true)} style={{ background: 'none', border: 'none', color: textColor, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <Menu size={24} />
                            <span style={{ fontSize: '1.2rem', fontWeight: 600 }}>{assistantName}</span>
                        </button>
                    </div>
                )}
                <ThaliaSidebar
                    assistantName={assistantName}
                    historyItems={historyItems}
                    handleNewChat={handleNewChat}
                    scrollToMessage={scrollToMessage}
                    isMobile={isMobile}
                    showMobileSidebar={showMobileSidebar}
                    setShowMobileSidebar={setShowMobileSidebar}
                    isLoaded={isLoaded}
                    user={user}
                />
                <section style={{ flex: 1, display: isMobile && showMobileSidebar ? 'none' : 'flex', flexDirection: 'column', padding: '2.5rem 3rem', paddingTop: isMobile ? '1rem' : '2.5rem', width: '100%', minWidth: 0, overflow: 'hidden', position: 'relative' }}>
                    
                    {/* Contenedor del mensaje inicial "Hola, soy Thalia" */}
                    <div
                        style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            right: 0,
                            bottom: isInputCentered ? '250px' : '0',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'center',
                            alignItems: 'center',
                            pointerEvents: 'none',
                            zIndex: 1,
                            transition: 'all 0.5s ease-in-out',
                        }}
                    >
                        <AnimatePresence>
                            {isInputCentered && !hasSentFirstMessage && (
                                <motion.div
                                    initial={{ opacity: 0, y: 10 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: -10 }}
                                    transition={{ duration: 0.5, ease: "easeInOut" }}
                                    style={{
                                        textAlign: 'center',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        alignItems: 'center',
                                        gap: '1rem',
                                    }}
                                >
                                    {/* Imagen de Thalia con el efecto de línea de corte */}
                                    <div style={{ position: 'relative', width: '200px', height: '300px' }}>
                                        <ImageNext src={ThaliaImage} alt="Thalia Avatar" width={200} height={300} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'center bottom' }} />
                                        <div style={{
                                            content: '""',
                                            position: 'absolute',
                                            bottom: 0,
                                            left: 0,
                                            width: '100%',
                                            height: '1px',
                                            background: darkMode ? `linear-gradient(to right, rgba(255,255,255,0) 0%, rgba(255,255,255,0.6) 25%, rgba(255,255,255,0.9) 50%, rgba(255,255,255,0.6) 75%, rgba(255,255,255,0) 100%)` : `linear-gradient(to right, rgba(139,0,206,0) 0%, rgba(128,0,128,0.6) 25%, rgba(186,85,211,0.9) 50%, rgba(128,0,128,0.6) 75%, rgba(139,0,206,0) 100%)`,
                                            filter: 'blur(0.5px)',
                                            pointerEvents: 'none',
                                        }} />
                                    </div>
                                    <h1
                                        style={{
                                            fontSize: '2.8rem',
                                            fontWeight: 800,
                                            letterSpacing: '-0.03em',
                                            opacity: 0.8,
                                            ...(!darkMode && titleGradient),
                                        }}
                                    >
                                        {dynamicMessage}
                                    </h1>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>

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
                                                        <FidgetSpinner size={42} color={darkMode ? '#A78BFA' : '#8B5CF6'} />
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
                                                <ImageNext src={ThaliaImage} alt="Thalia Icon" width={36} height={36} style={{ display: 'block', objectFit: 'contain', width: '100%', height: '100%' }} />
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
                                                            handleRegenerateStream(i, messageToRegenerate.originalContent);
                                                        } else {
                                                            alert(t('chatActions.noOriginalContentToRegenerate') || "No hay contenido original para regenerar.");
                                                        }
                                                    }}
                                                    onShare={(contentToShare) => { if (navigator.share) { navigator.share({ title: t('thaliaPage.shareTitle') || 'Message from Thalia', text: contentToShare, }).catch((error) => console.error('Error al compartir:', error)); } else { navigator.clipboard.writeText(contentToShare); } }}
                                                    currentUserFeedback={msg.userFeedback}
                                                    onSendFeedback={(id, feedback) => { setMessages(prev => prev.map((message, idx) => idx === id ? { ...message, userFeedback: feedback } : message)); console.log(`Feedback for message ${id}: ${feedback}`); }}
                                                    onSaveToBrain={saveToBrain}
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
                                                    <FidgetSpinner size={42} color={darkMode ? '#A78BFA' : '#8B5CF6'} />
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
                                            <ImageNext src={ThaliaImage} alt="Thalia Icon" width={36} height={36} style={{ display: 'block', objectFit: 'contain', width: '100%', height: '100%' }} />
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
                                    }}>
                                        {streamingAssistantText ? (
                                            <MarkdownMessage text={streamingAssistantText} />
                                        ) : (
                                            <div style={{ width: '100%', height: '2.4rem' }} />
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                    
                    <ThaliaBar
                        loading={loading}
                        streamingAssistantText={streamingAssistantText}
                        regeneratingMessage={regeneratingMessage}
                        isInputCentered={isInputCentered}
                        hasSentFirstMessage={hasSentFirstMessage}
                        isMobile={isMobile}
                        t={t}
                        onSendMessage={handleSubmit}
                        onCancelResponse={handleCancelResponse}
                    />

                </section>
                
                <ActionModalManager modalState={showActionModal} onModalAction={handleModalCloseAndAssistantResponse} t={t} modalBg={modalBg} />
                
                {selectedImage && (
                    <div style={{ position: 'fixed', top: 0, left: 0, width: '100%', height: '100%', backgroundColor: 'rgba(0, 0, 0, 0.85)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 200, backdropFilter: 'blur(5px)', animation: 'fadeIn 0.3s forwards' }} onClick={() => setSelectedImage(null)}>
                        <style>{`@keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } } @keyframes zoomIn { from { transform: scale(0.9); opacity: 0.8; } to { transform: scale(1); opacity: 1; } }`}</style>
                        <img src={selectedImage} alt="Vista previa de la imagen" style={{ maxWidth: '90%', maxHeight: '90%', objectFit: 'contain', borderRadius: '0.75rem', boxShadow: '0 8px 30px rgba(0,0,0,0.5)', animation: 'zoomIn 0.3s forwards' }} onClick={(e) => e.stopPropagation()} />
                        <button onClick={() => setSelectedImage(null)} style={{ position: 'absolute', top: isMobile ? '10px' : '20px', right: isMobile ? '10px' : '20px', background: 'rgba(255, 255, 255, 0.2)', border: 'none', borderRadius: '50%', padding: '10px', cursor: 'pointer', color: '#fff', fontSize: '1.5rem', display: 'flex', justifyContent: 'center', alignItems: 'center', transition: 'background-color 0.2s ease' }} onMouseEnter={e => e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.4)'} onMouseLeave={e => e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.2)'}>
                            <XCircle size={30} />
                        </button>
                    </div>
                )}
            </div>
        </>
    );
}