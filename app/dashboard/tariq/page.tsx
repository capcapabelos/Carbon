'use client';

import { useState, useRef, useEffect } from 'react';
// Eliminados Plus, Check, ThumbsUp, ThumbsDown, RefreshCcw, Copy de aquí ya que MessageActions los usa
import { Send, Sparkles, Menu, ArrowLeft, Paperclip, Image, XCircle } from 'lucide-react'; 
import { summarizeMessage } from '@/lib/ai/utils/summarize';
import { useMessageRefs } from '@/hooks/useMessageRefs';
import { useDarkMode } from '@/context/DarkModeContext';
import MarkdownMessage from '@/components/dashboard/MarkdownMessage';
import { useUser } from '@clerk/nextjs';
import { useLanguage } from '@/context/LanguageContext'; // ⭐ VERIFICA ESTA RUTA SI TU CONTEXTO ESTÁ EN OTRA SUBCARPETA (e.g. '@/context/language/LanguageContext') ⭐
import { ChatMessage, Role, ContentPart } from '@/lib/ai/types';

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

// --- NUEVOS MODALES IMPORTADOS ---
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
// ----------------------------------

// Interfaz que extiende ChatMessage para incluir el adjunto de archivo para el UI
interface ChatMessageWithFile extends ChatMessage {
  fileAttachments?: {
    name: string;
    type: string;
    previewUrl?: string;
  }[];
  isEphemeral?: boolean;
  userFeedback?: 'like' | 'dislike' | null; // Añadido para feedback
}

// Interfaz para los argumentos iniciales que el LLM usó para la herramienta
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
  // --- Nuevos argumentos añadidos para los modales de generación/planificación ---
  platform?: string; // Para redes sociales, tendencias
  category?: string; // Para tendencias
  limit?: number; // Para tendencias, generación de items
  prompt?: string; // Para generación de imágenes
  style?: string; // Para generación de imágenes
  count?: number; // Para generación de imágenes
  campaignType?: string; // Para campañas de email
  mediaUrl?: string; // Para posts en redes sociales
  postType?: string; // Para posts en redes sociales (ej. 'ad', 'reel')
  contentType?: string; // Para generador de contenido
  topic?: string; // Para generador de contenido, planificador
  length?: string; // Para generador de contenido
  keywords?: string; // Para generador de contenido
  tone?: string; // Para generador de contenido
  planType?: string; // Para planificador
  duration?: string; // Para planificador
  specifics?: string; // Para planificador
  scriptType?: string; // Para scripts de ventas
  productService?: string; // Para scripts de ventas
  customerProfile?: string; // Para scripts de ventas
  objective?: string; // Para scripts de ventas, marketing
  documentType?: string; // Para documentos de negocio
  clientName?: string; // Para documentos de negocio
  projectName?: string; // Para documentos de negocio
  amount?: number; // Para documentos de negocio
  specificTerms?: string; // Para documentos de negocio
  processType?: string; // Para RRHH
  department?: string; // Para RRHH
  period?: string; // Para informes financieros
  includeDetails?: string; // Para informes financieros
  // --------------------------------------------------------------------------------
}

// Componente para manejar la renderización de modales de acción.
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

  const ModalComponents: { [key: string]: React.ComponentType<any> } = {
  createGoogleCalendarEvent: CalendarEventModal,
  createGmailDraft: GmailDraftModal,
  createShopifyProduct: ShopifyProductModal,
  uploadGoogleDriveFile: GoogleDriveUploadModal,
  createInstagramPost: InstagramPostModal,
  createFacebookPagePost: FacebookPagePostModal,
  createLinkedInPost: LinkedInPostModal,
  NotionPageModal: NotionPageModal, // <-- Make sure this line is correct, it should be createNotionPage
  createNotionPage: NotionPageModal, // Corrected or added based on your prior list
  sendGmailEmail: SendGmailEmailModal,
  updateShopifyProductStock: ShopifyProductStockModal,
  updateShopifyProductPrice: ShopifyProductPriceModal,
  shareGoogleDriveFile: GoogleDriveShareFileModal,
  createGoogleDriveFolder: GoogleDriveCreateFolderModal,
  updateNotionPage: NotionPageUpdateModal,
  // --- NUEVOS MAPEOS DE MODALES ---
  viralTrendFinder: ViralTrendFinderModal,
  imageGeneration: ImageGenerationModal,
  // Modales fusionados para tipos de email/campañas
  campaignEmailGenerator: SendEmailCampaignModal,
  emailNewsletterWriter: SendEmailCampaignModal,
  emailOutreachSender: SendEmailCampaignModal,
  // Modales fusionados para posts en redes sociales
  facebookAdsWriter: SocialMediaPostModal,
  facebookPostWriter: SocialMediaPostModal,
  xPostGenerator: SocialMediaPostModal,
  tikTokWriter: SocialMediaPostModal,
  reelsScriptWriter: SocialMediaPostModal,
  // Modales fusionados para generación de contenido general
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
  // Modales fusionados para planificadores
  scheduleCreator: PlannerModal,
  mealPlanner: PlannerModal,
  workoutPlanner: PlannerModal,
  tripPlanner: PlannerModal,
  birthdayOrganizer: PlannerModal,
  interviewPlanner: PlannerModal,
  // Modales fusionados para estrategias de marketing
  marketingStrategyGenerator: MarketingStrategyModal,
  newsletterStrategy: MarketingStrategyModal,
  socialMediaStrategy: MarketingStrategyModal,
  // Modales fusionados para scripts de ventas
  coldCalling: SalesScriptGeneratorModal,
  closingCallScriptWriter: SalesScriptGeneratorModal,
  discoveryCallScriptWriter: SalesScriptGeneratorModal,
  // Modales fusionados para documentos de negocio
  proposalBuilder: BusinessDocumentGeneratorModal,
  salesContractGenerator: BusinessDocumentGeneratorModal,
  // Modales fusionados para RRHH
  employeeOnboard: HRProcessCreatorModal,
  jobDescriptionWriter: HRProcessCreatorModal,
  incentivePlanGenerator: HRProcessCreatorModal, // <-- Corrected this line
  // Modales fusionados para informes financieros
  financialReporter: FinancialReportGeneratorModal,
  balanceSheetGenerator: FinancialReportGeneratorModal,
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
      initialArgs={modalState.arguments}
      t={t}
    />
  );
};
// --- Componente principal de la página de Tariq ---
export default function TariqPage() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const { t } = useLanguage();

  const assistantName = "Tariq";
  const brainStoreKey = 'tariq'; // Original storeKey para Tariq
  const savedMessagesStoreKey = 'blue'; // ⭐ storeKey para mensajes guardados en el Brain general ⭐

  const [messages, setMessages] = useState<ChatMessageWithFile[]>([
    {
      role: 'tariq',
      content: t('tariqPage.initialGreeting', { assistantName: assistantName }),
    },
  ]);
  const [historyItems, setHistoryItems] = useState<{ summary: string; index: number }[]>([]);
  const [loading, setLoading] = useState(false);
  const [streamingAssistantText, setStreamingAssistantText] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const messageRefs = useMessageRefs(messages.length + (streamingAssistantText ? 1 : 0) + (messages.filter(m => m.role === 'user' && m.fileAttachments).length));

  const abortControllerRef = useRef<AbortController | null>(null);

  // ⭐ ELIMINADO: saveAnimationStatus ya no se gestiona aquí, sino en MessageActions.tsx
  // const [saveAnimationStatus, setSaveAnimationStatus] = useState<{ [key: number]: boolean }>({});
  const [isMobile, setIsMobile] = useState(false);
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);
  const [showAttachModal, setShowAttachModal] = useState(false);

  const [showActionModal, setShowActionModal] = useState<ActionModalState | null>(null);

  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [attachedFilePreviews, setAttachedFilePreviews] = useState<string[]>([]);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);

  // Colores específicos para Tariq
  const primaryColor = '#C5B358'; // Dorado/Ocre
  const tariqGradient = 'linear-gradient(135deg, #D4AF37, #C5B358)'; // Un degradado dorado
  const accentColor = darkMode ? '#A5912F' : '#9B8731'; // Dorado más oscuro para acentos
  
  const userBubbleBg = tariqGradient;
  const userBubbleText = '#fff';

  // MODIFICACIONES CLAVE AQUÍ: Burbuja del asistente más sutil y sin sombra
  const assistantBubbleBg = 'transparent'; // Fondo transparente para el asistente
  const assistantBubbleText = darkMode ? '#E0E0E0' : '#374151';
  const assistantBubbleShadow = 'none'; // Sin sombra para el asistente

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
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }
  }, [messages, loading, streamingAssistantText, showActionModal]);

  // Función para guardar en el Brain (USA EL NUEVO savedMessagesStoreKey)
  const saveToBrain = async (text: string, messageIndex: number) => {
    if (!user || !user.id) {
      console.error('Error: User not authenticated or ID not available to save to Brain.');
      return;
    }

    const body = {
      userId: user.id,
      storeKey: savedMessagesStoreKey, // ⭐ MODIFICACIÓN CLAVE: Ahora siempre usa 'blue' ⭐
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
    } finally {
      // La animación se maneja completamente en MessageActions.tsx
    }
  };

  // Manejador para el cambio de múltiples archivos
  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []); // Convertir FileList a array
    let newFiles = [...attachedFiles];
    let newPreviews = [...attachedFilePreviews];

    for (const file of files) {
      if (newFiles.length >= 3) { // Límite de 3 imágenes
        alert(t('tariqPage.maxFilesWarning') || 'You can only attach up to 3 files.');
        break;
      }
      newFiles.push(file);

      if (file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onloadend = () => {
          newPreviews.push(reader.result as string);
          setAttachedFilePreviews([...newPreviews]); // Asegurarse de actualizar el estado con el nuevo array
        };
        reader.readAsDataURL(file);
      } else {
        // Para tipos de archivo no imagen, se podría usar un placeholder o ícono.
        // Por simplicidad, por ahora no generamos previewUrl para no imágenes.
        newPreviews.push(''); // Deja un espacio en el array de previews
      }
    }
    setAttachedFiles(newFiles);
  };

  const handleAttachFile = (fileType: 'image' | 'document') => {
    setShowAttachModal(false);

    if (fileInputRef.current) {
      fileInputRef.current.multiple = true; // CAMBIO: Habilitar selección múltiple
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

  // ⭐ CAMBIO/AJUSTE IMPLEMENTADO (Puntos 2 y 3): Función para cancelar la respuesta del asistente ⭐
  const handleCancelResponse = () => {
    if (abortControllerRef.current) {
      console.log("ℹ️ Frontend: Abortando la solicitud de respuesta del asistente.");
      abortControllerRef.current.abort(); // Llama a abort() en la controladora
      setLoading(false); // Detener el indicador de carga inmediatamente
      setStreamingAssistantText(null); // Ocultar la burbuja de streaming en tiempo real inmediatamente
      // La consolidación del contenido final (o el mensaje efímero) se hará en el catch de fetch
    }
  };

  // Manejador para la acción del modal (confirmar/cancelar)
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

    // Crea un nuevo AbortController para cada nueva solicitud.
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
            console.log("ℹ️ Frontend: Acción de modal CANCELADA por el usuario. Notificando al backend.");
            requestBody = {
                prompt: `El usuario ha cancelado la acción de herramienta '${originalModalState.functionName}' con los detalles preliminares: ${JSON.stringify(originalModalState.arguments)}.`,
                userId: currentUserId,
                history: prevHistory,
                isModalCancelled: true,
            };
        } else { // status === 'confirmed'
            console.log("ℹ️ Frontend: Acción de modal CONFIRMADA por el usuario. Enviando argumentos modificados al backend.");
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

        const res = await fetch('/api/tariq', { // ⭐ CAMBIO/AJUSTE IMPLEMENTADO: Ruta a /api/tariq ⭐
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestBody),
            signal: controller.signal, // Vincula la señal de aborto a la petición
        });

        if (!res.ok) {
            let errorData;
            try { errorData = await res.json(); } catch (e) { errorData = await res.text(); }
            throw new Error(`HTTP error! status: ${res.status}. Details: ${JSON.stringify(errorData)}`);
        }

        const contentType = res.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
            const actionResponse: ActionModalState = await res.json();
            console.log('✅ Frontend: Recibida respuesta JSON de acción (FULL OBJECT):', actionResponse);
            setShowActionModal(actionResponse);
            setLoading(false);
            return;
        } else {
            // Manejar la respuesta como un stream de texto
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

            setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent }]);
            setStreamingAssistantText(null);
            setLoading(false);
        }
    } catch (error: any) {
        if (error.name === 'AbortError') {
            console.log("ℹ️ Solicitud de asistente abortada por el usuario.");
            if (accumulatedContent.trim().length > 0) {
                setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent }]);
            } else {
                setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('tariqPage.responseStopped'), isEphemeral: true }]);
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
    }
  };


  // Manejador para el envío del formulario de chat
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setShowActionModal(null);
    const value = inputRef.current?.value.trim();
    const trimmedValue = value || '';

    if (!trimmedValue && attachedFiles.length === 0) return;

    if (!isLoaded || !user || !user.id) {
      setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('tariqPage.authError') }]);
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
        if (fileData.type.startsWith('image/')) {
            contentParts.push({
                type: 'image_url',
                image_url: { url: fileData.previewUrl! }
            });
        } else {
            contentParts.push({
                type: 'text',
                text: `[Archivo adjunto: ${fileData.name}, tipo: ${fileData.type}]`
            });
        }

        messageFileAttachments.push({
            name: fileData.name,
            type: fileData.type,
            previewUrl: fileData.previewUrl,
        });

        filesToSend.push({
            base64: fileData.base64,
            name: fileData.name,
            type: fileData.type,
        });
    });

    userMessage = {
      role: 'user',
      content: contentParts,
      fileAttachments: messageFileAttachments.length > 0 ? messageFileAttachments : undefined,
    };

    setMessages(prev => [...prev, userMessage]);
    if (inputRef.current) inputRef.current.value = '';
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

      const body: { prompt: string; userId: string; history: any[]; files?: { base64: string; name: string; type: string; }[]; } = {
        prompt: trimmedValue,
        userId: currentUserId,
        history: prevHistory,
      };

      if (filesToSend.length > 0) {
        body.files = filesToSend;
      }


      const res = await fetch('/api/tariq', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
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
        console.log('✅ Frontend: Recibida respuesta JSON de acción (FULL OBJECT):', actionResponse);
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
              console.log("ℹ️ Lectura del stream abortada durante handleSubmit.");
            } else {
              throw readError;
            }
          }
        };

        await readStream();

        setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent }]);
        setStreamingAssistantText(null);
        setLoading(false);

        if (trimmedValue && trimmedValue.length > 8) {
          const summary = summarizeMessage(trimmedValue);
          setHistoryItems(prev => [...prev, { summary, index: messages.length }]);
        }
      }

    } catch (error: any) {
      if (error.name === 'AbortError') {
        console.log("ℹ️ Solicitud de asistente abortada por el usuario.");
        if (accumulatedContent.trim().length > 0) {
          setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent }]);
        } else {
          setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('tariqPage.responseStopped'), isEphemeral: true }]);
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
    }
  };

  // Reiniciar el chat
  const handleNewChat = () => {
    setMessages([
      { role: 'tariq', content: t('tariqPage.initialGreeting', { assistantName: assistantName }) },
    ]);
    setHistoryItems([]);
    // No es necesario setSaveAnimationStatus aquí
    setStreamingAssistantText(null);
    setAttachedFiles([]);
    setAttachedFilePreviews([]);
    setSelectedImage(null);
    setShowActionModal(null);
    if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
    }
    if (isMobile) {
      setShowMobileSidebar(false);
    }
  };

  // Desplazarse al mensaje específico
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

  // Manejador de teclado para enviar con Enter
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e as unknown as React.FormEvent);
    }
  };

  // Estados de carga y autenticación inicial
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
        Cargando asistente...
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
        {t('tariqPage.notAuthenticated')}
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
      {/* Mobile Header (Conditional) */}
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

      {/* Sidebar (Conditional Rendering and Positioning for Mobile) */}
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
          boxShadow: '0 0 20px rgba(0,0,0,0.3)', // Box shadow consistent across mobile/desktop when open
          flexShrink: 0,
          overflowY: 'auto',
        }}
      >
        {/* Mobile Sidebar Header */}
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
              <span style={{ fontSize: '1.2rem', fontWeight: 600 }}>{t('tariqPage.historyTitle')}</span>
            </button>
          </div>
        )}

        {/* Sidebar Content */}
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
              // Centered content for image placeholder
              justifyContent: 'center',
              fontWeight: 600,
              fontSize: '1.1rem',
              color: darkMode ? '#A0A0A0' : '#6B7280',
              boxShadow: '0 4px 10px rgba(0,0,0,0.1)',
              transition: 'background-color 0.3s ease, color 0.3s ease',
            }}
          >
            [ Tariq Image Placeholder ]
          </div>

          <h2 style={{ fontSize: '1.75rem', fontWeight: 700, marginBottom: '0.5rem', color: textColor }}>{assistantName}</h2>
          <p style={{ fontSize: '0.95rem', opacity: 0.9, lineHeight: 1.5, color: textColor }}>
            {t('tariqPage.assistantRole')}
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
            <Sparkles size={18} /> {t('tariqPage.newChatButton')}
          </button>
        </div>

        {/* History Section within Sidebar */}
        <div
          style={{
            flex: 1,
            marginTop: '2rem',
            overflowY: 'auto',
            paddingRight: '0.5rem',
            scrollbarWidth: 'thin',
            scrollbarColor: `${darkMode ? '#4A4A4A' : '#C4C4C4'} transparent`,
            WebkitOverflowScrolling: 'touch',
          }}
        >
          <h4 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '1rem', color: textColor }}>{t('tariqPage.historyTitle')}</h4>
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
                {t('tariqPage.noHistory')}
              </p>
            )}
          </ul>
        </div>
      </aside>

      {/* Main Chat Section (Flexible and Content Scrollable) */}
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
        {/* Welcome Section (hidden on mobile for full chat experience) */}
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
              {t('tariqPage.initialGreeting', { assistantName: assistantName })}
            </h1>
          </div>
        )}

        {/* Chat Messages Container (THE ONLY SCROLLABLE PART) */}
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
          {allMessagesToRender.map((msg, i) => (
            // Container for each message (bubble + attachment if exists)
            <div
              key={`message-block-${i}`}
              ref={messageRefs[i]}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
                alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                maxWidth: msg.isEphemeral ? 'auto' : (isMobile ? '90%' : '75%'), // Ancho para mensajes efímeros vs. normales
                width: msg.isEphemeral ? 'fit-content' : 'auto', // Ajuste de ancho para efímeros
              }}
            >
              {/* Bloque para MÚLTIPLES adjuntos enviados */}
              {msg.role === 'user' && msg.fileAttachments && msg.fileAttachments.length > 0 && (
                <div
                  style={{
                    alignSelf: 'flex-end', // Siempre a la derecha para mensajes de usuario
                    display: 'flex',
                    flexDirection: 'column', // Los adjuntos se apilan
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
                        cursor: attachment.type.startsWith('image/') ? 'pointer' : 'default', // Cursor de puntero para imágenes
                      }}
                      onClick={() => { // Click para abrir la imagen en grande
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
                          {/* Usar Paperclip genérico en lugar de iconos específicos */}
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
                    alignSelf: 'center', // Centrar el mensaje efímero
                    color: ephemeralMessageColor, // Color pálido
                    fontSize: '0.85rem',
                    padding: '0.2rem 0.5rem',
                    borderRadius: '0.5rem',
                    transition: 'color 0.3s ease',
                    textAlign: 'center',
                    fontStyle: 'italic',
                    width: '100%',
                    maxWidth: '300px' // Limitar el ancho para que no ocupe toda la pantalla
                  }}
                >
                  <MarkdownMessage text={typeof msg.content === 'string' ? msg.content : ''} />
                </div>
              ) : (
                ((typeof msg.content === 'string' ? msg.content : msg.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join('')).trim().length > 0 || !(msg.fileAttachments && msg.fileAttachments.length > 0)) && (
                  <div
                    style={{
                      alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                      background: msg.role === 'user' ? userBubbleBg : assistantBubbleBg, // Aplicado el nuevo fondo sutil
                      color: msg.role === 'user' ? userBubbleText : assistantBubbleText,
                      padding: msg.role === 'user' ? '0.75rem 1rem' : '0', // Padding 0 para mensajes del asistente
                      borderRadius: msg.role === 'user' ? '1.25rem' : '0', // BorderRadius 0 para mensajes del asistente
                      borderTopLeftRadius: msg.role === 'user' ? '1.25rem' : '0',
                      borderTopRightRadius: msg.role === 'user' ? '0.5rem' : '1.25rem',
                      maxWidth: '100%',
                      boxShadow: msg.role === 'user' ? '0 3px 8px rgba(0,0,0,0.1)' : assistantBubbleShadow, // Aplicada la nueva sombra sutil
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

              {/* Componente MessageActions para mensajes del asistente */}
              {msg.role !== 'user' && !msg.isEphemeral && (
                <MessageActions
                  messageContent={
                    typeof msg.content === 'string'
                      ? msg.content
                      : msg.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join('')
                  }
                  messageId={i}
                  onRegenerate={() => {
                    const lastUserMessage = allMessagesToRender.filter((m, idx) => m.role === 'user' && idx < i).pop();

                    if (lastUserMessage) {
                      const textContent = typeof lastUserMessage.content === 'string'
                        ? lastUserMessage.content
                        : lastUserMessage.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join('');

                      if (textContent) {
                        setMessages(prev => prev.filter((_, idx) => idx < i));
                        if (inputRef.current) {
                           inputRef.current.value = textContent;
                           handleSubmit({ preventDefault: () => {} } as React.FormEvent);
                        }
                      } else {
                        alert(t('tariqPage.noPreviousTextMessageToRegenerate') || "No hay mensaje de texto anterior para regenerar.");
                      }
                    } else {
                        alert(t('tariqPage.noPreviousMessageToRegenerate') || "No hay mensaje anterior para regenerar.");
                    }
                  }}
                  onShare={(contentToShare) => {
                    if (navigator.share) {
                      navigator.share({
                        title: t('tariqPage.shareTitle') || 'Message from Tariq',
                        text: contentToShare,
                      }).catch((error) => console.error('Error al compartir:', error));
                    } else {
                      navigator.clipboard.writeText(contentToShare);
                    }
                  }}
                  currentUserFeedback={msg.userFeedback}
                  onSendFeedback={(id, feedback) => {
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

          {/* Renderizado condicional del texto de streaming EN VIVO (fuera del map) */}
          {loading && streamingAssistantText !== null && streamingAssistantText.trim().length > 0 && (
              <div
                key="streaming-message-tariq" // Clave única para el mensaje de streaming
                style={{
                  alignSelf: 'flex-start',
                  background: assistantBubbleBg,
                  color: assistantBubbleText,
                  padding: '0', // Sin padding para streaming
                  borderRadius: '0', // Sin border-radius para streaming
                  maxWidth: '100%',
                  boxShadow: assistantBubbleShadow,
                  position: 'relative',
                  transition: 'all 0.2s ease',
                  fontSize: isMobile ? '0.95rem' : 'inherit',
                  wordBreak: 'break-word',
                }}
              >
                <MarkdownMessage text={streamingAssistantText} />
              </div>
          )}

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
                whiteSpace: 'nowrap', // Added to keep dots on one line
              }}
            >
              <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: 'currentColor', animation: 'bounce 1s infinite alternate' }} />
              <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: 'currentColor', animation: 'bounce 1s infinite alternate 0.2s' }} />
              <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: 'currentColor', animation: 'bounce 1s infinite alternate 0.4s' }} />
              <style>{`@keyframes bounce { 0% { transform: translateY(0); opacity: 0.7; } 100% { transform: translateY(-6px); opacity: 1; } }`}</style>
            </div>
          )}
        </div>

        {/* Input Form (Always visible at the bottom) */}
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
          {/* Hidden file input */}
          <input
            type="file"
            ref={fileInputRef}
            onChange={onFileChange}
            style={{ display: 'none' }}
            multiple // Permite la selección de múltiples archivos
          />

          {/* Previsualización de archivos adjuntos (si hay alguno) */}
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

          {/* Text input and action buttons container */}
          <div style={{ display: 'flex', width: '100%', gap: '0.75rem', alignItems: 'flex-end' }}>
            {/* Attach button */}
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
                userSelect: 'none',
              }}
              onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}
              onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
              title="Attach file"
            >
              <Paperclip size={24} />
            </button>

            {/* Message input textarea */}
            <textarea
              ref={inputRef}
              name="msg"
              placeholder={t('tariqPage.typeQuestionPlaceholder')}
              disabled={loading || !!showActionModal} // Disable if modal is open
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
            {/* Send/Stop button */}
            <button
              type={loading || streamingAssistantText !== null ? "button" : "submit"}
              onClick={
                loading || streamingAssistantText !== null
                  ? handleCancelResponse
                  : handleSubmit
              }
              disabled={!!showActionModal} // Button is ONLY disabled if action modal is open
              style={{
                background: tariqGradient, // Use Tariq's gradient for send button
                color: '#fff',
                border: 'none',
                padding: '0.8rem',
                borderRadius: loading || streamingAssistantText !== null ? '0.75rem' : '50%',
                width: '48px', // Increased size
                height: '48px', // Increased size
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: !!showActionModal ? 'not-allowed' : 'pointer', // Pointer cursor always unless modal is open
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
                // Square icon for "stop"
                <div style={{
                  width: '20px',
                  height: '20px',
                  backgroundColor: 'white',
                  borderRadius: '2px',
                }} />
              ) : (
                // Original paper plane icon
                <Send size={22} />
              )}
            </button>
          </div>

          {/* Attach modal (absolute positioning relative to form) */}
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
                animation: 'fadeInUp 0.3s forwards',
              }}
            >
              <style>{`
                @keyframes fadeInUp {
                  from {
                    opacity: 0;
                    transform: translateY(10px);
                  }
                  to {
                    opacity: 1;
                    transform: translateY(0);
                  }
                }
              `}</style>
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
              {/* You can add more attachment options here */}
            </div>
          )}
        </form>
      </section>

      {/* Render ActionModalManager for tool interactions */}
      <ActionModalManager
        modalState={showActionModal}
        onModalAction={handleModalCloseAndAssistantResponse}
        t={t}
      />

      {/* Image preview modal */}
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
          onClick={() => setSelectedImage(null)} // Close on clicking outside the image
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
            onClick={(e) => e.stopPropagation()} // Prevent click on image from closing modal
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