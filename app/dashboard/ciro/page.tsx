'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { Send, Sparkles, Menu, ArrowLeft, Paperclip, Image, XCircle, User2, Bot, Plus, Square } from 'lucide-react';
import { useMessageRefs } from '@/hooks/useMessageRefs';
import { useDarkMode } from '@/context/DarkModeContext';
import MarkdownMessage from '@/components/dashboard/MarkdownMessage';
import { useUser } from '@clerk/nextjs';
import { useLanguage } from '@/context/LanguageContext';
import { ChatMessage, Role, ContentPart } from '@/lib/ai/types';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import ImageNext from 'next/image';
import CiroImage from '@/public/avatars/azulcortado.png';

import MessageActions from '@/components/dashboard/MessageActions';
import type { ActionModalState } from '@/lib/ai/types';
import FidgetSpinner from '@/components/dashboard/FidgetSpinner';
import CiroSidebar from '@/components/dashboard/sidebar/CiroSidebar';
import CiroBar from '@/components/dashboard/barchat/CiroBar';
import ActionModalManager from '@/components/dashboard/modals/ActionModalManager';
import type { ModifiedToolArgs } from '@/components/dashboard/modals/ActionModalManager';
import ChatCiro from '@/components/dashboard/chat/ChatCiro';

// 🟢 1. IMPORTAMOS EL CONTEXTO GLOBAL DEL WORKFLOW
import { useWorkflow } from '@/context/WorkflowContext';

interface ChatMessageWithFile extends ChatMessage {
    fileAttachments?: {
        name: string;
        type: string;
        previewUrl?: string;
    }[];
    isEphemeral?: boolean;
    userFeedback?: 'like' | 'dislike' | null;
    originalContent?: string;
    workflow?: any; // 🟢 Mejora integrada: Soporte para objetos workflow en el mensaje
}

// Interfaz para la sesión de chat
interface ChatSession {
    id: string;
    summary: string;
    isPinned: boolean; 
    // ... otras propiedades de la sesión
}

export default function CiroPage() {
    const { darkMode } = useDarkMode();
    const { user, isLoaded } = useUser();
    const { t } = useLanguage();

    // 🟢 2. CONSUMIMOS EL CONTEXTO (ESTADO GLOBAL)
    const { droppedWorkflow, clearDroppedWorkflow } = useWorkflow();

    const assistantName = "Ciro";
    const savedMessagesStoreKey = 'ciro';

    const [messages, setMessages] = useState<ChatMessageWithFile[]>([]);
    const [chatSessions, setChatSessions] = useState<ChatSession[]>([]); 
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
    const [isSessionLoading, setIsSessionLoading] = useState(false);
    const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);

    // 🟢 ESTADO PARA EL SPINNER DE LA CARD
    const [processingWorkflowId, setProcessingWorkflowId] = useState<string | null>(null);

    const welcomeMessages = [
        { text: "Hola, soy Ciro.", weight: 55 },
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
        return "Hola, soy Ciro.";
    };

    const initialWelcomeMessage = useRef<string | null>(null);
    const messagesRef = useRef(messages);
    const hasUnsavedMessages = useRef(false);

    useEffect(() => {
        messagesRef.current = messages;
        hasUnsavedMessages.current = true;
    }, [messages]);

    // Función de ordenación para poner las sesiones fijadas primero
    const sortChatSessions = (sessions: ChatSession[]) => {
        return sessions.sort((a, b) => (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0));
    };

    const handlePinSession = async (sessionId: string, currentPinnedState: boolean) => {
        if (!user || !user.id) return;
        const newPinnedState = !currentPinnedState;

        setChatSessions(prevSessions => {
            const updatedSessions = prevSessions.map(session => 
                session.id === sessionId ? { ...session, isPinned: newPinnedState } : session
            );
            return sortChatSessions(updatedSessions);
        });

        try {
            const res = await fetch(`/api/chat-sessions/pin`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessionId: sessionId, userId: user.id, isPinned: newPinnedState }),
            });
            if (!res.ok) {
                const responseText = await res.text();
                let errorData;
                try { errorData = JSON.parse(responseText); } catch (e) { errorData = responseText; }
                console.error('❌ Error pin:', errorData);
            }
        } catch (err) { console.error('❌ Error de red pin:', err); }
    };
    
    const fetchChatSessions = useCallback(async () => {
        if (!user || !user.id) { setIsSessionLoading(false); return; }
        setIsSessionLoading(true);
        try {
            const res = await fetch(`/api/chat-sessions?userId=${user.id}&assistantName=${assistantName}`);
            const result = await res.json();
            if (res.ok) setChatSessions(sortChatSessions(result.data || []));
        } catch (err) { console.error('Error fetching sessions:', err); } finally { setIsSessionLoading(false); }
    }, [user, assistantName]);

    const saveChatSession = useCallback(async () => {
        if (!messagesRef.current || messagesRef.current.length === 0 || !user?.id || !hasUnsavedMessages.current) return;
        let summaryPayload = {};
        if (!currentSessionId) {
            const firstUserMessage = messagesRef.current.find(m => m.role === 'user');
            const userPrompt = firstUserMessage ? (typeof firstUserMessage.content === 'string' ? firstUserMessage.content : firstUserMessage.content.find(p => p.type === 'text')?.text || 'Conversación sin título') : 'Conversación sin título';
            try {
                const res = await fetch('/api/ciro-summary', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ prompt: userPrompt }),
                });
                if (res.ok) { const summaryData = await res.json(); summaryPayload = { summary: summaryData.summary }; }
            } catch (err) { console.error('Error summary:', err); return; }
        }
        const currentSession = chatSessions.find(s => s.id === currentSessionId);
        const isPinned = currentSession ? currentSession.isPinned : false;

        try {
            const saveRes = await fetch('/api/chat-sessions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessionId: currentSessionId, userId: user.id, assistantName, messages: messagesRef.current, isPinned, ...summaryPayload }),
            });
            if (saveRes.ok) {
                const newSession = await saveRes.json();
                if (newSession.data?.id && !currentSessionId) setCurrentSessionId(newSession.data.id);
            }
            hasUnsavedMessages.current = false;
        } catch (err) { console.error('Error saving session:', err); }
    }, [user, currentSessionId, assistantName, chatSessions]);

    const loadChatSession = async (sessionId: string) => {
        setLoading(true); setMessages([]);
        if (!user?.id) { setLoading(false); return; }
        try {
            const res = await fetch(`/api/chat-sessions/${sessionId}?userId=${user.id}`);
            const { data: loadedData } = await res.json();
            if (loadedData) {
                setMessages(loadedData.messages); setCurrentSessionId(sessionId);
                setShowMobileSidebar(false); setIsInputCentered(false); setHasSentFirstMessage(true);
            }
        } catch (err) { console.error('Error loading session:', err); } finally { setLoading(false); }
    };

    const handleDeleteSession = async (sessionId: string) => {
        if (!user?.id) return;
        try {
            const res = await fetch(`/api/chat-sessions/${sessionId}?userId=${user.id}`, { method: 'DELETE' });
            if (res.ok) {
                setChatSessions(prev => prev.filter(s => s.id !== sessionId));
                if (sessionId === currentSessionId) handleNewChat();
            }
        } catch (err) { console.error('Error deleting session:', err); }
    };
    
    useEffect(() => {
        const loadUserName = async () => {
            if (isLoaded && user?.id) {
                try {
                    const response = await fetch(`/api/brain?userId=${user.id}&storeKey=${savedMessagesStoreKey}`);
                    const data = await response.json();
                    if (response.ok) {
                        const settingsItem = data.items.find((item: any) => item.source === 'general-settings' && item.type === 'text');
                        if (settingsItem?.content) {
                            const parsed = JSON.parse(settingsItem.content);
                            setDisplayedUserName(parsed.userName || user.fullName || user.firstName);
                        } else setDisplayedUserName(user.fullName || user.firstName);
                    }
                } catch (error) { setDisplayedUserName(user.fullName || user.firstName); }
            } else if (isLoaded && !user) setDisplayedUserName(null);
        };
        loadUserName();
    }, [isLoaded, user, savedMessagesStoreKey]);

    useEffect(() => { if (isLoaded && user?.id) fetchChatSessions(); }, [isLoaded, user?.id, fetchChatSessions]);
    useEffect(() => { return () => { saveChatSession(); }; }, [saveChatSession]);

    useEffect(() => {
        const handleBeforeUnload = async () => { if (messagesRef.current.length > 0) await saveChatSession(); };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => { window.removeEventListener('beforeunload', handleBeforeUnload); };
    }, [saveChatSession]);

    useEffect(() => {
        const saveAndFetch = async () => { await saveChatSession(); await fetchChatSessions(); };
        const delaySave = setTimeout(() => { if (messages.length > 0 && hasUnsavedMessages.current) saveAndFetch(); }, 3000);
        return () => clearTimeout(delaySave);
    }, [messages, currentSessionId, saveChatSession, fetchChatSessions]);

    useEffect(() => {
        if (isLoaded && initialWelcomeMessage.current === null) initialWelcomeMessage.current = getRandomWelcomeMessage();
    }, [isLoaded]);

    const primaryColor = '#3B82F6';
    const ciroGradient = 'linear-gradient(135deg, #3B82F6, #60A5FA)';
    const userBubbleBg = ciroGradient;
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
            if (!event.matches) setShowMobileSidebar(false);
        };
        setIsMobile(mediaQuery.matches);
        mediaQuery.addEventListener('change', handleMediaQueryChange);
        return () => mediaQuery.removeEventListener('change', handleMediaQueryChange);
    }, []);

    useEffect(() => {
        if (messages.length > 0) { setIsInputCentered(false); setHasSentFirstMessage(true); }
        else { setIsInputCentered(true); setHasSentFirstMessage(false); }
    }, [messages.length]);

    const saveToBrain = async (text: string, messageIndex?: number) => {
        if (!user?.id) return;
        const body = { userId: user.id, storeKey: savedMessagesStoreKey, type: 'text', title: `Mensaje de ${assistantName} - ${new Date().toLocaleTimeString()}`, content: text, source: `chat-${assistantName.toLowerCase()}`, category: null, fileUrl: null, position: 0, createdAt: new Date().toISOString() };
        try { await fetch('/api/brain', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch (err) { console.error('Brain Error:', err); }
    };

    const handleStreamEnd = useCallback(async (assistantResponse: string) => {
        if (!user?.id) return;
        const summary = await fetch('/api/summarize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ textToSummarize: assistantResponse }) })
            .then(res => res.json()).then(data => data.summary).catch(() => 'No se pudo generar un resumen.');
        console.log("📝 Resumen Interno Generado:", summary);
        const summaryMessage = { role: 'assistant' as Role, content: `**Resumen interno:** ${summary}`, isInternalSummary: true };
        setMessages(prev => {
            const updatedHistory = [...prev, summaryMessage];
            localStorage.setItem(`chatHistory_${user.id}_${assistantName}`, JSON.stringify(updatedHistory));
            return updatedHistory;
        });
    }, [user, assistantName]);
    
    // 🟢 handleSubmit ACTUALIZADO PARA INYECTAR WORKFLOW
    const handleSubmit = async (value: string, files: File[], workflowData?: any) => {
        const trimmedValue = value || '';
        if (!trimmedValue && files.length === 0 && !workflowData) return;
        if (!isLoaded || !user?.id) { setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('maraPage.authError') }]); return; }
        if (!hasSentFirstMessage) setHasSentFirstMessage(true);
        setIsInputCentered(false);
    
        const currentUserId = user.id;
        const contentParts: ContentPart[] = [];
        const messageFileAttachments: any[] = [];
        const filesToSend: any[] = [];
    
        if (trimmedValue) contentParts.push({ type: 'text', text: trimmedValue });
    
        if (files.length > 0) {
            try {
                const resolvedFiles = await Promise.all(files.map(file => new Promise<any>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onloadend = () => resolve({ base64: reader.result as string, name: file.name, type: file.type, previewUrl: file.type.startsWith('image/') ? reader.result : undefined });
                    reader.onerror = reject; reader.readAsDataURL(file);
                })));
                resolvedFiles.forEach(f => {
                    filesToSend.push({ base64: f.base64, name: f.name, type: f.type });
                    messageFileAttachments.push({ name: f.name, type: f.type, previewUrl: f.previewUrl });
                });
            } catch (err) { setLoading(false); return; }
        }
    
        // 🟢 INYECCIÓN DE LA DATA DEL WORKFLOW EN EL MENSAJE LOCAL
        const userMessage: ChatMessageWithFile = {
            role: 'user',
            content: contentParts,
            fileAttachments: messageFileAttachments.length > 0 ? messageFileAttachments : undefined,
            workflow: workflowData 
        };
    
        const updatedMessagesWithUser = [...messages, userMessage];
        setMessages(updatedMessagesWithUser);
        setLoading(true); setStreamingAssistantText(null);
        let accumulatedContent = '';
        const controller = new AbortController(); abortControllerRef.current = controller;
    
        try {
            // 🟢 DECISIÓN DE RUTA: Si hay workflowData, vamos al nuevo endpoint ejecutor
            const targetApi = workflowData ? '/api/ciro/workflow-executor' : '/api/ciro';

            const historyToSend = updatedMessagesWithUser.map(m => ({
                role: m.role,
                content: typeof m.content === 'string' ? m.content : m.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(' ')
            }));

            const body: any = { 
                prompt: trimmedValue, 
                userId: currentUserId, 
                history: historyToSend,
                workflow: workflowData // 👈 Pasamos el objeto completo para el procesador especializado
            };
            if (filesToSend.length > 0) body.files = filesToSend;
    
            const res = await fetch(targetApi, { 
                method: 'POST', 
                headers: { 'Content-Type': 'application/json' }, 
                body: JSON.stringify(body), 
                signal: controller.signal 
            });

            if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
            
            const contentType = res.headers.get('content-type');
            if (contentType?.includes('application/json')) {
                setShowActionModal(await res.json()); setLoading(false); return;
            } else {
                const reader = res.body!.getReader(); const decoder = new TextDecoder();
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    const chunk = decoder.decode(value, { stream: true });
                    accumulatedContent += chunk; setStreamingAssistantText(accumulatedContent);
                }
                setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                handleStreamEnd(accumulatedContent); setStreamingAssistantText(null);
            }
        } catch (error: any) {
            if (error.name === 'AbortError') {
                if (accumulatedContent.trim().length > 0) setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                else setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('Has pausado la respuesta'), isEphemeral: true, originalContent: t('Has pausado la respuesta') }]);
            }
        } finally { abortControllerRef.current = null; setLoading(false); setProcessingWorkflowId(null); }
    };
    
    const handleCancelResponse = () => {
        if (abortControllerRef.current) { abortControllerRef.current.abort(); setLoading(false); setStreamingAssistantText(null); }
        if (regeneratingMessage) { setRegeneratingMessage(null); setMessages(prev => prev.map((msg, i) => i === regeneratingMessage.id ? { ...msg, content: regeneratingMessage.content } : msg)); }
    };

    const handleModalCloseAndAssistantResponse = async (status: 'confirmed' | 'cancelled', modifiedArgs?: ModifiedToolArgs, originalModalState?: ActionModalState) => {
        setShowActionModal(null);
        if (!user?.id || !originalModalState) { setLoading(false); return; }
        setLoading(true); setStreamingAssistantText(null);
        let accumulatedContent = '';
        const controller = new AbortController(); abortControllerRef.current = controller;

        try {
            const historyToSend = messages.map(m => ({ role: m.role, content: typeof m.content === 'string' ? m.content : m.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(' ') }));
            let requestBody = status === 'cancelled' 
                ? { prompt: `El usuario ha cancelado la acción '${originalModalState.functionName}'.`, userId: user.id, history: historyToSend, isModalCancelled: true }
                : { prompt: `El usuario ha confirmado la acción '${originalModalState.functionName}'.`, userId: user.id, history: historyToSend, isModalConfirmation: true, confirmedAction: { functionName: originalModalState.functionName, arguments: modifiedArgs || originalModalState.arguments } };

            const res = await fetch('/api/ciro', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(requestBody), signal: controller.signal });
            const contentType = res.headers.get('content-type');
            if (contentType?.includes('application/json')) { setShowActionModal(await res.json()); setLoading(false); return; }
            const reader = res.body!.getReader(); const decoder = new TextDecoder();
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                accumulatedContent += decoder.decode(value, { stream: true }); setStreamingAssistantText(accumulatedContent);
            }
            setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
            handleStreamEnd(accumulatedContent); setStreamingAssistantText(null);
        } catch (error: any) { /* handle error */ } finally { abortControllerRef.current = null; setLoading(false); }
    };

    const handleRegenerateStream = async (messageId: number, contentToRegenerate: string) => {
        if (!user?.id) return;
        const userMessageIndex = messages.findLastIndex((m, i) => m.role === 'user' && i < messageId);
        if (userMessageIndex === -1) return;
        const originalUserMessage = messages[userMessageIndex];
        setMessages(prev => prev.filter((_, idx) => idx !== messageId && idx !== userMessageIndex));
        setLoading(true); setStreamingAssistantText(null);
        let accumulatedContent = '';
        const controller = new AbortController(); abortControllerRef.current = controller;

        try {
            const prevHistory = messages.slice(0, userMessageIndex + 1);
            const originalUserPrompt = typeof originalUserMessage.content === 'string' ? originalUserMessage.content : originalUserMessage.content.map(part => (part as { text: string }).text).join(' ');
            const res = await fetch('/api/ciro', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: originalUserPrompt, userId: user.id, history: prevHistory }), signal: controller.signal });
            const contentType = res.headers.get('content-type');
            if (contentType?.includes('application/json')) { setShowActionModal(await res.json()); setLoading(false); return; }
            const reader = res.body!.getReader(); const decoder = new TextDecoder();
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                accumulatedContent += decoder.decode(value, { stream: true }); setStreamingAssistantText(accumulatedContent);
            }
            setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
            handleStreamEnd(accumulatedContent); setStreamingAssistantText(null);
        } catch (error: any) { /* handle error */ } finally { abortControllerRef.current = null; setLoading(false); }
    };

    const handleNewChat = async () => {
        if (messages.length > 0) await saveChatSession();
        setMessages([]); setStreamingAssistantText(null); setSelectedImage(null); setShowActionModal(null); setRegeneratingMessage(null);
        if (abortControllerRef.current) abortControllerRef.current.abort();
        if (isMobile) setShowMobileSidebar(false);
        setIsInputCentered(true); setHasSentFirstMessage(false); initialWelcomeMessage.current = getRandomWelcomeMessage();
        setCurrentSessionId(null); await fetchChatSessions();
    };

    const scrollToMessage = (index: number) => {
        const messageElement = messageRefs[index]?.current; const container = scrollRef.current;
        if (messageElement && container) {
            container.scrollTo({ top: messageElement.offsetTop - container.offsetTop - 40, behavior: 'smooth' });
            if (isMobile) setShowMobileSidebar(false);
        }
    };

    // 🟢 3. MANEJADOR PARA EJECUTAR WORKFLOWS (CON MEJORAS)
    const handleExecuteDroppedWorkflow = (workflow: any) => {
        console.log("🚀 Ejecutando workflow desde chat:", workflow.title || workflow.name);
        const prompt = `Ejecutar workflow: ${workflow.title || workflow.name}`;
        
        // Activamos el ID para que ChatCiro muestre el spinner en la card correspondiente
        setProcessingWorkflowId(workflow.id);

        // Enviamos el mensaje pasando el objeto completo como tercer argumento
        handleSubmit(prompt, [], workflow); 
        
        clearDroppedWorkflow();
    };

    if (!isLoaded) return <div style={{ display: 'flex', height: 'calc(100dvh - 4rem)', background: pageBg, justifyContent: 'center', alignItems: 'center' }}>Cargando asistente...</div>;
    if (!user) return <div style={{ display: 'flex', height: 'calc(100dvh - 4rem)', background: pageBg, justifyContent: 'center', alignItems: 'center' }}>{t('ciroPage.notAuthenticated')}</div>;

    const allMessagesToRender = [...messages];
    if (regeneratingMessage) allMessagesToRender.push({ role: assistantName.toLowerCase() as Role, content: regeneratingMessage.content, isEphemeral: true });
    const ephemeralMessageColor = darkMode ? '#7a7a7a' : '#999999';

    const titleGradient = { background: 'linear-gradient(90deg, #001F54, #004AAD, #2E8BFF)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' };
    const welcomeMessageText = initialWelcomeMessage.current;
    const dynamicMessage = welcomeMessageText ? (welcomeMessageText.includes("Me alegro de verte") || welcomeMessageText.includes("¿En qué puedo ayudar?")) && displayedUserName ? `${welcomeMessageText}, ${displayedUserName}` : welcomeMessageText : 'Cargando...';

    return (
        <>
            <div style={{ display: 'flex', height: 'calc(100dvh - 4rem)', background: pageBg, color: textColor, fontFamily: `'Inter', 'Segoe UI', sans-serif`, borderRadius: isMobile ? '0' : '1rem', overflow: 'hidden', boxShadow: isMobile ? 'none' : '0 8px 30px rgba(0,0,0,0.2)', flexDirection: isMobile ? 'column' : 'row' }}>
                {isMobile && !showMobileSidebar && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '1rem', borderBottom: `1px solid ${borderColor}`, flexShrink: 0 }}>
                        <button onClick={() => setShowMobileSidebar(true)} style={{ background: 'none', border: 'none', color: textColor, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <Menu size={24} /> <span style={{ fontSize: '1.2rem', fontWeight: 600 }}>{assistantName}</span>
                        </button>
                    </div>
                )}
                <CiroSidebar assistantName={assistantName} chatSessions={chatSessions} isSessionLoading={isSessionLoading} handleNewChat={handleNewChat} loadChatSession={loadChatSession} onDeleteSession={handleDeleteSession} onPinSession={handlePinSession} isMobile={isMobile} showMobileSidebar={showMobileSidebar} setShowMobileSidebar={setShowMobileSidebar} isLoaded={isLoaded} user={user} />
                <section style={{ flex: 1, display: isMobile && showMobileSidebar ? 'none' : 'flex', flexDirection: 'column', paddingTop: isMobile ? '1rem' : '2.5rem', width: '100%', minWidth: 0, overflow: 'hidden', position: 'relative' }}>
                    <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: isInputCentered ? '250px' : '0', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', pointerEvents: 'none', zIndex: 1, transition: 'all 0.5s ease-in-out' }}>
                        <AnimatePresence>
                            {isInputCentered && !hasSentFirstMessage && (
                                <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.5, ease: "easeInOut" }} style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem' }}>
                                    <div style={{ position: 'relative', width: '200px', height: '300px' }}>
                                        <ImageNext src={CiroImage} alt="Ciro Avatar" width={200} height={300} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'center bottom' }} />
                                        <div style={{ content: '""', position: 'absolute', bottom: 0, left: 0, width: '100%', height: '1px', background: darkMode ? `linear-gradient(to right, rgba(255,255,255,0) 0%, rgba(255,255,255,0.6) 25%, rgba(255,255,255,0.9) 50%, rgba(255,255,255,0.6) 75%, rgba(255,255,255,0) 100%)` : `linear-gradient(to right, rgba(0,31,84,0) 0%, rgba(0,74,173,0.6) 25%, rgba(46,139,255,0.9) 50%, rgba(0,74,173,0.6) 75%, rgba(0,31,84,0) 100%)`, filter: 'blur(0.5px)', pointerEvents: 'none' }} />
                                    </div>
                                    <h1 style={{ fontSize: '2.8rem', fontWeight: 800, letterSpacing: '-0.03em', opacity: 0.8, ...(!darkMode && titleGradient) }}>{dynamicMessage}</h1>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>

                    <ChatCiro
                        messages={messages}
                        streamingAssistantText={streamingAssistantText}
                        regeneratingMessage={regeneratingMessage}
                        loading={loading}
                        assistantName={assistantName}
                        isInputCentered={isInputCentered}
                        hasSentFirstMessage={hasSentFirstMessage}
                        isMobile={isMobile}
                        darkMode={darkMode}
                        ephemeralMessageColor={ephemeralMessageColor}
                        userBubbleBg={userBubbleBg}
                        userBubbleText={userBubbleText}
                        assistantBubbleText={assistantBubbleText}
                        userIconColor={userIconColor}
                        onRegenerate={handleRegenerateStream}
                        onShare={() => {}}
                        onSendFeedback={() => {}}
                        onSaveToBrain={saveToBrain}
                        setSelectedImage={setSelectedImage}
                        messageRefs={messageRefs}
                        scrollRef={scrollRef}
                        primaryColor={primaryColor}
                        t={t}
                        userId={user.id}
                        setMessages={setMessages}
                        // 🟢 PROPS DEL WORKFLOW PASADAS AL CHAT
                        processingWorkflowId={processingWorkflowId} 
                    />
                    
                    <CiroBar
                        loading={loading}
                        streamingAssistantText={streamingAssistantText}
                        regeneratingMessage={regeneratingMessage}
                        isInputCentered={isInputCentered}
                        hasSentFirstMessage={hasSentFirstMessage}
                        isMobile={isMobile}
                        t={t}
                        onSendMessage={handleSubmit}
                        onCancelResponse={handleCancelResponse}
                        droppedWorkflow={droppedWorkflow}
                        onExecuteWorkflow={handleExecuteDroppedWorkflow}
                        onClearWorkflow={clearDroppedWorkflow}
                    />

                </section>
                
                <ActionModalManager modalState={showActionModal} onModalAction={handleModalCloseAndAssistantResponse} t={t} modalBg={modalBg} />
                
                {selectedImage && (
                    <div style={{ position: 'fixed', top: 0, left: 0, width: '100%', height: '100%', backgroundColor: 'rgba(0, 0, 0, 0.85)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 200, backdropFilter: 'blur(5px)', animation: 'fadeIn 0.3s forwards' }} onClick={() => setSelectedImage(null)}>
                        <style>{`@keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } } @keyframes zoomIn { from { transform: scale(0.9); opacity: 0.8; } to { transform: scale(1); opacity: 1; } }`}</style>
                        <img src={selectedImage} alt="Preview" style={{ maxWidth: '90%', maxHeight: '90%', objectFit: 'contain', borderRadius: '0.75rem', boxShadow: '0 8px 30px rgba(0,0,0,0.5)', animation: 'zoomIn 0.3s forwards' }} onClick={(e) => e.stopPropagation()} />
                        <button onClick={() => setSelectedImage(null)} style={{ position: 'absolute', top: isMobile ? '10px' : '20px', right: isMobile ? '10px' : '20px', background: 'rgba(255, 255, 255, 0.2)', border: 'none', borderRadius: '50%', padding: '10px', cursor: 'pointer', color: '#fff', display: 'flex', justifyContent: 'center', alignItems: 'center' }}><XCircle size={30} /></button>
                    </div>
                )}
            </div>
        </>
    );
}