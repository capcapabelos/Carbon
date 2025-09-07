'use client';

import { useState, useRef, useEffect } from 'react';
import { Send, Sparkles, Menu, ArrowLeft, Paperclip, Image, XCircle, User2, Plus, Square } from 'lucide-react';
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
import MaraImage from '@/public/avatars/turquesacortado.png';
import FidgetSpinner from '@/components/dashboard/FidgetSpinner'; // Asegúrate de que este componente exista

import MessageActions from '@/components/dashboard/MessageActions';
import type { ActionModalState } from '@/lib/ai/types';
import DriveLogo from '@/public/logos/drive.png';

// Componentes de Modales
import CalendarEventModal from '@/components/dashboard/modals/CalendarEventModal';
import GmailDraftModal from '@/components/dashboard/modals/GmailDraftModal';
import ShopifyProductModal from '@/components/dashboard/modals/ShopifyProductModal';
import GoogleDriveUploadModal from '@/components/dashboard/modals/GoogleDriveUploadModal';
import InstagramPostModal from '@/components/dashboard/modals/InstagramPostModal';
import FacebookPagePostModal from '@/components/dashboard/modals/FacebookPagePostModal';
import LinkedInPostModal from '@/components/dashboard/modals/LinkedInPostModal';
import NotionPageModal from '@/components/dashboard/modals/NotionPageModal';
import SendGmailEmailModal from '@/components/dashboard/modals/SendGmailEmailModal';
import ShopifyProductStockModal from '@/components/dashboard/modals/ShopifyProductStockModal';
import ShopifyProductPriceModal from '@/components/dashboard/modals/ShopifyProductPriceModal';
import GoogleDriveShareFileModal from '@/components/dashboard/modals/GoogleDriveShareFileModal';
import GoogleDriveCreateFolderModal from '@/components/dashboard/modals/GoogleDriveCreateFolderModal';
import NotionPageUpdateModal from '@/components/dashboard/modals/NotionPageUpdateModal';
import ViralTrendFinderModal from '@/components/dashboard/modals/ViralTrendFinderModal';
import ImageGenerationModal from '@/components/dashboard/modals/ImageGenerationModal';
import SendEmailCampaignModal from '@/components/dashboard/modals/SendEmailCampaignModal';
import SocialMediaPostModal from '@/components/dashboard/modals/SocialMediaPostModal';
import ContentGeneratorModal from '@/components/dashboard/modals/ContentGeneratorModal';
import PlannerModal from '@/components/dashboard/modals/PlannerModal';
import MarketingStrategyModal from '@/components/dashboard/modals/MarketingStrategyModal';
import BusinessDocumentGeneratorModal from '@/components/dashboard/modals/BusinessDocumentGeneratorModal';
import HRProcessCreatorModal from '@/components/dashboard/modals/HRProcessCreatorModal';
import FinancialReportGeneratorModal from '@/components/dashboard/modals/FinancialReportGeneratorModal';
import FinancialReporterModal from '@/components/dashboard/modals/FinancialReporterModal';
import LinkedInSenderModal from '@/components/dashboard/modals/LinkedInSenderModal';
import TargetAudienceAnalyzerModal from '@/components/dashboard/modals/TargetAudienceAnalyzerModal';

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

interface ModifiedToolArgs {
    summary?: string;
    start_time?: string;
    end_time?: string;
    description?: string;
    location?: string;
    attendees?: string[];
    to?: string | string[];
    subject?: string;
    body?: string;
    cc?: string | string[];
    bcc?: string | string[];
    attachments?: Array<{ filename: string; content: string }>;
    name?: string;
    price?: number;
    productId?: string;
    newStock?: number;
    newPrice?: number;
    file_id?: string;
    recipient_email?: string;
    role?: string;
    folder_name?: string;
    parent_folder_id?: string;
    page_id?: string;
    new_content?: string;
    properties_to_update?: any;
    platform?: string;
    category?: string;
    limit?: number;
    prompt?: string;
    style?: string;
    count?: number;
    campaignType?: string;
    mediaUrl?: string;
    postType?: string;
    contentType?: string;
    topic?: string;
    length?: string;
    keywords?: string;
    tone?: string;
    planType?: string;
    duration?: string;
    specifics?: string;
    scriptType?: string;
    productService?: string;
    customerProfile?: string;
    objective?: string;
    documentType?: string;
    clientName?: string;
    projectName?: string;
    amount?: number;
    specificTerms?: string;
    processType?: string;
    department?: string;
    period?: string;
    includeDetails?: string;
    destination?: string;
    duration_days?: number;
    interests?: string[];
    budget_level?: string;
    assets_data?: { name: string; value: number }[];
    liabilities_data?: { name: string; value: number }[];
    report_date?: string;
}

interface ActionModalManagerProps {
    modalState: ActionModalState | null;
    onModalAction: (
        status: 'confirmed' | 'cancelled',
        modifiedArgs?: ModifiedToolArgs,
        originalModalState?: ActionModalState
    ) => void;
    t: (key: string, options?: Record<string, any>) => string;
}

const ActionModalManager: React.FC<ActionModalManagerProps> = ({ modalState, onModalAction, t }) => {
    if (!modalState) return null;

    const modalPropsFromTool = modalState.result || {};
    const initialArgsToPass = modalPropsFromTool.initialArgs || modalState.arguments || {};
    const actionDetailsToPass = modalPropsFromTool.actionDetails || {};

    const ModalComponents: { [key: string]: React.ComponentType<any> } = {
        createGoogleCalendarEvent: CalendarEventModal,
        createGmailDraft: GmailDraftModal,
        createShopifyProduct: ShopifyProductModal,
        uploadGoogleDriveFile: GoogleDriveUploadModal,
        createInstagramPost: InstagramPostModal,
        createFacebookPagePost: FacebookPagePostModal,
        createLinkedInPost: LinkedInPostModal,
        createNotionPage: NotionPageModal,
        sendGmailEmail: SendGmailEmailModal,
        updateShopifyProductStock: ShopifyProductStockModal,
        updateShopifyProductPrice: ShopifyProductPriceModal,
        shareGoogleDriveFile: GoogleDriveShareFileModal,
        createGoogleDriveFolder: GoogleDriveCreateFolderModal,
        updateNotionPage: NotionPageUpdateModal,
        viralTrendFinder: ViralTrendFinderModal,
        imageGeneration: ImageGenerationModal,
        campaignEmailGenerator: SendEmailCampaignModal,
        abandonedCartEmailGenerator: SendEmailCampaignModal,
        winBackFlowEmailGenerator: SendEmailCampaignModal,
        postPurchaseFlowEmailGenerator: SendEmailCampaignModal,
        facebookAdsWriter: SocialMediaPostModal,
        xPostGenerator: SocialMediaPostModal,
        faqGenerator: ContentGeneratorModal,
        productManualGenerator: ContentGeneratorModal,
        blogPostWriter: ContentGeneratorModal,
        seoBlogWriter: ContentGeneratorModal,
        youtubeScriptWriter: ContentGeneratorModal,
        productDescriptionWriter: ContentGeneratorModal,
        scheduleCreator: PlannerModal,
        marketingStrategyGenerator: MarketingStrategyModal,
        socialMediaStrategy: MarketingStrategyModal,
        salesContractGenerator: BusinessDocumentGeneratorModal,
        financialReporter: FinancialReporterModal,
        linkedInSender: LinkedInSenderModal,
        reelsScriptWriter: SocialMediaPostModal,
        tikTokWriter: SocialMediaPostModal,
        marketingBuddy: PlannerModal,
        salesForecaster: FinancialReporterModal,
    };

    const SpecificModal = ModalComponents[modalState.functionName];

    if (!SpecificModal) {
        console.warn(`No modal component defined for function: ${modalState.functionName}. Closing modal.`);
        return null;
    }

    const detailsToPass = modalState.result && modalState.result.action_details ? modalState.result.action_details : {};

    return (
        <SpecificModal
            isOpen={true}
            onConfirm={(modifiedArgs: ModifiedToolArgs) => onModalAction('confirmed', modifiedArgs, modalState)}
            onCancel={() => onModalAction('cancelled', undefined, modalState)}
            actionDetails={detailsToPass}
            initialArgs={initialArgsToPass}
            t={t}
        />
    );
};

export default function MaraPage() {
    const { darkMode } = useDarkMode();
    const { user, isLoaded } = useUser();
    const { t } = useLanguage();

    const assistantName = "Mara";
    const storeKey = 'blue';

    const [messages, setMessages] = useState<ChatMessageWithFile[]>([]);
    const [historyItems, setHistoryItems] = useState<{ summary: string; index: number }[]>([]);
    const [loading, setLoading] = useState(false);
    const [streamingAssistantText, setStreamingAssistantText] = useState<string | null>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    const messageRefs = useMessageRefs(messages.length + (streamingAssistantText ? 1 : 0) + (messages.filter(m => m.role === 'user' && m.fileAttachments).length));
    const abortControllerRef = useRef<AbortController | null>(null);

    const [saveAnimationStatus, setSaveAnimationStatus] = useState<{ [key: number]: boolean }>({});
    const [isMobile, setIsMobile] = useState(false);
    const [showMobileSidebar, setShowMobileSidebar] = useState(false);
    const [showAttachModal, setShowAttachModal] = useState(false);
    const [showActionModal, setShowActionModal] = useState<ActionModalState | null>(null);
    const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
    const [attachedFilePreviews, setAttachedFilePreviews] = useState<string[]>([]);
    const [selectedImage, setSelectedImage] = useState<string | null>(null);
    const [isHoveringProTools, setIsHoveringProTools] = useState(false);
    const [inputValue, setInputValue] = useState('');
    const [displayedUserName, setDisplayedUserName] = useState<string | null>(null);

    // Estado para la regeneración
    const [regeneratingMessage, setRegeneratingMessage] = useState<{ id: number; content: string } | null>(null);

    // Estados para la animación de la barra de entrada
    const [isInputCentered, setIsInputCentered] = useState(messages.length === 0);
    const [hasSentFirstMessage, setHasSentFirstMessage] = useState(false);

    // Opciones de mensajes de bienvenida con sus pesos
    const welcomeMessages = [
        { text: "Hola, soy Mara.", weight: 55 },
        { text: "Me alegro de verte", weight: 20 },
        { text: "¿En qué puedo ayudarte?", weight: 15 },
        { text: "¿Por dónde empezamos?", weight: 10 },
        { text: "Cuando quieras.", weight: 10 },
        { text: "¿En qué puedo ayudar?", weight: 15 },
    ];

    // Función para seleccionar un mensaje de bienvenida aleatorio
    const getRandomWelcomeMessage = () => {
        const totalWeight = welcomeMessages.reduce((sum, msg) => sum + msg.weight, 0);
        let randomNum = Math.random() * totalWeight;

        for (const msg of welcomeMessages) {
            if (randomNum < msg.weight) {
                return msg.text;
            }
            randomNum -= msg.weight;
        }
        return "Hola, soy Mara."; // Fallback
    };

    const initialWelcomeMessage = useRef<string | null>(null);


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

    // Efecto para cargar el nombre de usuario
    useEffect(() => {
        const loadUserName = async () => {
            if (isLoaded && user?.id) {
                try {
                    const response = await fetch(`/api/brain?userId=${user.id}&storeKey=${storeKey}`);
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
    }, [isLoaded, user, storeKey]);

    // Generar el mensaje de bienvenida solo una vez cuando el nombre de usuario esté disponible
    useEffect(() => {
        if (isLoaded && initialWelcomeMessage.current === null) {
            initialWelcomeMessage.current = getRandomWelcomeMessage();
        }
    }, [isLoaded]);

    // Controla la animación de la barra de entrada y la visibilidad del mensaje inicial
    useEffect(() => {
        if (messages.length > 0) {
            setIsInputCentered(false);
            setHasSentFirstMessage(true);
        } else {
            setIsInputCentered(true);
            setHasSentFirstMessage(false);
        }
    }, [messages.length]);


    // Lógica de scroll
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

    const primaryColor = '#00CED1';
    const maraGradient = 'linear-gradient(135deg, #00BFFF, #00CED1)';
    const accentColor = darkMode ? '#00A3D9' : '#00AFB2';
    const userBubbleBg = maraGradient;
    const userBubbleText = '#fff';
    const assistantBubbleBg = darkMode ? '#2d3748' : '#fff';
    const assistantBubbleText = darkMode ? '#E0E0E0' : '#374151';
    const assistantBubbleShadow = '0 3px 8px rgba(0,0,0,0.1)';
    const pageBg = darkMode ? '#171717' : '#F9FAFB';
    const sidebarBg = darkMode ? '#1F1F1F' : '#F3F4F6';
    const textColor = darkMode ? '#E0E0E0' : '#374151';
    const borderColor = darkMode ? '#333333' : '#D1D5DB';
    const modalBg = darkMode ? '#2d3748' : '#fff';
    const modalBorder = darkMode ? '#4a5568' : '#e2e8f0';
    const userIconColor = darkMode ? '#888888' : '#777777';

    const saveToBrain = async (text: string, messageIndex: number) => {
        if (!user || !user.id) {
            console.error('Error: Usuario no autenticado o ID no disponible para guardar en Brain.');
            return;
        }
        setSaveAnimationStatus(prev => ({ ...prev, [messageIndex]: true }));
        const body = {
            userId: user.id,
            storeKey: storeKey,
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
            if (data.success) {
                console.log('✅ Guardado en Brain:', text);
            } else {
                console.error('❌ Error guardando en Brain:', data.error);
            }
        } catch (err) {
            console.error('❌ Error de red o al procesar la respuesta al guardar en Brain:', err);
        } finally {
            setTimeout(() => {
                setSaveAnimationStatus(prev => ({ ...prev, [messageIndex]: false }));
            }, 800);
        }
    };

    const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files || []);
        let newFiles = [...attachedFiles];
        let newPreviews = [...attachedFilePreviews];
        for (const file of files) {
            if (newFiles.length >= 3) {
                alert(t('maraPage.maxFilesWarning') || 'You can only attach up to 3 files.');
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
                    // Lógica para seleccionar desde Drive
                    alert('Función de "Añadir desde Drive" en desarrollo.');
                    break;
                case 'web':
                    // Lógica para búsqueda por internet
                    alert('Función de "Búsqueda por internet" en desarrollo.');
                    break;
                case 'generate':
                    // Lógica para generar imagen
                    alert('Función de "Generar Imagen" en desarrollo.');
                    break;
            }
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

        const lastUserMessage = messages.findLast(m => m.role === 'user');
        if (lastUserMessage && inputRef.current) {
            const userQueryText = typeof lastUserMessage.content === 'string'
                ? lastUserMessage.content
                : lastUserMessage.content.map(part => (part as { text: string }).text).join(' ');

            setInputValue(userQueryText);
            inputRef.current.value = userQueryText;
            inputRef.current.style.height = 'auto';
            inputRef.current.style.height = `${inputRef.current.scrollHeight}px`;
            inputRef.current.focus();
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
        if (attachedFiles.length > 0) {
            const fileReadingPromises = attachedFiles.map(file => {
                return new Promise<{ base64: string; name: string; type: string; }>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onloadend = () => {
                        resolve({
                            base64: reader.result as string,
                            name: file.name,
                            type: file.type,
                        });
                    };
                    reader.onerror = reject;
                    reader.readAsDataURL(file);
                });
            });
            const resolvedFiles = await Promise.all(fileReadingPromises);
            filesToSendProcessed.push(...resolvedFiles);
        }
        try {
            const prevHistory = messages.slice(-10).filter(m => m.role === 'user' || m.role === assistantName.toLowerCase()).map(m => ({
                role: m.role,
                content: typeof m.content === 'string' ? m.content : m.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(' ')
            }));
            let requestBody: any;
            if (status === 'cancelled') {
                requestBody = {
                    prompt: `El usuario ha cancelado la acción de herramienta '${originalModalState.functionName}'.`,
                    userId: currentUserId,
                    history: prevHistory,
                    isModalCancelled: true,
                };
            } else {
                const internalPrompt = `El usuario ha confirmado la acción de herramienta '${originalModalState.functionName}'.`;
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
            const res = await fetch('/api/mara', {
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
                console.error('❌ Error generating assistant response after modal:', error);
                setMessages(prev => {
                    const newMessages = [...prev];
                    const errorKey = accumulatedContent.trim() ? 'maraPage.processErrorPartial' : 'maraPage.contactError';
                    const errorText = accumulatedContent.trim() ? accumulatedContent + "\n\n" + t(errorKey) : t(errorKey);
                    newMessages.push({ role: assistantName.toLowerCase() as Role, content: errorText, originalContent: errorText });
                    return newMessages;
                });
            }
            setStreamingAssistantText(null);
            setLoading(false);
        } finally {
            setAttachedFiles([]);
            setAttachedFilePreviews([]);
            abortControllerRef.current = null;
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setShowActionModal(null);
        const value = inputRef.current?.value.trim();
        const trimmedValue = value || '';
        if (!trimmedValue && attachedFiles.length === 0) return;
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

        if (attachedFiles.length > 0) {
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
        if (inputRef.current) {
            inputRef.current.value = '';
            inputRef.current.style.height = 'auto';
            inputRef.current.rows = 1;
        }
        setAttachedFiles([]);
        setAttachedFilePreviews([]);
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
            const res = await fetch('/api/mara', {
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
                    const errorKey = accumulatedContent.trim() ? 'maraPage.processErrorPartial' : 'maraPage.contactError';
                    const errorText = accumulatedContent.trim() ? accumulatedContent + "\n\n" + t(errorKey) : t(errorKey);
                    newMessages.push({ role: assistantName.toLowerCase() as Role, content: errorText, originalContent: errorText });
                    return newMessages;
                });
            }
            setStreamingAssistantText(null);
            setLoading(false);
        } finally {
            setAttachedFiles([]);
            setAttachedFilePreviews([]);
            abortControllerRef.current = null;
        }
    };
    
    const handleRegenerateStream = async (messageId: number, contentToRegenerate: string) => {
        if (!user || !user.id) {
            console.error('Error: Usuario no autenticado para regenerar mensaje.');
            return;
        }
    
        // 1. Borrar el mensaje anterior del asistente y el mensaje de usuario asociado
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
    
            const res = await fetch('/api/mara', {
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
                    const errorKey = accumulatedContent.trim() ? 'maraPage.processErrorPartial' : 'maraPage.contactError';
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
        setSaveAnimationStatus({});
        setStreamingAssistantText(null);
        setAttachedFiles([]);
        setAttachedFilePreviews([]);
        setSelectedImage(null);
        setShowActionModal(null);
        setRegeneratingMessage(null);
        setInputValue('');
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            abortControllerRef.current = null;
        }
        if (isMobile) {
            setShowMobileSidebar(false);
        }
        setIsInputCentered(true);
        setHasSentFirstMessage(false); // Reinicia el estado para que "Hola, soy Mara" pueda aparecer de nuevo
        initialWelcomeMessage.current = getRandomWelcomeMessage(); // Regenerar el mensaje inicial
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

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (!loading && !streamingAssistantText && !regeneratingMessage) {
                handleSubmit(e as unknown as React.FormEvent);
            }
        }
    };

    if (!isLoaded) {
        return (
            <div style={{
                display: 'flex', height: '100vh', background: pageBg, fontFamily: `'Inter', 'Segoe UI', sans-serif`,
                color: textColor, borderRadius: '1rem', overflow: 'hidden', justifyContent: 'center',
                alignItems: 'center', transition: 'background 0.3s ease, color 0.3s ease',
            }}>
                Cargando asistente...
            </div>
        );
    }

    if (!user) {
        return (
            <div style={{
                display: 'flex', height: '100vh', background: pageBg, fontFamily: `'Inter', 'Segoe UI', sans-serif`,
                color: textColor, borderRadius: '1rem', overflow: 'hidden', justifyContent: 'center',
                alignItems: 'center', transition: 'background 0.3s ease, color 0.3s ease',
            }}>
                {t('maraPage.notAuthenticated')}
            </div>
        );
    }

    const allMessagesToRender = [...messages];
    if (regeneratingMessage) {
        allMessagesToRender.push({ role: assistantName.toLowerCase() as Role, content: regeneratingMessage.content, isEphemeral: true });
    }
    const ephemeralMessageColor = darkMode ? '#7a7a7a' : '#999999';

    // Nuevo gradiente para el título en light mode
    const titleGradient = {
        background: 'linear-gradient(90deg, #006D77, #00B5AD, #40E0D0)',
        WebkitBackgroundClip: 'text',
        WebkitTextFillColor: 'transparent',
    };

    // Frase de bienvenida dinámica
    const welcomeMessageText = initialWelcomeMessage.current;
    const dynamicMessage = welcomeMessageText
        ? (welcomeMessageText.includes("Me alegro de verte") || welcomeMessageText.includes("¿En qué puedo ayudarte?") || welcomeMessageText.includes("¿En qué puedo ayudar?")) && displayedUserName
            ? `${welcomeMessageText}, ${displayedUserName}`
            : welcomeMessageText
        : 'Cargando...';


    return (
        <>
            <div
                style={{
                    display: 'flex',
                    height: '100vh',
                    background: pageBg,
                    color: textColor,
                    fontFamily: `'Inter', 'Segoe UI', sans-serif`,
                    borderRadius: isMobile ? '0' : '1rem',
                    overflow: 'hidden',
                    boxShadow: isMobile ? 'none' : '0 8px 30px rgba(0,0,0,0.2)',
                    flexDirection: isMobile ? 'column' : 'row',
                }}
            >
                {isMobile && !showMobileSidebar && (
                    <div
                        style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '1rem',
                            backgroundColor: pageBg,
                            borderBottom: `1px solid ${borderColor}`,
                            flexShrink: 0,
                        }}
                    >
                        <button
                            onClick={() => setShowMobileSidebar(true)}
                            aria-label="Open chat history"
                            style={{
                                background: 'none', border: 'none', color: textColor, cursor: 'pointer',
                                display: 'flex', alignItems: 'center', gap: '0.5rem',
                            }}
                        >
                            <Menu size={24} />
                            <span style={{ fontSize: '1.2rem', fontWeight: 600 }}>{assistantName}</span>
                        </button>
                    </div>
                )}

                <aside
                    style={{
                        width: isMobile ? '100%' : '300px', minWidth: isMobile ? '100%' : '280px',
                        height: isMobile ? '100vh' : '100%',
                        position: isMobile ? 'fixed' : 'relative',
                        top: 0, left: isMobile ? (showMobileSidebar ? '0' : '-100%') : '0',
                        background: sidebarBg, color: textColor, padding: '2rem 1.5rem',
                        display: 'flex', flexDirection: 'column',
                        borderRight: isMobile ? 'none' : `1px solid ${borderColor}`,
                        transition: 'left 0.3s ease, background 0.3s ease, color 0.3s ease, border-color 0.3s ease',
                        zIndex: 100, boxShadow: isMobile ? '0 0 20px rgba(0,0,0,0.3)' : 'none', flexShrink: 0,
                        overflowY: isMobile ? 'auto' : 'hidden',
                    }}
                >
                    {isMobile && (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.5rem' }}>
                            <button
                                onClick={() => setShowMobileSidebar(false)}
                                aria-label="Close chat history"
                                style={{
                                    background: 'none', border: 'none', color: textColor, cursor: 'pointer',
                                    display: 'flex', alignItems: 'center', gap: '0.5rem',
                                }}
                            >
                                <ArrowLeft size={24} />
                                <span style={{ fontSize: '1.2rem', fontWeight: 600 }}>{t('maraPage.historyTitle')}</span>
                            </button>
                        </div>
                    )}

                    <div>
                        <div
                            style={{
                                width: '100%', height: '160px', backgroundColor: darkMode ? '#2d3748' : '#fff',
                                borderRadius: '1.25rem', marginBottom: '1.5rem', display: 'flex', alignItems: 'center',
                                justifyContent: 'center', fontWeight: 600, fontSize: '1.1rem',
                                color: darkMode ? '#a0aec0' : '#6B7280', boxShadow: '0 4px 10px rgba(0,0,0,0.1)',
                                transition: 'background-color 0.3s ease, color 0.3s ease',
                            }}
                        >
                            [ Mara Image Placeholder ]
                        </div>
                        <h2 style={{ fontSize: '1.75rem', fontWeight: 700, marginBottom: '0.5rem', color: textColor }}>{assistantName}</h2>
                        <p style={{ fontSize: '0.95rem', opacity: 0.9, lineHeight: 1.5, color: textColor }}>
                            {t('maraPage.assistantRole')}
                        </p>
                        <button
                            onClick={handleNewChat}
                            style={{
                                marginTop: '2rem', marginBottom: '1rem', padding: '0.8rem 1.25rem',
                                background: darkMode ? 'rgba(255,255,255,0.1)' : '#fff',
                                color: darkMode ? '#fff' : primaryColor, borderRadius: '0.75rem',
                                border: `1px solid ${darkMode ? '#4a5568' : accentColor}`,
                                fontWeight: 600, cursor: 'pointer', width: '100%', display: 'flex',
                                alignItems: 'center', justifyContent: 'center', gap: '0.5rem',
                                transition: 'all 0.2s ease', boxShadow: '0 2px 8px rgba(0,0,0,0.05)',
                                userSelect: 'none',
                            }}
                            onMouseEnter={e => {
                                e.currentTarget.style.transform = 'translateY(-2px)';
                                e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)';
                            }}
                            onMouseLeave={e => {
                                e.currentTarget.style.transform = 'translateY(0)';
                                e.currentTarget.style.boxShadow = '0 2px 5px rgba(0,0,0,0.05)';
                            }}
                        >
                            <Sparkles size={18} /> {t('maraPage.newChatButton')}
                        </button>
                    </div>

                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', marginTop: '2rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                            <h4 style={{ fontSize: '1rem', fontWeight: 700, color: textColor }}>Mara Pro Tools</h4>
                            <Link
                                href="/dashboard/mara/protools"
                                style={{
                                    fontSize: '0.875rem',
                                    color: textColor,
                                    textDecoration: isHoveringProTools ? 'underline' : 'none',
                                    cursor: 'pointer',
                                    opacity: isHoveringProTools ? 1 : 0.8,
                                    transition: 'opacity 0.2s ease',
                                    userSelect: 'none'
                                }}
                                onMouseEnter={() => setIsHoveringProTools(true)}
                                onMouseLeave={() => setIsHoveringProTools(false)}
                            >
                                Ver Todo
                            </Link>
                        </div>
                        <div
                            style={{
                                flex: 1,
                                overflowY: 'auto',
                                paddingRight: '0.5rem',
                                paddingBottom: '0.5rem',
                                scrollbarWidth: 'thin',
                                scrollbarColor: `${darkMode ? '#4A4A4A' : '#C4C4C4'} transparent`,
                            }}
                        >
                            <ul style={{ listStyle: 'none', padding: 0 }}>
                                {historyItems.map((item, idx) => (
                                    <li key={idx} style={{ marginBottom: '0.75rem' }}>
                                        <button
                                            onClick={() => scrollToMessage(item.index)}
                                            style={{
                                                display: 'block', width: '100%', textAlign: 'left', padding: '0.6rem 0.75rem',
                                                background: 'none', border: 'none', borderRadius: '0.5rem',
                                                color: textColor, fontSize: '0.875rem', cursor: 'pointer',
                                                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                                                transition: 'background-color 0.2s ease, color 0.2s ease', userSelect: 'none',
                                            }}
                                            onMouseEnter={e => {
                                                e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)';
                                                e.currentTarget.style.color = darkMode ? '#FFFFFF' : '#1F2937';
                                            }}
                                            onMouseLeave={e => {
                                                e.currentTarget.style.backgroundColor = 'transparent';
                                                e.currentTarget.style.color = textColor;
                                            }}
                                        >
                                            {item.summary}
                                        </button>
                                    </li>
                                ))}
                                {historyItems.length === 0 && (
                                    <p style={{ fontSize: '0.875rem', color: darkMode ? '#A0A0A0' : '#6B7280' }}>
                                        No hay historial de chat.
                                    </p>
                                )}
                            </ul>
                        </div>
                    </div>
                </aside>

                <section
                    style={{
                        flex: 1,
                        display: isMobile && showMobileSidebar ? 'none' : 'flex',
                        flexDirection: 'column',
                        padding: isMobile ? '1rem' : '2.5rem 3rem',
                        paddingTop: isMobile ? '1rem' : '2.5rem',
                        background: pageBg,
                        transition: 'background 0.3s ease',
                        width: '100%', minWidth: 0, overflow: 'hidden', position: 'relative',
                    }}
                >
                    {/* Contenedor del mensaje inicial "Hola, soy Mara" */}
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
                                    {/* Imagen de Mara con el efecto de línea de corte */}
                                    <div style={{ position: 'relative', width: '200px', height: '300px' }}>
                                        <ImageNext src={MaraImage} alt="Mara Avatar" width={200} height={300} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'center bottom' }} />
                                        <div style={{
                                            content: '""',
                                            position: 'absolute',
                                            bottom: 0,
                                            left: 0,
                                            width: '100%',
                                            height: '1px',
                                            background: darkMode ? `linear-gradient(to right, rgba(255,255,255,0) 0%, rgba(255,255,255,0.6) 25%, rgba(255,255,255,0.9) 50%, rgba(255,255,255,0.6) 75%, rgba(255,255,255,0) 100%)` : `linear-gradient(to right, rgba(0,77,97,0) 0%, rgba(64,224,208,0.6) 25%, rgba(192,192,192,0.9) 50%, rgba(64,224,208,0.6) 75%, rgba(0,77,97,0) 100%)`,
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

                    <div
                        ref={scrollRef}
                        style={{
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
                        }}
                    >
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
                                                        <FidgetSpinner size={42} color={darkMode ? '#00A3D9' : '#00AFB2'} />
                                                    </motion.div>
                                                )}
                                            </AnimatePresence>
                                            <motion.div
                                                initial={{ scale: 1 }}
                                                animate={{ scale: (loading && streamingAssistantText === null && i === messages.length) ? 0.75 : 1 }}
                                                transition={{ duration: 0.3, type: "spring", stiffness: 200, damping: 20 }}
                                                style={{
                                                    position: 'absolute',
                                                    zIndex: 3
                                                }}
                                            >
                                                <ImageNext src={MaraImage} alt="Mara Icon" width={36} height={36} style={{ display: 'block', objectFit: 'contain', width: '100%', height: '100%' }} />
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
                                                        {attachment.previewUrl && attachment.type.startsWith('image/') ? (
                                                            <img src={attachment.previewUrl} alt={`Archivo adjunto: ${attachment.name}`} style={{ maxWidth: '100%', maxHeight: '180px', width: 'auto', height: 'auto', display: 'block', borderRadius: '0.4rem', objectFit: 'contain', boxShadow: '0 1px 3px rgba(0,0,0,0.08)', border: 'none' }} />
                                                        ) : (
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexGrow: 1, fontSize: '0.9rem' }}>
                                                                <Paperclip size={24} color={primaryColor} />
                                                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{attachment.name}</span>
                                                            </div>
                                                        )}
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
                                                    <MarkdownMessage
                                                        text={
                                                            typeof msg.content === 'string'
                                                                ? msg.content
                                                                : msg.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join('')
                                                        }
                                                    />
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
                                                    onShare={(contentToShare) => { if (navigator.share) { navigator.share({ title: t('chatActions.shareTitle') || 'Mensaje de Mara', text: contentToShare, }).catch((error) => console.error('Error al compartir:', error)); } else { navigator.clipboard.writeText(contentToShare); } }}
                                                    currentUserFeedback={msg.userFeedback}
                                                    onSendFeedback={(id, feedback) => { setMessages(prev => prev.map((message, idx) => idx === id ? { ...message, userFeedback: feedback } : message)); console.log(`Feedback para mensaje ${id}: ${feedback}`); }}
                                                    onSaveToBrain={saveToBrain}
                                                />
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        ))}

                        {/* Burbuja de carga y streaming del asistente */}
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
                                <div style={{ display: 'flex', flexDirection: 'row', gap: '0.75rem', maxWidth: '800px', width: '100%' }}>
                                    {/* Icono del asistente con animaciones */}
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
                                                    <FidgetSpinner size={42} color={darkMode ? '#00A3D9' : '#00AFB2'} />
                                                </motion.div>
                                            )}
                                        </AnimatePresence>
                                        <motion.div
                                            initial={{ scale: 1 }}
                                            animate={{ scale: (loading && streamingAssistantText === null) ? 0.75 : 1 }}
                                            transition={{ duration: 0.3, type: "spring", stiffness: 200, damping: 20 }}
                                            style={{
                                                position: 'absolute',
                                                zIndex: 3
                                            }}
                                        >
                                            <ImageNext src={MaraImage} alt="Mara Icon" width={36} height={36} style={{ display: 'block', objectFit: 'contain', width: '100%', height: '100%' }} />
                                        </motion.div>
                                    </div>
                                    {/* Contenido del streaming del asistente */}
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
                                            // Espacio de carga para la primera parte de la respuesta antes de que comience el streaming
                                            <div style={{ width: '100%', height: '2.4rem' }} />
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>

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
                        <form
                            onSubmit={handleSubmit}
                            style={{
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
                            }}
                        >
                            <input
                                type="file"
                                ref={fileInputRef}
                                onChange={onFileChange}
                                style={{ display: 'none' }}
                                multiple
                            />
                            <div style={{ display: 'flex', flexDirection: 'column', flexGrow: 1, width: '100%' }}>
                                {attachedFiles.length > 0 && (
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.5rem', paddingLeft: '0.5rem' }}>
                                        {attachedFiles.map((file, index) => (
                                            <div key={`preview-${index}`} style={{ display: 'flex', alignItems: 'center', padding: '0.4rem 0.6rem', gap: '0.5rem', backgroundColor: darkMode ? '#2d3748' : '#fff', border: `1px solid ${modalBorder}`, borderRadius: '0.5rem', maxWidth: '100%', boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}>
                                                {file.type.startsWith('image/') && attachedFilePreviews[index] ? (<img src={attachedFilePreviews[index]} alt="Preview" style={{ width: '24px', height: '24px', objectFit: 'cover', borderRadius: '0.25rem', flexShrink: 0 }} />) : (<Paperclip size={18} style={{ flexShrink: 0, color: primaryColor }} />)}
                                                <span style={{ flexGrow: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: '0.8rem' }}>{file.name}</span>
                                                <button type="button" onClick={() => { setAttachedFiles(prev => prev.filter((_, i) => i !== index)); setAttachedFilePreviews(prev => prev.filter((_, i) => i !== index)); }} style={{ background: 'none', border: 'none', color: textColor, cursor: 'pointer', padding: '0.1rem', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '50%', flexShrink: 0 }} title="Remove attachment">
                                                    <XCircle size={14} />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                <div style={{ display: 'flex', alignItems: 'flex-end', width: '100%', padding: '0 0.5rem' }}>
                                    <button
                                        type="button"
                                        onClick={() => setShowAttachModal(!showAttachModal)}
                                        style={{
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
                                        }}
                                        onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}
                                        onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
                                        title="Attach file"
                                    >
                                        <Plus size={24} />
                                    </button>
                                    <div style={{ flex: 1, position: 'relative', display: 'flex', alignItems: 'center', gap: '0.5rem', margin: '0 0.5rem' }}>
                                        {inputValue.trim().length === 0 && (
                                            <span style={{ fontSize: '1rem', color: textColor, opacity: 0.7, position: 'absolute', left: '0', pointerEvents: 'none', paddingLeft: '0.5rem', transition: 'opacity 0.2s ease' }}>
                                                {t('Pregunta a Mara')}
                                            </span>
                                        )}
                                        <textarea
                                            ref={inputRef}
                                            name="msg"
                                            placeholder=""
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
                                        type="button"
                                        onClick={() => {
                                            if (loading || streamingAssistantText !== null || regeneratingMessage) {
                                                handleCancelResponse();
                                            } else {
                                                handleSubmit({ preventDefault: () => { } } as React.FormEvent);
                                            }
                                        }}
                                        disabled={!!showActionModal || !!regeneratingMessage}
                                        style={{
                                            background: maraGradient,
                                            color: '#fff',
                                            border: 'none',
                                            padding: '0.8rem',
                                            borderRadius: '50%',
                                            width: '48px',
                                            height: '48px',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            cursor: !!showActionModal || !!regeneratingMessage ? 'not-allowed' : 'pointer',
                                            boxShadow: '0 4px 10px rgba(0,0,0,0.2)',
                                            transition: 'all 0.2s ease',
                                            flexShrink: 0,
                                            marginBottom: '0.2rem'
                                        }}
                                        onMouseEnter={e => { if (!showActionModal && !regeneratingMessage) e.currentTarget.style.transform = 'scale(1.05)'; }}
                                        onMouseLeave={e => { if (!showActionModal && !regeneratingMessage) e.currentTarget.style.transform = 'scale(1)'; }}
                                        onMouseDown={e => { if (!showActionModal && !regeneratingMessage) e.currentTarget.style.transform = 'scale(0.95)'; }}
                                        onMouseUp={e => { if (!showActionModal && !regeneratingMessage) e.currentTarget.style.transform = 'scale(1.05)'; }}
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
                                    <Image size={20} /> Imágenes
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
                                    <Image size={20} /> Generar Imagen
                                </button>
                            </div>
                        )}
                    </motion.div>
                </section>

                <ActionModalManager modalState={showActionModal} onModalAction={handleModalCloseAndAssistantResponse} t={t} />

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