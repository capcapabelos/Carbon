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
        // Ordena: si b.isPinned es true (1) y a.isPinned es false (0), b va antes de a.
        // Si ambos son false, mantiene el orden relativo (asumiendo que el array ya está ordenado cronológicamente).
        return sessions.sort((a, b) => (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0));
    };

    // FUNCIÓN CLAVE IMPLEMENTADA: Lógica para fijar/desfijar una sesión
    const handlePinSession = async (sessionId: string, currentPinnedState: boolean) => {
        if (!user || !user.id) return;

        const newPinnedState = !currentPinnedState;

        // 1. ACTUALIZA Y REORDENA EL ESTADO LOCAL INMEDIATAMENTE
        setChatSessions(prevSessions => {
            const updatedSessions = prevSessions.map(session => 
                session.id === sessionId 
                    ? { ...session, isPinned: newPinnedState } 
                    : session
            );
            
            // ¡ESTO GARANTIZA LA SUBIDA/BAJADA INMEDIATA EN LA UI!
            return sortChatSessions(updatedSessions);
        });

        // 2. Lógica de persistencia (Llamada a la API para actualizar el estado en el backend)
        try {
            const res = await fetch(`/api/chat-sessions/pin`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    sessionId: sessionId,
                    userId: user.id,
                    isPinned: newPinnedState,
                }),
            });

            if (!res.ok) {
                // CORRECCIÓN PARA EL SYNTAXERROR: Leemos el cuerpo del stream una sola vez como texto.
                const responseText = await res.text();
                let errorData;
                
                try {
                    // Intentamos parsear el texto como JSON.
                    errorData = JSON.parse(responseText); 
                } catch (jsonError) {
                    // Si el parseo falla (porque no es JSON), usamos el texto simple.
                    errorData = responseText; 
                }
                
                console.error('❌ Error al actualizar el estado de pin (Status:', res.status, '):', errorData.error || errorData || 'Error desconocido del servidor');
            }
        } catch (err) {
            console.error('❌ Error de red al fijar la sesión:', err);
        }
    };
    
    // Nueva función para obtener las sesiones
    const fetchChatSessions = useCallback(async () => {
        if (!user || !user.id) {
            setIsSessionLoading(false);
            return;
        }
        setIsSessionLoading(true);
        try {
            const res = await fetch(`/api/chat-sessions?userId=${user.id}&assistantName=${assistantName}`);
            const result = await res.json();

            if (!res.ok) {
                console.error('Error al obtener sesiones:', result.error);
            } else {
                setChatSessions(sortChatSessions(result.data || [])); // <-- Ordenar al cargar
            }
        } catch (err) {
            console.error('Error de red al obtener sesiones:', err);
        } finally {
            setIsSessionLoading(false);
        }
    }, [user, assistantName]);

    // Nueva función para guardar o actualizar la sesión
    const saveChatSession = useCallback(async () => {
        if (!messagesRef.current || messagesRef.current.length === 0 || !user?.id || !hasUnsavedMessages.current) {
            return;
        }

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

                if (!res.ok) {
                    const errorData = await res.json();
                    console.error('Error al generar el resumen:', errorData.error);
                    return;
                }

                const summaryData = await res.json();
                summaryPayload = { summary: summaryData.summary };
            } catch (err) {
                console.error('Error al generar el resumen:', err);
                return;
            }
        }
        
        // Obtener el estado 'isPinned' actual para la sesión
        const currentSession = chatSessions.find(s => s.id === currentSessionId);
        const isPinned = currentSession ? currentSession.isPinned : false;

        try {
            const saveRes = await fetch('/api/chat-sessions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    sessionId: currentSessionId,
                    userId: user.id,
                    assistantName: assistantName,
                    messages: messagesRef.current,
                    isPinned: isPinned, // <-- Se incluye el estado del pin al guardar/actualizar
                    ...summaryPayload,
                }),
            });

            if (!saveRes.ok) {
                const errorData = await saveRes.json();
                console.error('Error al guardar la sesión de chat:', errorData.error);
                return;
            }

            const newSession = await saveRes.json();

            if (newSession.data && newSession.data.id) {
                if (!currentSessionId) {
                    setCurrentSessionId(newSession.data.id);
                }
            } else {
                console.error('La respuesta del servidor no contenía un ID de sesión válido:', newSession);
            }
            hasUnsavedMessages.current = false;

        } catch (err) {
            console.error('Error de red al guardar la sesión:', err);
        }
    }, [user, currentSessionId, assistantName, chatSessions]); // Dependencia 'chatSessions' añadida

    // Nueva función para cargar una sesión específica
    const loadChatSession = async (sessionId: string) => {
        setLoading(true);
        setMessages([]);

        if (!user || !user.id) {
            console.error('Error: Usuario no autenticado o ID no disponible para cargar la sesión.');
            setLoading(false);
            return;
        }

        try {
            const res = await fetch(`/api/chat-sessions/${sessionId}?userId=${user.id}`);
            const { data: loadedData, error } = await res.json();

            if (error) {
                console.error('Error al cargar sesión:', error);
            } else {
                setMessages(loadedData.messages);
                setCurrentSessionId(sessionId);
                setShowMobileSidebar(false);
                setIsInputCentered(false);
                setHasSentFirstMessage(true);
            }
        } catch (err) {
            console.error('Error de red al cargar sesión:', err);
        } finally {
            setLoading(false);
        }
    };

    // Nueva función para eliminar una sesión
    const handleDeleteSession = async (sessionId: string) => {
        if (!user || !user.id) return;

        try {
            const res = await fetch(`/api/chat-sessions/${sessionId}?userId=${user.id}`, {
                method: 'DELETE',
            });

            if (!res.ok) {
                const errorData = await res.json();
                console.error('Error al eliminar la sesión de chat:', errorData.error);
                return;
            }

            setChatSessions(prevSessions => prevSessions.filter(session => session.id !== sessionId));

            if (sessionId === currentSessionId) {
                handleNewChat();
            }
        } catch (err) {
            console.error('Error de red al eliminar la sesión:', err);
        }
    };
    
    // ... (El resto de useEffects, loadUserName, fetchChatSessions, saveChatSession, etc., sin cambios) ...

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
    }, [isLoaded, user, savedMessagesStoreKey]);

    useEffect(() => {
        if (isLoaded && user?.id) {
            fetchChatSessions();
        }
    }, [isLoaded, user?.id, fetchChatSessions]);

    useEffect(() => {
        return () => {
            saveChatSession();
        };
    }, [saveChatSession]);

    useEffect(() => {
        const handleBeforeUnload = async () => {
            if (messagesRef.current.length > 0) {
                await saveChatSession();
            }
        };

        window.addEventListener('beforeunload', handleBeforeUnload);

        return () => {
            window.removeEventListener('beforeunload', handleBeforeUnload);
        };
    }, [saveChatSession]);

    useEffect(() => {
        const saveAndFetch = async () => {
            await saveChatSession();
            await fetchChatSessions();
        };

        const delaySave = setTimeout(() => {
            if (messages.length > 0 && hasUnsavedMessages.current) {
                saveAndFetch();
            }
        }, 3000);

        return () => clearTimeout(delaySave);
    }, [messages, currentSessionId, saveChatSession, fetchChatSessions]);


    useEffect(() => {
        if (isLoaded && initialWelcomeMessage.current === null) {
            initialWelcomeMessage.current = getRandomWelcomeMessage();
        }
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

    // ⭐ Lógica principal de procesamiento al finalizar el streaming
    const handleStreamEnd = useCallback(async (assistantResponse: string) => {
        if (!user?.id) return;

        // Realiza la llamada asíncrona a la API de resumen
        const summary = await fetch('/api/summarize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ textToSummarize: assistantResponse }),
        })
        .then(res => res.json())
        .then(data => data.summary)
        .catch(err => {
            console.error('❌ Error al generar el resumen de la respuesta del asistente:', err);
            return 'No se pudo generar un resumen.';
        });

        // ⭐ Aquí se agrega el console.log para mostrar el resumen en la terminal
        console.log("📝 Resumen Interno Generado:", summary);

        const summaryMessage = {
            role: 'assistant' as Role,
            content: `**Resumen interno:** ${summary}`,
            isInternalSummary: true, // Marcado como efímero para no mostrarlo en la UI
        };

        // Usa una actualización de estado funcional para asegurar que siempre tienes el historial más reciente
        setMessages(prev => {
            const updatedHistory = [...prev, summaryMessage];
            // Guarda el historial completo en localStorage
            localStorage.setItem(`chatHistory_${user.id}_${assistantName}`, JSON.stringify(updatedHistory));
            return updatedHistory;
        });

        console.log('✅ Resumen asíncrono de la respuesta del asistente guardado.');
    }, [user, assistantName]);
    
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
    
        // ⭐ CORRECCIÓN CLAVE: Actualizamos el estado con el nuevo mensaje del usuario ANTES de enviar.
        // Esto asegura que `messages` en la siguiente llamada a `fetch` esté actualizado.
        const updatedMessagesWithUser = [...messages, userMessage];
        setMessages(updatedMessagesWithUser);
    
        setLoading(true);
        setStreamingAssistantText(null);
        let accumulatedContent = '';
        const controller = new AbortController();
        abortControllerRef.current = controller;
    
        try {
            // ⭐ Ahora, en lugar de filtrar, usamos el historial completo del estado `updatedMessagesWithUser`.
            const historyToSend = updatedMessagesWithUser.map(m => ({
                role: m.role,
                content: typeof m.content === 'string' ? m.content : m.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(' ')
            }));
    
            // ⭐ Debugging: Log para verificar lo que se envía
            console.log('Enviando el siguiente historial a la API:', historyToSend);
    
            const body: { prompt: string; userId: string; history: any[]; files?: { base64: string; name: string; type: string; }[]; } = {
                prompt: trimmedValue,
                userId: currentUserId,
                history: historyToSend,
            };
            if (filesToSend.length > 0) {
                body.files = filesToSend;
            }
    
            const res = await fetch('/api/ciro', {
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
    
                // ⭐ Manejo del final del stream
                setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                handleStreamEnd(accumulatedContent);
                setStreamingAssistantText(null);
                setLoading(false);
            }
        } catch (error: any) {
            if (error.name === 'AbortError') {
                if (accumulatedContent.trim().length > 0) {
                    setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                } else {
                    // 🔥 Lógica de inserción del mensaje de pausa (si no hay contenido) - ÚNICO LUGAR
                    setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('Has pausado la respuesta'), isEphemeral: true, originalContent: t('Has pausado la respuesta') }]);
                }
            } else {
                console.error('❌ Error generating assistant response:', error);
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
        } finally {
            abortControllerRef.current = null;
        }
    };
    
    // 🛠️ CORRECCIÓN APLICADA: Lógica para manejar la pausa del streaming
    // Se elimina la inserción condicional del mensaje efímero (Causa #1 del duplicado).
    const handleCancelResponse = () => {
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            
            // ❌ ELIMINADO: Lógica de inserción duplicada (se deja que el `catch` de `handleSubmit` la maneje)
            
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
            console.error('Error: Usuario no autenticado, ID no disponible o estado original del modal faltante.');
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
            // ⭐ CORRECCIÓN: Envía el historial completo, incluyendo los resúmenes.
            const historyToSend = messages.map(m => ({
                role: m.role,
                content: typeof m.content === 'string' ? m.content : m.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(' ')
            }));
            
            let requestBody: any;
            if (status === 'cancelled') {
                requestBody = {
                    prompt: `El usuario ha cancelado la acción de herramienta '${originalModalState.functionName}'.`,
                    userId: currentUserId,
                    history: historyToSend,
                    isModalCancelled: true,
                };
            } else {
                const internalPrompt = `El usuario ha confirmado la acción de herramienta '${originalModalState.functionName}'.`;
                requestBody = {
                    prompt: internalPrompt,
                    userId: currentUserId,
                    history: historyToSend,
                    isModalConfirmation: true,
                    confirmedAction: {
                        functionName: originalModalState.functionName,
                        arguments: modifiedArgs || originalModalState.arguments,
                    },
                    files: filesToSendProcessed,
                };
            }
            const res = await fetch('/api/ciro', {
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
                            if (done) break;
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
                handleStreamEnd(accumulatedContent);
                setStreamingAssistantText(null);
                setLoading(false);
            }
        } catch (error: any) {
            if (error.name === 'AbortError') {
                if (accumulatedContent.trim().length > 0) {
                    setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                } else {
                    // 🔥 Lógica de inserción del mensaje de pausa (si no hay contenido) - ÚNICO LUGAR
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
            // ⭐ CORRECCIÓN: Envía el historial completo hasta el punto de la regeneración.
            const prevHistory = messages.slice(0, userMessageIndex + 1); // Incluye el mensaje del usuario que se va a regenerar
            
            const originalUserPrompt = typeof originalUserMessage.content === 'string'
                ? originalUserMessage.content
                : originalUserMessage.content.map(part => (part as { text: string }).text).join(' ');
            
            // ⭐ Debugging: Log para verificar lo que se envía al regenerar
            console.log('Enviando historial completo para regeneración a la API:', prevHistory);
            
            const body: { prompt: string; userId: string; history: any[]; } = {
                prompt: originalUserPrompt,
                userId: user.id,
                history: prevHistory,
            };

            const res = await fetch('/api/ciro', {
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
                handleStreamEnd(accumulatedContent);
                setStreamingAssistantText(null);
                setLoading(false);
            }
        } catch (error: any) {
            if (error.name === 'AbortError') {
                if (accumulatedContent.trim().length > 0) {
                    setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent, originalContent: accumulatedContent }]);
                } else {
                    // 🔥 Lógica de inserción del mensaje de pausa (si no hay contenido) - ÚNICO LUGAR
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

    const handleNewChat = async () => {
        if (messages.length > 0) {
            await saveChatSession();
        }
        setMessages([]);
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
        setCurrentSessionId(null);
        await fetchChatSessions();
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

    // 🟢 3. MANEJADOR PARA EJECUTAR WORKFLOWS (Click en Play)
    const handleExecuteDroppedWorkflow = (workflow: any) => {
        console.log("🚀 Ejecutando workflow desde chat:", workflow.title || workflow.name);
        // Construimos un prompt automático para que el agente ejecute el workflow
        const prompt = `Ejecutar workflow: ${workflow.title || workflow.name}`;
        
        // Enviamos el mensaje
        handleSubmit(prompt, []); 
        
        // Limpiamos la barra
        clearDroppedWorkflow();
    };

    if (!isLoaded) {
        return (
            <div style={{ display: 'flex', height: 'calc(100dvh - 4rem)', background: pageBg, justifyContent: 'center', alignItems: 'center' }}>
                Cargando asistente...
            </div>
        );
    }

    if (!user) {
        return (
            <div style={{ display: 'flex', height: 'calc(100dvh - 4rem)', background: pageBg, justifyContent: 'center', alignItems: 'center' }}>
                {t('ciroPage.notAuthenticated')}
            </div>
        );
    }

    const allMessagesToRender = [...messages];
    if (regeneratingMessage) {
        allMessagesToRender.push({ role: assistantName.toLowerCase() as Role, content: regeneratingMessage.content, isEphemeral: true });
    }
    const ephemeralMessageColor = darkMode ? '#7a7a7a' : '#999999';

    const titleGradient = {
        background: 'linear-gradient(90deg, #001F54, #004AAD, #2E8BFF)',
        WebkitBackgroundClip: 'text',
        WebkitTextFillColor: 'transparent',
    };
    
    const welcomeMessageText = initialWelcomeMessage.current;
    const dynamicMessage = welcomeMessageText
        ? (welcomeMessageText.includes("Me alegro de verte") || welcomeMessageText.includes("¿En qué puedo ayudar?")) && displayedUserName
            ? `${welcomeMessageText}, ${displayedUserName}`
            : welcomeMessageText
        : 'Cargando...';

    return (
        <>
            <div style={{ display: 'flex', height: 'calc(100dvh - 4rem)', background: pageBg, color: textColor, fontFamily: `'Inter', 'Segoe UI', sans-serif`, borderRadius: isMobile ? '0' : '1rem', overflow: 'hidden', boxShadow: isMobile ? 'none' : '0 8px 30px rgba(0,0,0,0.2)', flexDirection: isMobile ? 'column' : 'row' }}>
                {isMobile && !showMobileSidebar && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '1rem', borderBottom: `1px solid ${borderColor}`, flexShrink: 0 }}>
                        <button onClick={() => setShowMobileSidebar(true)} style={{ background: 'none', border: 'none', color: textColor, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <Menu size={24} />
                            <span style={{ fontSize: '1.2rem', fontWeight: 600 }}>{assistantName}</span>
                        </button>
                    </div>
                )}
                <CiroSidebar
                    assistantName={assistantName}
                    chatSessions={chatSessions} // Estado tipado y ordenado
                    isSessionLoading={isSessionLoading}
                    handleNewChat={handleNewChat}
                    loadChatSession={loadChatSession}
                    onDeleteSession={handleDeleteSession}
                    onPinSession={handlePinSession} // <-- FUNCIÓN DE PIN CORREGIDA AÑADIDA AQUÍ
                    isMobile={isMobile}
                    showMobileSidebar={showMobileSidebar}
                    setShowMobileSidebar={setShowMobileSidebar}
                    isLoaded={isLoaded}
                    user={user}
                />
                <section style={{ flex: 1, display: isMobile && showMobileSidebar ? 'none' : 'flex', flexDirection: 'column', paddingTop: isMobile ? '1rem' : '2.5rem', width: '100%', minWidth: 0, overflow: 'hidden', position: 'relative' }}>
                    
                    {/* Contenedor del mensaje inicial "Hola, soy Ciro" */}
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
                                    {/* Imagen de Ciro con el efecto de línea de corte */}
                                    <div style={{ position: 'relative', width: '200px', height: '300px' }}>
                                        <ImageNext src={CiroImage} alt="Ciro Avatar" width={200} height={300} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'center bottom' }} />
                                        <div style={{
                                            content: '""',
                                            position: 'absolute',
                                            bottom: 0,
                                            left: 0,
                                            width: '100%',
                                            height: '1px',
                                            background: darkMode ? `linear-gradient(to right, rgba(255,255,255,0) 0%, rgba(255,255,255,0.6) 25%, rgba(255,255,255,0.9) 50%, rgba(255,255,255,0.6) 75%, rgba(255,255,255,0) 100%)` : `linear-gradient(to right, rgba(0,31,84,0) 0%, rgba(0,74,173,0.6) 25%, rgba(46,139,255,0.9) 50%, rgba(0,74,173,0.6) 75%, rgba(0,31,84,0) 100%)`,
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
                        onShare={(contentToShare) => { /* ... */ }}
                        onSendFeedback={(id, feedback) => { /* ... */ }}
                        onSaveToBrain={saveToBrain}
                        setSelectedImage={setSelectedImage}
                        messageRefs={messageRefs}
                        scrollRef={scrollRef}
                        primaryColor={primaryColor}
                        t={t}
                        // ⭐ Add the missing props here
                        userId={user.id}
                        setMessages={setMessages}
                    />
                    
                    {/* 🟢 4. PASAMOS LAS PROPS DEL WORKFLOW A CIROBAR */}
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
                        
                        // 🔥 NUEVAS PROPS CONECTADAS AL CONTEXTO
                        droppedWorkflow={droppedWorkflow}
                        onExecuteWorkflow={handleExecuteDroppedWorkflow}
                        onClearWorkflow={clearDroppedWorkflow}
                    />

                </section>
                
                <ActionModalManager modalState={showActionModal} onModalAction={handleModalCloseAndAssistantResponse} t={t} modalBg={modalBg} />
                
                {selectedImage && (
                    <div style={{ position: 'fixed', top: 0, left: 0, width: '100%', height: '100%', backgroundColor: 'rgba(0, 0, 0, 0.85)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 200, backdropFilter: 'blur(5px)', animation: 'fadeIn 0.3s forwards' }} onClick={() => setSelectedImage(null)}>
                        <style>{`@keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } } @keyframes zoomIn { from { transform: scale(0.9); opacity: 0.8; } to { transform: scale(1); opacity: 1; } }`}</style>
                        <img src={selectedImage} alt="Image preview" style={{ maxWidth: '90%', maxHeight: '90%', objectFit: 'contain', borderRadius: '0.75rem', boxShadow: '0 8px 30px rgba(0,0,0,0.5)', animation: 'zoomIn 0.3s forwards' }} onClick={(e) => e.stopPropagation()} />
                        <button onClick={() => setSelectedImage(null)} style={{ position: 'absolute', top: isMobile ? '10px' : '20px', right: isMobile ? '10px' : '20px', background: 'rgba(255, 255, 255, 0.2)', border: 'none', borderRadius: '50%', padding: '10px', cursor: 'pointer', color: '#fff', fontSize: '1.5rem', display: 'flex', justifyContent: 'center', alignItems: 'center', transition: 'background-color 0.2s ease' }} onMouseEnter={e => e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.4)'} onMouseLeave={e => e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.2)'}>
                            <XCircle size={30} />
                        </button>
                    </div>
                )}
            </div>
        </>
    );
}