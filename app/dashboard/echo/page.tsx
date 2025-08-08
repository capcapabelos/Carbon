'use client';

import { useState, useRef, useEffect } from 'react';
// Eliminados Plus, Check, ThumbsUp, ThumbsDown, RefreshCcw, Copy de aquí ya que MessageActions los usa
import { Send, Sparkles, Menu, ArrowLeft, Paperclip, Image, XCircle } from 'lucide-react';
import { summarizeMessage } from '@/lib/ai/utils/summarize';
import { useMessageRefs } from '@/hooks/useMessageRefs';
import { useDarkMode } from '@/context/DarkModeContext';
import MarkdownMessage from '@/components/dashboard/MarkdownMessage';
import { useUser } from '@clerk/nextjs';
import { useLanguage } from '@/context/LanguageContext';
import { ChatMessage, Role, ContentPart } from '@/lib/ai/types';
import Link from 'next/link';

// Importar el componente MessageActions (que ya tenemos perfectamente configurado)
import MessageActions from '@/components/dashboard/MessageActions';

// 1. Importar ActionModalState
import type { ActionModalState } from '@/lib/ai/types';

// 2. Importar Componentes de Modales:
// ⭐ IMPORTAR TODOS LOS MODALES ESPECÍFICOS ⭐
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

// --- NEW MODAL IMPORTS ---
import ViralTrendFinderModal from '@/components/dashboard/modals/ViralTrendFinderModal';
import ImageGenerationModal from '@/components/dashboard/modals/ImageGenerationModal';
import SendEmailCampaignModal from '@/components/dashboard/modals/SendEmailCampaignModal';
import SocialMediaPostModal from '@/components/dashboard/modals/SocialMediaPostModal';
import ContentGeneratorModal from '@/components/dashboard/modals/ContentGeneratorModal';
import PlannerModal from '@/components/dashboard/modals/PlannerModal';
import MarketingStrategyModal from '@/components/dashboard/modals/MarketingStrategyModal';
import SalesScriptGeneratorModal from '@/components/dashboard/modals/SalesScriptGeneratorModal';
import BusinessDocumentGeneratorModal from '@/components/dashboard/modals/BusinessDocumentGeneratorModal';
import HRProcessCreatorModal from '@/components/dashboard/modals/HRProcessCreatorModal';
import FinancialReportGeneratorModal from '@/components/dashboard/modals/FinancialReportGeneratorModal';
// ✅ Nuevos modales que hemos creado y discutido
import TripPlannerModal from '@/components/dashboard/modals/TripPlannerModal';
import BalanceSheetGeneratorModal from '@/components/dashboard/modals/BalanceSheetGeneratorModal';
// ✅ Importación del nuevo modal FinancialReporterModal
import FinancialReporterModal from '@/components/dashboard/modals/FinancialReporterModal';
// -------------------------

interface ChatMessageWithFile extends ChatMessage {
  fileAttachments?: {
    name: string;
    type: string;
    previewUrl?: string;
  }[];
  isEphemeral?: boolean;
  userFeedback?: 'like' | 'dislike' | null;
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
  // --- Expanded arguments for new modals ---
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
  // ------------------------------------------
  // ✅ También incluimos los nuevos parámetros de los modales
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

  // --- INICIO DE LA CORRECCIÓN QUIRÚRGICA ---
  // Ahora extraemos los datos directamente del objeto `result` si existe.
  const modalPropsFromTool = modalState.result || {};
  const initialArgsToPass = modalPropsFromTool.initialArgs || modalState.arguments || {};
  const actionDetailsToPass = modalPropsFromTool.actionDetails || {};
  // --- FIN DE LA CORRECCIÓN QUIRÚRGICA ---

  const ModalComponents: { [key: string]: React.ComponentType<any> } = {
    // Existing Modals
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
    // --- New Modal Mappings ---
    viralTrendFinder: ViralTrendFinderModal,
    imageGeneration: ImageGenerationModal,
    // Modales fusionados para tipos de email/campañas
    campaignEmailGenerator: SendEmailCampaignModal,
    emailNewsletterWriter: SendEmailCampaignModal,
    emailOutreachSender: SendEmailCampaignModal,
    abandonedCartEmailGenerator: SendEmailCampaignModal,
    winBackFlowEmailGenerator: SendEmailCampaignModal,
    postPurchaseFlowEmailGenerator: SendEmailCampaignModal,
    // Merged modals for social media posts
    facebookAdsWriter: SocialMediaPostModal,
    facebookPostWriter: SocialMediaPostModal,
    xPostGenerator: SocialMediaPostModal,
    tikTokWriter: SocialMediaPostModal,
    reelsScriptWriter: SocialMediaPostModal,
    // Merged modals for general content generation
    emailGenerator: ContentGeneratorModal,
    faqGenerator: ContentGeneratorModal,
    productManualGenerator: ContentGeneratorModal,
    blogPostWriter: ContentGeneratorModal,
    seoBlogWriter: ContentGeneratorModal,
    youtubeScriptWriter: ContentGeneratorModal,
    productDescriptionWriter: ContentGeneratorModal,
    landingPageWriter: ContentGeneratorModal,
    popUpTextGenerator: ContentGeneratorModal,
    advertorialWriter: ContentGeneratorModal,
    // Merged modals for planners
    scheduleCreator: PlannerModal,
    studyHelper: PlannerModal,
    mealPlanner: PlannerModal,
    workoutPlanner: PlannerModal,
    // ✅ CORRECCIÓN: Ahora tripPlanner usa su propio modal
    tripPlanner: TripPlannerModal,
    birthdayOrganizer: PlannerModal,
    interviewPlanner: PlannerModal,
    // Merged modals for marketing strategies
    marketingStrategyGenerator: MarketingStrategyModal,
    newsletterStrategy: MarketingStrategyModal,
    socialMediaStrategy: MarketingStrategyModal,
    // Merged modals for sales scripts
    coldCalling: SalesScriptGeneratorModal,
    closingCallScriptWriter: SalesScriptGeneratorModal,
    discoveryCallScriptWriter: SalesScriptGeneratorModal,
    // Merged modals for business documents
    proposalBuilder: BusinessDocumentGeneratorModal,
    salesContractGenerator: BusinessDocumentGeneratorModal,
    // Merged modals for HR processes
    employeeOnboard: HRProcessCreatorModal,
    jobDescriptionWriter: HRProcessCreatorModal,
    incentivePlanGenerator: HRProcessCreatorModal,
    // Merged modals for financial reports
    // ✅ CORRECCIÓN: Ahora financialReporter usa su propio modal
    financialReporter: FinancialReporterModal,
    // ✅ CORRECCIÓN: Ahora balanceSheetGenerator usa su propio modal
    balanceSheetGenerator: BalanceSheetGeneratorModal,
    // ----------------------------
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

export default function EchoPage() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const { t } = useLanguage();

  const assistantName = "Echo";
  const brainStoreKey = 'echo';
  const savedMessagesStoreKey = 'blue';

  const [messages, setMessages] = useState<ChatMessageWithFile[]>([
    {
      role: 'echo',
      content: t('echoPage.initialGreeting', { assistantName: assistantName }),
    },
  ]);
  const [historyItems, setHistoryItems] = useState<{ summary: string; index: number }[]>([]);
  const [loading, setLoading] = useState(false);
  const [streamingAssistantText, setStreamingAssistantText] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const messageRefs = useMessageRefs(messages.length + (streamingAssistantText ? 1 : 0) + (messages.filter(m => m.role === 'user' && m.fileAttachments).length));
  
  // Nuevo estado para el hover del botón "Ver Todo"
  const [isHoveringProTools, setIsHoveringProTools] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);

  const [isMobile, setIsMobile] = useState(false);
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);
  const [showAttachModal, setShowAttachModal] = useState(false);

  const [showActionModal, setShowActionModal] = useState<ActionModalState | null>(null);

  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [attachedFilePreviews, setAttachedFilePreviews] = useState<string[]>([]);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);

  // isMaskAnimating is no longer strictly needed for a simple stream without mask.
  // We'll keep it for now but it's effectively not used for the visual effect anymore.
  const [isMaskAnimating, setIsMaskAnimating] = useState(false);

  // Colores específicos para Echo
  const primaryColor = '#10B981';
  const echoGradient = 'linear-gradient(135deg, #10B981, #34D399)';
  const accentColor = darkMode ? '#059669' : '#047857';

  const userBubbleBg = echoGradient;
  const userBubbleText = '#fff';

  const assistantBubbleBg = 'transparent';
  const assistantBubbleText = darkMode ? '#E0E0E0' : '#374151';
  const assistantBubbleShadow = 'none';

  const pageBg = darkMode ? '#171717' : '#F9FAFB';
  const sidebarBg = darkMode ? '#1F1F1F' : '#F3F4F6';
  const textColor = darkMode ? '#E0E0E0' : '#374151';
  const borderColor = darkMode ? '#333333' : '#D1D5DB';
  const modalBg = darkMode ? '#2d3748' : '#fff';
  const modalBorder = darkMode ? '#4a5568' : '#e2e8f0';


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
  const scrollContainer = scrollRef.current;
  if (!scrollContainer) return;

  // Obtenemos el último mensaje del array
  const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null;

  // La condición clave: solo hacemos scroll si el último mensaje es del usuario.
  if (lastMessage && lastMessage.role === 'user') {
    // Usamos un timeout para asegurar que el scroll ocurre después del renderizado del mensaje
    setTimeout(() => {
       scrollContainer.scrollTo({
        top: scrollContainer.scrollHeight,
        behavior: 'smooth',
      });
    }, 50);
  }
}, [messages]);

  // This useEffect related to mask animating is less relevant now as the mask effect is removed,
  // but it keeps the state management logic clean if you decide to re-introduce effects.
  useEffect(() => {
    if (loading && streamingAssistantText !== null && streamingAssistantText.trim().length > 0) {
      if (!isMaskAnimating) {
        setIsMaskAnimating(true);
      }
    } else if (!loading && !streamingAssistantText) {
      if (isMaskAnimating) {
        setIsMaskAnimating(false);
      }
    }
  }, [loading, streamingAssistantText, isMaskAnimating]);

  const saveToBrain = async (text: string, messageIndex: number) => {
    if (!user || !user.id) {
      console.error('Error: User not authenticated or ID not available to save to Brain.');
      return;
    }

    const body = {
      userId: user.id,
      storeKey: savedMessagesStoreKey,
      type: 'text',
      title: `Message from ${assistantName} - ${new Date().toLocaleTimeString()}`,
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
        console.log('✅ Saved to Brain:', text);
      } else {
        console.error('❌ Error saving to Brain:', data.error);
      }
    } catch (err) {
      console.error('❌ Network error or error processing response when saving to Brain:', err);
    }
  };

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    let newFiles = [...attachedFiles];
    let newPreviews = [...attachedFilePreviews];

    for (const file of files) {
      if (newFiles.length >= 3) {
        alert(t('echoPage.maxFilesWarning') || 'You can only attach up to 3 files.');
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

  const handleAttachFile = (fileType: 'image' | 'document') => {
    setShowAttachModal(false);

    if (fileInputRef.current) {
      fileInputRef.current.multiple = true;
      switch (fileType) {
        case 'image':
          fileInputRef.current.accept = 'image/png, image/jpeg, image/gif, image/webp';
          break;
        case 'document':
          fileInputRef.current.accept = '.pdf,.doc,.docx,.txt,.csv,.xlsx';
          break;
      }
      fileInputRef.current.click();
    }
  };

  const handleCancelResponse = () => {
    if (abortControllerRef.current) {
      console.log("ℹ️ Frontend: Aborting assistant response request.");
      abortControllerRef.current.abort();
      setLoading(false);
      setStreamingAssistantText(null);
    }
  };

  const handleModalCloseAndAssistantResponse = async (
    status: 'confirmed' | 'cancelled',
    modifiedArgs?: ModifiedToolArgs,
    originalModalState?: ActionModalState
  ) => {
    console.log("🔥 handleModalCloseAndAssistantResponse: Iniciado.");
    setShowActionModal(null);

    if (!user || !user.id || !originalModalState) {
      console.error('Error: User not authenticated or ID not available or original modal state missing.');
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
      });
    }

    let trimmedValue = '';
    const lastUserMessageInHistory = messages
      .slice()
      .reverse()
      .find(msg => msg.role === 'user');

    if (lastUserMessageInHistory) {
      if (typeof lastUserMessageInHistory.content === 'string') {
        trimmedValue = lastUserMessageInHistory.content.trim();
      } else if (Array.isArray(lastUserMessageInHistory.content)) {
        const textPart = lastUserMessageInHistory.content.find(part => part.type === 'text');
        if (textPart && 'text' in textPart) {
          trimmedValue = textPart.text.trim();
        }
      }
    }
    console.log("ℹ️ handleModalCloseAndAssistantResponse: trimmedValue (del último mensaje de usuario) =", trimmedValue);

    try {
      const prevHistory = messages.slice(-10)
        .filter(m => m.role === 'user' || m.role === assistantName.toLowerCase())
        .map(m => ({
          role: m.role,
          content: typeof m.content === 'string'
            ? m.content
            : m.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(' ')
        }));
      console.log("ℹ️ handleModalCloseAndAssistantResponse: prevHistory para la API =", prevHistory);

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
        console.log("ℹ️ Frontend: Modal action CANCELLED by user. Notifying backend.");
        requestBody = {
          prompt: `User has cancelled the tool action '${originalModalState.functionName}' with preliminary details: ${JSON.stringify(originalModalState.arguments)}.`,
          userId: currentUserId,
          history: prevHistory,
          isModalCancelled: true,
        };
        console.log("ℹ️ handleModalCloseAndAssistantResponse: requestBody (CANCELLED) =", requestBody);
      } else { // status === 'confirmed'
        console.log("ℹ️ Frontend: Modal action CONFIRMED by user. Sending modified arguments to backend.");
        const internalPrompt = `User has confirmed the tool action '${originalModalState.functionName}' with the following details: ${JSON.
stringify(modifiedArgs || originalModalState.arguments)}. Please generate a brief confirmation for the user and any relevant information they should know about the executed action.`;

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
        console.log("ℹ️ handleModalCloseAndAssistantResponse: requestBody (CONFIRMED) =", requestBody);
      }

      const res = await fetch('/api/echo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
      console.log("ℹ️ handleModalCloseAndAssistantResponse: Respuesta inicial de la API:", res);

      if (!res.ok) {
        let errorData;
        try { errorData = await res.json(); } catch (e) { errorData = await res.text(); }
        console.error('❌ API Error in handleModalCloseAndAssistantResponse:', { status: res.status, details: errorData });
        throw new Error(`HTTP error! status: ${res.status}. Details: ${JSON.stringify(errorData)}`);
      }

      const contentType = res.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const actionResponse: ActionModalState = await res.json();
        console.log('✅ Frontend: Received JSON action response (next modal or complete):', actionResponse);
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
              console.log("ℹ️ Stream read aborted during handleModalCloseAndAssistantResponse.");
            } else {
              console.error("❌ Error reading stream in handleModalCloseAndAssistantResponse:", readError);
              throw readError;
            }
          }
        };
        await readStream();

        setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent }]);
        setStreamingAssistantText(null); // Clear streaming text after full message is added
        setLoading(false);
        console.log("✅ handleModalCloseAndAssistantResponse: Stream de respuesta del asistente finalizado.");

        if (trimmedValue && trimmedValue.length > 8) {
          console.log("ℹ️ handleModalCloseAndAssistantResponse: Resumiendo mensaje de usuario:", trimmedValue);
          const summary = summarizeMessage(trimmedValue);
          setHistoryItems(prev => [...prev, { summary, index: messages.length }]);
        } else {
          console.log("ℹ️ handleModalCloseAndAssistantResponse: No se resumió el mensaje (trimmedValue vacío o muy corto).");
        }
      }

    } catch (error: any) {
      console.error('❌ handleModalCloseAndAssistantResponse: Error catch final:', error);
      if (error.name === 'AbortError') {
        console.log("ℹ️ Assistant request aborted by user.");
        if (accumulatedContent.trim().length > 0) {
          setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent }]);
        } else {
          setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('echoPage.responseStopped'), isEphemeral: true }]);
        }
      } else {
        console.error('❌ Error generating assistant response after modal:', error);
        setMessages(prev => {
          const newMessages = [...prev];
          const errorContactKey = assistantName.toLowerCase() + 'Page.contactError';
          const errorPartialKey = assistantName.toLowerCase() + 'Page.processErrorPartial';
          if (!accumulatedContent.trim()) {
            newMessages.push({ role: assistantName.toLowerCase() as Role, content: t(errorContactKey) });
          } else {
            newMessages.push({ role: assistantName.toLowerCase() as Role, content: accumulatedContent + "\n\n" + t(errorPartialKey) });
          }
          return newMessages;
        });
      }
      setStreamingAssistantText(null);
      setLoading(false);
    } finally {
      setAttachedFiles([]);
      setAttachedFilePreviews([]);
      abortControllerRef.current = null;
      console.log("🏁 handleModalCloseAndAssistantResponse: Función finalizada.");
    }
  };


  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setShowActionModal(null); // Limpiar cualquier modal activo
    const value = inputRef.current?.value.trim();
    const trimmedValue = value || '';

    if (!trimmedValue && attachedFiles.length === 0) return;

    if (!isLoaded || !user || !user.id) {
        setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('maraPage.authError') }]);
        console.error(`Error: User not authenticated or ID not available for ${assistantName}.`);
        return;
    }
    const currentUserId = user.id;

    let userMessage: ChatMessageWithFile;
    const contentParts: ContentPart[] = [];
    const messageFileAttachments: { name: string; type: string; previewUrl?: string; }[] = [];
    const filesToSend: { base64: string; name: string; type: string; }[] = [];

    if (trimmedValue) {
        contentParts.push({ type: 'text', text: trimmedValue });
    }

    // Lógica de procesamiento de archivos...

    userMessage = {
        role: 'user',
        content: contentParts,
        fileAttachments: messageFileAttachments.length > 0 ? messageFileAttachments : undefined,
    };

    setMessages(prev => [...prev, userMessage]);

    // --- SOLUCIÓN PARA QUE LA BARRA DE BÚSQUEDA VUELVA A LA ALTURA PREDETERMINADA ---
    if (inputRef.current) {
        // 1. Limpia el valor del textarea
        inputRef.current.value = '';
        // 2. Resetea la altura forzándola a 'auto'
        inputRef.current.style.height = 'auto';
        // 3. Opcional, pero recomendado: establece explícitamente el número de filas a 1
        inputRef.current.rows = 1;
    }
    // --------------------------------------------------------------------------------

    setAttachedFiles([]);
    setAttachedFilePreviews([]);

    setLoading(true);
    setStreamingAssistantText(null);

      let accumulatedContent = '';

      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const prevHistory = messages.slice(-10).filter(m => m.role === 'user' || m.role === assistantName.toLowerCase())
          .map(m => ({
            role: m.role,
            content: typeof m.content === 'string'
              ? m.content
              : m.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(' ')
          }));
        console.log("ℹ️ handleSubmit: prevHistory para la API =", prevHistory);

        const body: { prompt: string; userId: string; history: any[]; files?: { base64: string; name: string; type: string; }[]; } = {
          prompt: trimmedValue,
          userId: currentUserId,
          history: prevHistory,
        };

        if (filesToSend.length > 0) {
          body.files = filesToSend;
        }
        console.log("ℹ️ handleSubmit: Request Body enviado a /api/echo:", body);

        const res = await fetch('/api/echo', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        console.log("ℹ️ handleSubmit: Respuesta inicial de la API:", res);

        if (!res.ok) {
          let errorData;
          try { errorData = await res.json(); } catch (e) { errorData = await res.text(); }
          console.error('❌ API Error in handleSubmit:', { status: res.status, details: errorData });
          throw new Error(`HTTP error! status: ${res.status}. Details: ${JSON.stringify(errorData)}`);
        }

        const contentType = res.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
          const actionResponse: ActionModalState = await res.json();
          console.log('✅ Frontend: Received JSON action response (modal or complete):', actionResponse);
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
                if (done) {
                  break;
                }
                const chunk = decoder.decode(value, { stream: true });
                accumulatedContent += chunk;
                setStreamingAssistantText(accumulatedContent);
              }
            } catch (readError: any) {
              if (readError.name === 'AbortError') {
                console.log("ℹ️ Stream read aborted during handleSubmit.");
              } else {
                console.error("❌ Error reading stream in handleSubmit:", readError);
                throw readError;
              }
            }
          };

          await readStream();

          setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent }]);
          setStreamingAssistantText(null); // Clear streaming text after full message is added
          setLoading(false);
          console.log("✅ handleSubmit: Stream de respuesta del asistente finalizado.");

          if (trimmedValue && trimmedValue.length > 8) {
            console.log("ℹ️ handleSubmit: Resumiendo mensaje de usuario:", trimmedValue);
            const summary = summarizeMessage(trimmedValue);
            setHistoryItems(prev => [...prev, { summary, index: messages.length }]);
          } else {
            console.log("ℹ️ handleSubmit: No se resumió el mensaje (trimmedValue vacío o muy corto).");
          }
        }

      } catch (error: any) {
        console.error('❌ handleSubmit: Error catch final:', error);
        if (error.name === 'AbortError') {
          console.log("ℹ️ Assistant request aborted by user.");
          if (accumulatedContent.trim().length > 0) {
            setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent }]);
          } else {
            setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('echoPage.responseStopped'), isEphemeral: true }]);
          }
        } else {
          console.error('❌ Error fetching stream:', error);
          setMessages(prev => {
            const newMessages = [...prev];
            const errorContactKey = assistantName.toLowerCase() + 'Page.contactError';
            const errorPartialKey = assistantName.toLowerCase() + 'Page.processErrorPartial';
            if (!accumulatedContent.trim()) {
              newMessages.push({ role: assistantName.toLowerCase() as Role, content: t(errorContactKey) });
            } else {
              newMessages.push({ role: assistantName.toLowerCase() as Role, content: accumulatedContent + "\n\n" + t(errorPartialKey) });
            }
            return newMessages;
          });
        }
        setStreamingAssistantText(null);
        setLoading(false);
      } finally {
        setAttachedFiles([]);
        setAttachedFilePreviews([]);
        abortControllerRef.current = null;
        console.log("🏁 handleSubmit: Función finalizada.");
      }
  };

  const handleNewChat = () => {
    console.log("🔄 handleNewChat: Iniciando nuevo chat.");
    setMessages([
      { role: 'echo', content: t('echoPage.initialGreeting', { assistantName: assistantName }) },
    ]);
    setHistoryItems([]);
    setStreamingAssistantText(null);
    setAttachedFiles([]);
    setAttachedFilePreviews([]);
    setSelectedImage(null);
    setShowActionModal(null);
    if (abortControllerRef.current) {
      console.log("ℹ️ handleNewChat: Abortando cualquier petición pendiente.");
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    if (isMobile) {
      setShowMobileSidebar(false);
    }
  };

  const scrollToMessage = (index: number) => {
    console.log(`➡️ scrollToMessage: Desplazando al mensaje en el índice ${index}.`);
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
      console.log("⌨️ handleKeyDown: Tecla Enter presionada sin Shift. Enviando formulario.");
      e.preventDefault();
      handleSubmit(e as unknown as React.FormEvent);
    }
  };

  if (!isLoaded) {
    return (
      <div style={{
        display: 'flex',
        height: '100vh',
        background: pageBg,
        fontFamily: `'Inter', 'Segoe UI', sans-serif`,
        color: textColor,
        borderRadius: '1rem',
        overflow: 'hidden',
        justifyContent: 'center',
        alignItems: 'center',
        transition: 'background 0.3s ease, color 0.3s ease',
      }}>
        Loading assistant...
      </div>
    );
  }

  if (!user) {
    return (
      <div style={{
        display: 'flex',
        height: '100vh',
        background: pageBg,
        fontFamily: `'Inter', 'Segoe UI', sans-serif`,
        color: textColor,
        borderRadius: '1rem',
        overflow: 'hidden',
        justifyContent: 'center',
        alignItems: 'center',
        transition: 'background 0.3s ease, color 0.3s ease',
      }}>
        {t('echoPage.notAuthenticated')}
      </div>
    );
  }

  const allMessagesToRender = [...messages];
  const ephemeralMessageColor = darkMode ? '#7a7a7a' : '#999999';

  return (
    <div
      style={{
        display: 'flex',
        height: '100vh',
        background: pageBg,
        color: textColor,
        fontFamily: `'Inter', 'Segoe UI', sans-serif`,
        borderRadius: isMobile ? '0' : '1rem',
        overflow: 'hidden',
        transition: 'background 0.3s ease, color 0.3s ease, border-radius 0.3s ease',
        boxShadow: isMobile ? 'none' : '0 8px 30px rgba(0,0,0,0.2)',
        flexDirection: isMobile ? 'column' : 'row',
      }}
    >
      {isMobile && !showMobileSidebar && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '1rem',
            backgroundColor: pageBg,
            borderBottom: `1px solid ${borderColor}`,
            flexShrink: 0,
          }}
        >
          <button
            onClick={() => setShowMobileSidebar(true)}
            aria-label="Open chat history"
            style={{
              background: 'none',
              border: 'none',
              color: textColor,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
            }}
          >
            <Menu size={24} />
            <span style={{ fontSize: '1.2rem', fontWeight: 600 }}>{assistantName}</span>
          </button>
        </div>
      )}

      <aside
        style={{
          width: isMobile ? '100%' : '300px',
          minWidth: isMobile ? '100%' : '280px',
          height: isMobile ? '100vh' : '100%',
          position: isMobile ? 'fixed' : 'relative',
          top: 0,
          left: isMobile ? (showMobileSidebar ? '0' : '-100%') : '0',
          background: sidebarBg,
          color: textColor,
          padding: '2rem 1.5rem',
          display: 'flex',
          flexDirection: 'column',
          borderRight: isMobile ? 'none' : `1px solid ${borderColor}`,
          transition: 'left 0.3s ease, background 0.3s ease, color 0.3s ease, border-color 0.3s ease',
          zIndex: 100,
          boxShadow: isMobile ? '0 0 20px rgba(0,0,0,0.3)' : 'none',
          flexShrink: 0,
          overflowY: 'auto',
        }}
      >
        {isMobile && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.5rem' }}>
            <button
              onClick={() => setShowMobileSidebar(false)}
              aria-label="Close chat history"
              style={{
                background: 'none',
                border: 'none',
                color: textColor,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
              }}
            >
              <ArrowLeft size={24} />
              <span style={{ fontSize: '1.2rem', fontWeight: 600 }}>{t('echoPage.historyTitle')}</span>
            </button>
          </div>
        )}

        <div>
          <div
            style={{
              width: '100%',
              height: '160px',
              backgroundColor: darkMode ? '#262626' : '#FFFFFF',
              borderRadius: '1.25rem',
              marginBottom: '1.5rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 600,
              fontSize: '1.1rem',
              color: darkMode ? '#A0A0A0' : '#6B7280',
              boxShadow: '0 4px 10px rgba(0,0,0,0.1)',
              transition: 'background-color 0.3s ease, color 0.3s ease',
            }}
          >
            [ Echo Image Placeholder ]
          </div>

          <h2 style={{ fontSize: '1.75rem', fontWeight: 700, marginBottom: '0.5rem', color: textColor }}>{assistantName}</h2>
          <p style={{ fontSize: '0.95rem', opacity: 0.9, lineHeight: 1.5, color: textColor }}>
            {t('echoPage.assistantRole')}
          </p>

          <button
            onClick={handleNewChat}
            style={{
              marginTop: '2rem',
              marginBottom: '1rem',
              padding: '0.8rem 1.25rem',
              background: darkMode ? 'rgba(255,255,255,0.1)' : '#fff',
              color: darkMode ? '#fff' : primaryColor,
              borderRadius: '0.75rem',
              border: `1px solid ${darkMode ? '#4a5568' : accentColor}`,
              fontWeight: 600,
              cursor: 'pointer',
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              transition: 'all 0.2s ease',
              boxShadow: '0 2px 8px rgba(0,0,0,0.05)',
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
            <Sparkles size={18} /> {t('echoPage.newChatButton')}
          </button>
        </div>
        
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', marginTop: '2rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <h4 style={{ fontSize: '1rem', fontWeight: 700, color: textColor }}>Echo Pro Tools</h4>
            <Link
              href="/dashboard/echo/protools"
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
              WebkitOverflowScrolling: 'touch',
            }}
          >
            <ul style={{ listStyle: 'none', padding: 0 }}>
              {historyItems.map((item, idx) => (
                <li key={idx} style={{ marginBottom: '0.75rem' }}>
                  <button
                    onClick={() => scrollToMessage(item.index)}
                    style={{
                      display: 'block',
                      width: '100%',
                      textAlign: 'left',
                      padding: '0.6rem 0.75rem',
                      background: 'none',
                      border: 'none',
                      borderRadius: '0.5rem',
                      color: textColor,
                      fontSize: '0.875rem',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      transition: 'background-color 0.2s ease, color 0.2s ease',
                      userSelect: 'none',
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
          padding: '2.5rem 3rem',
          paddingTop: isMobile ? '1rem' : '2.5rem',
          background: pageBg,
          transition: 'background 0.3s ease',
          width: '100%',
          minWidth: 0,
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        {!isMobile && (
          <div style={{ flexShrink: 0, marginBottom: '2rem' }}>
            <h1
              style={{
                fontSize: '2.8rem',
                fontWeight: 800,
                marginBottom: '0.5rem',
                color: textColor,
                letterSpacing: '-0.03em',
              }}
            >
              {t('echoPage.initialGreeting', { assistantName: assistantName })}
            </h1>
          </div>
        )}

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
            WebkitOverflowScrolling: 'touch',
          }}
        >
          {/* Render existing messages */}
          {allMessagesToRender.map((msg, i) => (
            <div key={`message-block-${i}`}
              ref={messageRefs[i]}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
                alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                maxWidth: msg.isEphemeral ? 'auto' : (isMobile ? '90%' : '75%'),
                width: msg.isEphemeral ? 'fit-content' : 'auto',
              }}>
              {msg.role === 'user' && msg.fileAttachments && msg.fileAttachments.length > 0 && (
                <div
                  style={{
                    alignSelf: 'flex-end',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.5rem',
                    maxWidth: isMobile ? '90%' : '75%',
                  }}
                >
                  {msg.fileAttachments.map((attachment, idx) => (
                    <div
                      key={`attachment-${i}-${idx}`}
                      style={{
                        borderRadius: '0.75rem',
                        overflow: 'hidden',
                        backgroundColor: attachment.type.startsWith('image/') ? 'transparent' : (darkMode ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.03)'),
                        padding: attachment.type.startsWith('image/') ? '0' : '0.6rem 0.8rem',
                        boxShadow: attachment.type.startsWith('image/') ? 'none' : '0 1px 4px rgba(0,0,0,0.1)',
                        border: attachment.type.startsWith('image/') ? 'none' : (darkMode ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(0,0,0,0.08)'),
                        cursor: attachment.type.startsWith('image/') ? 'pointer' : 'default',
                      }}
                      onClick={() => {
                        if (attachment.type.startsWith('image/') && attachment.previewUrl) {
                          setSelectedImage(attachment.previewUrl);
                        }
                      }}
                    >
                      {attachment.previewUrl && attachment.type.startsWith('image/') ? (
                        <img
                          src={attachment.previewUrl}
                          alt={`Attached file: ${attachment.name}`}
                          style={{
                            maxWidth: '100%',
                            maxHeight: '180px',
                            width: 'auto',
                            height: 'auto',
                            display: 'block',
                            borderRadius: '0.4rem',
                            objectFit: 'contain',
                            boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
                            border: 'none',
                          }}
                        />
                      ) : (
                        <div style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.75rem',
                          flexGrow: 1,
                          color: textColor,
                          fontSize: '0.9rem',
                        }}>
                          <Paperclip size={24} color={primaryColor} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {attachment.name}
                          </span>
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
                ((typeof msg.content === 'string' ? msg.content : msg.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join('')).trim().length > 0 || !(msg.fileAttachments && msg.fileAttachments.length > 0)) && (
                  <div
                    style={{
                      alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                      background: msg.role === 'user' ? userBubbleBg : assistantBubbleBg,
                      color: msg.role === 'user' ? userBubbleText : assistantBubbleText,
                      padding: '0.75rem 1rem',
                      borderRadius: '1.25rem',
                      borderTopLeftRadius: msg.role === 'user' ? '1.25rem' : '0.5rem',
                      borderTopRightRadius: msg.role === 'user' ? '0.5rem' : '1.25rem',
                      maxWidth: '100%',
                      boxShadow: msg.role === 'user' ? '0 3px 8px rgba(0,0,0,0.1)' : assistantBubbleShadow,
                      position: 'relative',
                      transition: 'all 0.2s ease',
                      fontSize: isMobile ? '0.95rem' : 'inherit',
                      wordBreak: 'break-word',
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

              {/* MessageActions component for assistant messages */}
              {msg.role !== 'user' && !msg.isEphemeral && (
                <MessageActions
                  messageContent={
                    typeof msg.content === 'string'
                      ? msg.content
                      : msg.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join('')
                  }
                  messageId={i}
                  onRegenerate={() => {
                    console.log(`♻️ Regenerate: Solicitud de regeneración para el mensaje ${i}.`);
                    const lastUserMessage = allMessagesToRender.filter((m, idx) => m.role === 'user' && idx < i).pop();

                    if (lastUserMessage) {
                      const textContent = typeof lastUserMessage.content === 'string'
                        ? lastUserMessage.content
                        : lastUserMessage.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join('');

                      if (textContent) {
                        setMessages(prev => prev.filter((_, idx) => idx < i));
                        if (inputRef.current) {
                          inputRef.current.value = textContent;
                          handleSubmit({ preventDefault: () => { } } as React.FormEvent);
                        }
                      } else {
                        alert(t('echoPage.noPreviousTextMessageToRegenerate') || "No hay mensaje de texto anterior para regenerar.");
                      }
                    } else {
                      alert(t('echoPage.noPreviousMessageToRegenerate') || "No hay mensaje anterior para regenerar.");
                    }
                  }}
                  onShare={(contentToShare) => {
                    console.log(`↗️ Share: Compartiendo contenido del mensaje ${i}.`);
                    if (navigator.share) {
                      navigator.share({
                        title: t('echoPage.shareTitle') || 'Message from Echo',
                        text: contentToShare,
                      }).catch((error) => console.error('Error al compartir:', error));
                    } else {
                      navigator.clipboard.writeText(contentToShare);
                    }
                  }}
                  currentUserFeedback={msg.userFeedback}
                  onSendFeedback={(id, feedback) => {
                    console.log(`⭐ Feedback: Feedback para el mensaje ${id}: ${feedback}.`);
                    setMessages(prev =>
                      prev.map((message, idx) =>
                        idx === id ? { ...message, userFeedback: feedback } : message
                      )
                    );
                    console.log(`Feedback for message ${id}: ${feedback}`);
                  }}
                  onSaveToBrain={saveToBrain}
                />
              )}
            </div>
          ))}

          {/* ⭐ BURBUJA DEDICADA AL STREAMING DEL ASISTENTE (SIN MÁSCARA NI DIFUMINADO) ⭐
                Se mostrará solo si loading es true Y hay texto en streaming.
                Ahora es un simple contenedor de texto que crece. */}
          {loading && streamingAssistantText !== null && streamingAssistantText.trim().length > 0 && (
            <div
              key="streaming-assistant-bubble"
              style={{
                alignSelf: 'flex-start',
                background: assistantBubbleBg,
                color: assistantBubbleText,
                padding: '0.75rem 1rem', // Padding normal de la burbuja
                borderRadius: '1.25rem',
                borderTopLeftRadius: '0.5rem',
                borderTopRightRadius: '1.25rem',
                maxWidth: isMobile ? '90%' : '75%', // Usar el mismo max-width que las burbujas normales
                boxShadow: assistantBubbleShadow,
                position: 'relative',
                fontSize: isMobile ? '0.95rem' : 'inherit',
                wordBreak: 'break-word',
                // No hay transiciones de opacidad o animaciones de máscara/difuminado aquí.
                // El texto crecerá a medida que `streamingAssistantText` se actualice.
              }}
            >
              <MarkdownMessage text={streamingAssistantText} />
            </div>
          )}

          {/* Loader de puntos SOLO si loading es true Y NO hay streamingAssistantText (el modelo está pensando) */}
          {loading && streamingAssistantText === null && !showActionModal && (
            <div
              style={{
                alignSelf: 'flex-start',
                background: assistantBubbleBg,
                color: assistantBubbleText,
                padding: '0.75rem 1.25rem',
                borderRadius: '1.25rem',
                borderTopLeftRadius: '0.5rem',
                maxWidth: isMobile ? '85%' : '50%',
                boxShadow: assistantBubbleShadow,
                display: 'flex',
                gap: '0.5rem',
                alignItems: 'center',
                justifyContent: 'center',
                whiteSpace: 'nowrap',
              }}
            >
              <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: 'currentColor', animation: 'bounce 1s infinite alternate' }} />
              <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: 'currentColor', animation: 'bounce 1s infinite alternate 0.2s' }} />
              <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: 'currentColor', animation: 'bounce 1s infinite alternate 0.4s' }} />
              {/* @keyframes bounce se define aquí para que esté disponible */}
              <style>{`@keyframes bounce { 0% { transform: translateY(0); opacity: 0.7; } 100% { transform: translateY(-6px); opacity: 1; } }`}</style>
            </div>
          )}
        </div>

        <form
          onSubmit={handleSubmit}
          style={{
            flexShrink: 0,
            padding: '1rem 0',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.5rem',
            alignItems: 'flex-start',
            backgroundColor: pageBg,
            borderTop: `1px solid ${borderColor}`,
            transition: 'background-color 0.3s ease, border-color 0.3s ease',
            width: '100%',
            position: 'relative',
            marginTop: 'auto',
          }}
        >
          <input
            type="file"
            ref={fileInputRef}
            onChange={onFileChange}
            style={{ display: 'none' }}
            multiple
          />

          {attachedFiles.length > 0 && (
            <div style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '0.5rem',
              marginBottom: '0.5rem',
            }}>
              {attachedFiles.map((file, index) => (
                <div key={`preview-${index}`} style={{
                  display: 'flex',
                  alignItems: 'center',
                  padding: '0.4rem 0.6rem',
                  gap: '0.5rem',
                  backgroundColor: darkMode ? '#2d3748' : '#fff',
                  border: `1px solid ${modalBorder}`,
                  borderRadius: '0.5rem',
                  maxWidth: isMobile ? '80%' : '350px',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
                  transition: 'all 0.2s ease',
                }}>
                  {file.type.startsWith('image/') && attachedFilePreviews[index] ? (
                    <img src={attachedFilePreviews[index]} alt="Preview" style={{
                      width: '24px',
                      height: '24px',
                      objectFit: 'cover',
                      borderRadius: '0.25rem',
                      flexShrink: 0
                    }} />
                  ) : (
                    <Paperclip size={18} style={{ flexShrink: 0, color: primaryColor }} />
                  )}
                  <span style={{
                    flexGrow: 1,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    fontSize: '0.8rem',
                    color: textColor,
                  }}>
                    {file.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      console.log(`🗑️ Adjunto: Eliminando archivo ${file.name}.`);
                      setAttachedFiles(prev => prev.filter((_, i) => i !== index));
                      setAttachedFilePreviews(prev => prev.filter((_, i) => i !== index));
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: textColor,
                      cursor: 'pointer',
                      padding: '0.1rem',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: '50%',
                      flexShrink: 0,
                      userSelect: 'none',
                    }}
                    title="Remove attachment"
                  >
                    <XCircle size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', width: '100%', gap: '0.75rem', alignItems: 'flex-end' }}>
            <button
              type="button"
              onClick={() => {
                console.log(`📎 Adjuntar: Toggle modal de adjuntar. Estado actual: ${!showAttachModal}.`);
                setShowAttachModal(!showAttachModal)
              }}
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
                userSelect: 'none',
              }}
              onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}
              onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
              title="Attach file"
            >
              <Paperclip size={24} />
            </button>

            <textarea
              ref={inputRef}
              name="msg"
              placeholder={t('echoPage.typeQuestionPlaceholder')}
              disabled={loading || !!showActionModal}
              rows={1}
              style={{
                flex: 1,
                padding: '1rem 1.25rem',
                borderRadius: '1.5rem',
                border: `1px solid ${borderColor}`,
                fontSize: '1rem',
                backgroundColor: darkMode ? '#2d3748' : '#fff',
                color: textColor,
                boxShadow: 'inset 0 1px 3px rgba(0,0,0,0.05)',
                transition: 'all 0.2s ease',
                outline: 'none',
                resize: 'none',
                minHeight: '2.8rem',
                maxHeight: '150px',
                overflowY: 'auto',
                scrollbarWidth: 'thin',
                scrollbarColor: `${darkMode ? '#4a5568' : '#cbd5e0'} transparent`,
              }}
              onFocus={e => {
                e.target.style.borderColor = primaryColor;
                e.target.style.boxShadow = `0 0 0 3px ${primaryColor}40`;
              }}
              onBlur={e => {
                e.target.style.borderColor = borderColor;
                e.target.style.boxShadow = 'inset 0 1px 3px rgba(0,0,0,0.05)';
              }}
              onInput={(e) => {
                const target = e.target as HTMLTextAreaElement;
                target.style.height = 'auto';
                target.style.height = `${target.scrollHeight}px`;
              }}
              onKeyDown={handleKeyDown}
            />
            <button
              type={loading || streamingAssistantText !== null ? "button" : "submit"}
              onClick={
                loading || streamingAssistantText !== null
                  ? handleCancelResponse
                  : handleSubmit
              }
              disabled={!!showActionModal}
              style={{
                background: echoGradient,
                color: '#fff',
                border: 'none',
                padding: '0.8rem',
                borderRadius: loading || streamingAssistantText !== null ? '0.75rem' : '50%',
                width: '48px',
                height: '48px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: !!showActionModal ? 'not-allowed' : 'pointer',
                boxShadow: '0 4px 10px rgba(0,0,0,0.2)',
                transition: 'all 0.2s ease',
                flexShrink: 0,
                userSelect: 'none',
              }}
              onMouseEnter={e => {
                if (!showActionModal) e.currentTarget.style.transform = 'scale(1.05)';
              }}
              onMouseLeave={e => {
                if (!showActionModal) e.currentTarget.style.transform = 'scale(1)';
              }}
              onMouseDown={e => {
                if (!showActionModal) e.currentTarget.style.transform = 'scale(0.95)';
              }}
              onMouseUp={e => {
                if (!showActionModal) e.currentTarget.style.transform = 'scale(1.05)';
              }}
            >
              {loading || streamingAssistantText !== null ? (
                <div style={{
                  width: '20px',
                  height: '20px',
                  backgroundColor: 'white',
                  borderRadius: '2px',
                }} />
              ) : (
                <Send size={22} />
              )}
            </button>
          </div>

          {showAttachModal && (
            <div
              style={{
                position: 'absolute',
                bottom: 'calc(100% + 10px)',
                left: '0',
                backgroundColor: modalBg,
                border: `1px solid ${modalBorder}`,
                borderRadius: '0.75rem',
                boxShadow: '0 4px 15px rgba(0,0,0,0.2)',
                padding: '0.75rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
                zIndex: 101,
                minWidth: '160px',
                transition: 'all 0.2s ease',
                opacity: 0,
                // Assuming 'fadeInUp' is now in globals.css or another CSS file
                animation: 'fadeInUp 0.3s forwards',
              }}
            >
              <button
                onClick={() => handleAttachFile('image')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                  padding: '0.6rem 0.8rem',
                  borderRadius: '0.5rem',
                  border: 'none',
                  background: 'none',
                  color: textColor,
                  fontSize: '0.95rem',
                  cursor: 'pointer',
                  transition: 'background-color 0.2s ease',
                  userSelect: 'none',
                }}
                onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}
                onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
              >
                <Image size={20} /> Images
              </button>
            </div>
          )}
        </form>
      </section>

      <ActionModalManager
        modalState={showActionModal}
        onModalAction={handleModalCloseAndAssistantResponse}
        t={t}
      />

      {selectedImage && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: '100%',
            height: '100%',
            backgroundColor: 'rgba(0, 0, 0, 0.85)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 200,
            backdropFilter: 'blur(5px)',
            animation: 'fadeIn 0.3s forwards',
          }}
          onClick={() => {
            console.log("🖼️ Visor de imagen: Cerrando imagen seleccionada.");
            setSelectedImage(null)
          }}
        >
          <style>{`
            @keyframes fadeIn {
              from { opacity: 0; }
              to { opacity: 1; }
            }
          `}</style>
          <img
            src={selectedImage}
            alt="Image preview"
            style={{
              maxWidth: '90%',
              maxHeight: '90%',
              objectFit: 'contain',
              borderRadius: '0.75rem',
              boxShadow: '0 8px 30px rgba(0,0,0,0.5)',
              userSelect: 'none',
              animation: 'zoomIn 0.3s forwards',
            }}
            onClick={(e) => e.stopPropagation()}
          />
          <style>{`
            @keyframes zoomIn {
              from { transform: scale(0.9); opacity: 0.8; }
              to { transform: scale(1); opacity: 1; }
            }
          `}</style>
          <button
            onClick={() => setSelectedImage(null)}
            style={{
              position: 'absolute',
              top: isMobile ? '10px' : '20px',
              right: isMobile ? '10px' : '20px',
              background: 'rgba(255, 255, 255, 0.2)',
              border: 'none',
              borderRadius: '50%',
              padding: '10px',
              cursor: 'pointer',
              color: '#fff',
              fontSize: '1.5rem',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              transition: 'background-color 0.2s ease',
            }}
            onMouseEnter={e => e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.4)'}
            onMouseLeave={e => e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.2)'}
          >
            <XCircle size={30} />
          </button>
        </div>
      )}
    </div>
  );
}