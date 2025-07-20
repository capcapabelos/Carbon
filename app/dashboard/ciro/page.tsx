'use client';

import { useState, useRef, useEffect } from 'react';
import { Send, Plus, Check, Sparkles, Menu, ArrowLeft, Paperclip, Image, XCircle } from 'lucide-react';
import { summarizeMessage } from '@/lib/ai/utils/summarize';
import { useMessageRefs } from '@/hooks/useMessageRefs';
import { useDarkMode } from '@/context/DarkModeContext';
import MarkdownMessage from '@/components/dashboard/MarkdownMessage';
import { useUser } from '@clerk/nextjs';
import { useLanguage } from '@/context/LanguageContext';
import { ChatMessage, Role, ContentPart } from '@/lib/ai/types';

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

// Interfaz que extiende ChatMessage para incluir el adjunto de archivo para el UI
interface ChatMessageWithFile extends ChatMessage {
  fileAttachments?: { // CAMBIO: Ahora es un array para múltiples adjuntos
    name: string;
    type: string;
    previewUrl?: string; // URL Base64 para imágenes o icono para documentos
  }[];
}

// 3. Definir el Componente ActionModalManager:
// Dentro de page.tsx, antes del export default function CiroPage()
interface ActionModalManagerProps {
  modalState: ActionModalState | null;
  onClose: (modalFunctionResult: ActionModalState) => void;
}

const ActionModalManager: React.FC<ActionModalManagerProps> = ({ modalState, onClose }) => {
  if (!modalState) return null;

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
    // Asegúrate de añadir aquí cualquier otro modal que crees
  };

  const SpecificModal = ModalComponents[modalState.functionName];

  if (!SpecificModal) {
    console.warn(`No hay componente de modal definido para la función: ${modalState.functionName}`);
    return null; 
  }

  const detailsToPass = modalState.result.action_details || modalState.result;

  return (
    <SpecificModal
      isOpen={true}
      onClose={() => onClose(modalState)}
      actionDetails={detailsToPass}
      initialArgs={modalState.arguments}
    />
  );
};


export default function CiroPage() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const { t } = useLanguage();

  const assistantName = "Ciro"; // <--- Nombre del asistente: Ciro
  const storeKey = 'blue';

  const [messages, setMessages] = useState<ChatMessageWithFile[]>([
    {
      role: 'ciro', // <--- Rol del asistente
      content: t('ciroPage.initialGreeting', { assistantName: assistantName }),
    },
  ]);
  const [historyItems, setHistoryItems] = useState<{ summary: string; index: number }[]>([]);
  const [loading, setLoading] = useState(false);
  const [streamingAssistantText, setStreamingAssistantText] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // messageRefs ajustado para el nuevo esquema de claves y posibles bloques de archivo
  const messageRefs = useMessageRefs(messages.length + (streamingAssistantText ? 1 : 0) + (messages.filter(m => m.role === 'user' && m.fileAttachments).length)); // CAMBIO: Adaptado para múltiples adjuntos


  const [saveAnimationStatus, setSaveAnimationStatus] = useState<{ [key: number]: boolean }>({});
  const [isMobile, setIsMobile] = useState(false);
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);
  const [showAttachModal, setShowAttachModal] = useState(false);

  // CAMBIO: Ahora son arrays para múltiples archivos y previsualizaciones
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [attachedFilePreviews, setAttachedFilePreviews] = useState<string[]>([]);
  const [selectedImage, setSelectedImage] = useState<string | null>(null); // NUEVO ESTADO para el modal de imagen en grande

  // 4. Estado showActionModal:
  // Dentro de CiroPage component
  const [showActionModal, setShowActionModal] = useState<ActionModalState | null>(null);

  // Colores y gradientes para Ciro (Azul Sereno y Profesional)
  const primaryColor = '#3B82F6'; // Azul principal
  const accentColor = darkMode ? '#2563EB' : '#1D4ED8'; // Azul más oscuro para acentos o bordes
  const userBubbleBg = primaryColor; // Burbuja de usuario en azul sólido
  const userBubbleText = '#fff';

  // MODIFICACIONES CLAVE AQUÍ: Fondo de burbuja de asistente y sombra para "perfilado elegante"
  const assistantBubbleBg = darkMode ? 'rgba(255, 255, 255, 0.03)' : 'rgba(0, 0, 0, 0.02)'; // Fondo casi invisible
  const assistantBubbleText = darkMode ? '#E0E0E0' : '#374151'; // Texto: gris claro/oscuro
  const assistantBubbleShadow = '0 1px 3px rgba(0,0,0,0.05)'; // Sombra sutil para perfilar

  const pageBg = darkMode ? '#171717' : '#F9FAFB'; // Fondo de página: casi negro/casi blanco
  const sidebarBg = darkMode ? '#1F1F1F' : '#F3F4F6'; // Fondo sidebar: gris oscuro/claro
  const textColor = darkMode ? '#E0E0E0' : '#374151'; // Color de texto general
  const borderColor = darkMode ? '#333333' : '#D1D5DB'; // Color de bordes
  const modalBg = darkMode ? '#2d3748' : '#fff'; // Colores del modal
  const modalBorder = darkMode ? '#4a5568' : '#e2e8f0';


  // --- Effect for Mobile View Detection ---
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

  // 7. Actualizar useEffect de scrollRef:
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }
  }, [messages, loading, streamingAssistantText, showActionModal]); // <-- Añadido

  // Function to save to Brain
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
      source: `chat-${assistantName.toLowerCase()}`, // Fuente dinámica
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

  // CAMBIO: Handler for multiple file change
  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []); // Convertir FileList a array
    let newFiles = [...attachedFiles];
    let newPreviews = [...attachedFilePreviews];

    for (const file of files) {
      if (newFiles.length >= 3) { // Límite de 3 imágenes
        alert(t('ciroPage.maxFilesWarning') || 'You can only attach up to 3 files.');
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
    // Nota: setAttachedFilePreviews se actualiza asíncronamente dentro del reader.onloadend
    // Por eso usamos una copia del array y lo actualizamos de forma inmutable.
  };

  // Manejador para el modal de adjuntar archivo
  const handleAttachFile = (fileType: 'image' | 'document') => {
    setShowAttachModal(false); // Cierra el modal una vez seleccionado el tipo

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
      fileInputRef.current.click(); // Abre el explorador de archivos
    }
  };

  // 5. Función handleModalCloseAndAssistantResponse:
  const handleModalCloseAndAssistantResponse = async (modalActionState: ActionModalState) => {
    setShowActionModal(null); // Primero, cierra el modal visualmente

    if (!user || !user.id) {
        console.error('Error: Usuario no autenticado o ID no disponible para generar respuesta tras modal.');
        return;
    }

    setLoading(true); // Muestra el indicador de carga
    setStreamingAssistantText(null); // Limpia texto de streaming previo

    let accumulatedContent = '';

    try {
        const prevHistory = messages.slice(-10)
            .filter(m => m.role === 'user' || m.role === assistantName.toLowerCase())
            .map(m => ({
                role: m.role,
                content: typeof m.content === 'string'
                    ? m.content
                    : m.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(' ')
            }));

        // El prompt interno informa al LLM que la acción ha sido completada.
        const internalPrompt = `La acción de herramienta '${modalActionState.functionName}' ha sido completada con el siguiente resultado: ${JSON.stringify(modalActionState.result)}. Por favor, genera una breve confirmación para el usuario y cualquier información relevante que deba saber sobre la acción ejecutada.`;

        const res = await fetch('/api/ciro', { // <--- RUTA CORRECTA: /api/ciro
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                prompt: internalPrompt, // El prompt interno para el LLM
                userId: user.id,
                history: prevHistory, // Historial conversacional
                isModalConfirmation: true, // FLAG CLAVE: Es una confirmación de modal
            }),
        });

        if (!res.ok) {
            let errorData;
            try { errorData = await res.json(); } catch (e) { errorData = await res.text(); }
            throw new Error(`HTTP error! status: ${res.status}. Details: ${JSON.stringify(errorData)}`);
        }

        const reader = res.body!.getReader();
        const decoder = new TextDecoder();

        const readStream = async () => {
            while (true) {
                const { done, value } = await reader.read();
                if (done) { break; }
                const chunk = decoder.decode(value, { stream: true });
                accumulatedContent += chunk;
                setStreamingAssistantText(accumulatedContent);
            }
        };
        await readStream();

        setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent }]);
        setStreamingAssistantText(null);
        setLoading(false);

    } catch (error: any) {
        console.error('Error al generar respuesta del asistente después del modal:', error);
        setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: `Lo siento, no pude generar una confirmación de la acción. Hubo un error: ${error.message || 'Error desconocido'}` }]);
        setStreamingAssistantText(null);
        setLoading(false);
    }
  };


  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // 6. También, añade setShowActionModal(null); al principio de handleSubmit para limpiar cualquier modal abierto antes de una nueva consulta.
    setShowActionModal(null); 
    const value = inputRef.current?.value.trim();
    const trimmedValue = value || ''; // Ensure value is always a string

    // If no text or file, do nothing
    if (!trimmedValue && attachedFiles.length === 0) return;

    if (!isLoaded || !user || !user.id) {
        setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('echoPage.authError') }]);
        console.error(`Error: User not authenticated or ID not available for ${assistantName}.`);
        return;
    }
    const currentUserId = user.id;

    // CREATE THE USER MESSAGE OBJECT WITH FILE INFORMATION
    let userMessage: ChatMessageWithFile;
    const contentParts: ContentPart[] = []; // To build multimodal content
    const messageFileAttachments: { name: string; type: string; previewUrl?: string; }[] = []; // Array para adjuntos del mensaje en UI
    const filesToSend: { base64: string; name: string; type: string; }[] = []; // Array para enviar al backend

    if (trimmedValue) {
        contentParts.push({ type: 'text', text: trimmedValue });
    }

    // CAMBIO: Crear un array de promesas para la lectura de todos los archivos adjuntos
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
            reader.readAsDataURL(file); // Leer el archivo como Data URL (Base64)
        });
    });

    // ESPERAR A QUE TODOS LOS ARCHIVOS SE HAYAN LEÍDO Y CONVERTIDO A BASE64
    const resolvedFiles = await Promise.all(fileReadingPromises);

    // CAMBIO: Procesar los archivos resueltos para construir el mensaje del usuario y el array filesToSend
    resolvedFiles.forEach(fileData => {
        // Añadir al 'content' del mensaje para el LLM (lo que el modelo verá en el prompt)
        if (fileData.type.startsWith('image/')) {
            contentParts.push({
                type: 'image_url',
                image_url: { url: fileData.previewUrl! } // Usa el Base64 como URL para la imagen
            });
        } else {
            // Para archivos que no son imágenes, agregar un marcador de posición de texto
            contentParts.push({
                type: 'text',
                text: `[Archivo adjunto: ${fileData.name}, tipo: ${fileData.type}]`
            });
        }

        // Añadir a 'messageFileAttachments' para la previsualización en la UI del mensaje del usuario
        messageFileAttachments.push({
            name: fileData.name,
            type: fileData.type,
            previewUrl: fileData.previewUrl,
        });

        // Añadir a 'filesToSend' para enviarlo al backend de la IA
        filesToSend.push({
            base64: fileData.base64,
            name: fileData.name,
            type: fileData.type,
        });
    });

    userMessage = {
        role: 'user',
        content: contentParts, // Content es un array de ContentPart (texto + imágenes)
        fileAttachments: messageFileAttachments.length > 0 ? messageFileAttachments : undefined, // Si hay adjuntos, asignarlos
    };

    setMessages(prev => [...prev, userMessage]); // Add message to chat
    if (inputRef.current) inputRef.current.value = '';
    setAttachedFiles([]); // Clear attached files
    setAttachedFilePreviews([]); // Ya no es estrictamente necesario, se genera en resolvedFiles

    setLoading(true);
    setStreamingAssistantText(null);

    let accumulatedContent = '';

    try {
        // Process history for backend: Convert ContentPart[] to string for summarizeChatHistory
        const prevHistory = messages.slice(-10).filter(m => m.role === 'user' || m.role === assistantName.toLowerCase())
            .map(m => ({
                role: m.role,
                content: typeof m.content === 'string'
                    ? m.content
                    : m.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(' ')
            }));

        // Prepare request body for backend
        const body: { prompt: string; userId: string; history: any[]; files?: { base64: string; name: string; type: string; }[]; } = {
            prompt: trimmedValue, // Main prompt text
            userId: currentUserId,
            history: prevHistory,
        };

        // Si hay archivos para enviar, añadirlos al body
        if (filesToSend.length > 0) {
            body.files = filesToSend;
        }

        // --- LÍNEAS DE DEPURACIÓN AÑADIDAS AQUÍ (Frontend) ---
        console.log("DEBUG FRONTEND ENVÍO: Contenido del body ANTES del fetch:");
        console.log("   prompt:", body.prompt);
        console.log("   userId:", body.userId);
        console.log("   history (length):", body.history.length);
        console.log("   files (length):", body.files?.length);
        if (body.files && body.files.length > 0) {
            const fileForDebug = body.files[0];
            console.log("   Primer archivo a enviar (name):", fileForDebug.name);
            console.log("   Primer archivo a enviar (type):", fileForDebug.type);
            console.log("   Primer archivo a enviar (base64 length):", fileForDebug.base64?.length);
            console.log("   Primer archivo a enviar (base64 start):", fileForDebug.base64?.substring(0, 50) + "...");
            // Asegurarse de que el string no sea más corto que 50 antes de intentar substring(length - 50)
            console.log("   Primer archivo a enviar (base64 end):", fileForDebug.base64?.substring(Math.max(0, fileForDebug.base64.length - 50)));
        } else {
            console.log("   ¡ADVERTENCIA! No hay archivos en el 'body.files' que se va a enviar.");
        }
        // --- FIN LÍNEAS DE DEPURACIÓN ---

        const res = await fetch('/api/ciro', { // <--- RUTA CORRECTA: /api/ciro
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(body), // Enviamos el body con el archivo opcional
        });

        // 6. Modificar handleSubmit:
        // Dentro de handleSubmit, ajusta el bloque if (!res.ok) { ... } y el else que maneja el stream para que detecte y maneje las respuestas JSON de modal_action
        if (!res.ok) {
            let errorData;
            try { errorData = await res.json(); } catch (e) { errorData = await res.text(); }
            throw new Error(`HTTP error! status: ${res.status}. Details: ${JSON.stringify(errorData)}`);
        }

        const contentType = res.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
            const actionResponse: ActionModalState = await res.json();
            console.log('✅ Frontend: Recibida respuesta JSON de acción:', actionResponse);
            setShowActionModal(actionResponse);
            setLoading(false);
        } else {
            // Lógica para procesar ReadableStream (ya la tienes, solo asegúrate de que esté dentro de este else)
            const reader = res.body!.getReader();
            const decoder = new TextDecoder();
            
            const readStream = async () => {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) { break; }
                    const chunk = decoder.decode(value, { stream: true });
                    accumulatedContent += chunk;
                    setStreamingAssistantText(accumulatedContent);
                }
            };
            await readStream(); // Asegúrate de que readStream se llama y se espera
            setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent }]);
            setStreamingAssistantText(null);
            setLoading(false);
            // ... (resto de lógica de summary) ...
            if (trimmedValue && trimmedValue.length > 8) {
                const summary = summarizeMessage(trimmedValue);
                setHistoryItems(prev => [...prev, { summary, index: messages.length }]);
            }
        }

    } catch (error) {
        console.error('Error fetching stream:', error);
        setMessages(prev => {
            const newMessages = [...prev];
            if (!accumulatedContent.trim()) {
                // Aquí el t('ciroPage.contactError') probablemente debería ser 'echoPage.contactError' si estás en EchoPage
                newMessages.push({ role: assistantName.toLowerCase() as Role, content: t('echoPage.contactError') });
            } else {
                // Aquí el t('ciroPage.processErrorPartial') probablemente debería ser 'echoPage.processErrorPartial'
                newMessages.push({ role: assistantName.toLowerCase() as Role, content: accumulatedContent + "\n\n" + t('echoPage.processErrorPartial') });
            }
            return newMessages;
        });
        setStreamingAssistantText(null);
    } finally {
        setLoading(false);
    }
  };

  const handleNewChat = () => {
    setMessages([
      // Aquí el t('ciroPage.initialGreeting') probablemente debería ser 'echoPage.initialGreeting'
      { role: 'echo', content: t('echoPage.initialGreeting', { assistantName: assistantName }) },
    ]);
    setHistoryItems([]);
    setSaveAnimationStatus({});
    setStreamingAssistantText(null);
    setAttachedFiles([]); // CAMBIO: Limpiar array de archivos adjuntos
    setAttachedFilePreviews([]); // CAMBIO: Limpiar array de previsualizaciones
    setSelectedImage(null); // Limpiar imagen en modal
    // 9. Limpiar handleNewChat:
    setShowActionModal(null); // Asegúrate de que setShowActionModal(null); se llama también al iniciar un nuevo chat.
    if (isMobile) {
      setShowMobileSidebar(false);
    }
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

  // NUEVA FUNCIÓN: Manejar el envío con la tecla "Enter"
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) { // Si es Enter y no se presiona Shift
      e.preventDefault(); // Evitar el salto de línea por defecto
      handleSubmit(e as unknown as React.FormEvent); // Llamar a la función de envío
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
        {t('ciroPage.notAuthenticated')}
      </div>
    );
  }

  const allMessagesToRender = [...messages];
  if (streamingAssistantText !== null) {
    allMessagesToRender.push({ role: assistantName.toLowerCase() as Role, content: streamingAssistantText });
  }

  return (
    <div
      style={{
        display: 'flex',
        height: '100vh', // Contenedor principal siempre toma el 100% del viewport
        background: pageBg,
        color: textColor,
        fontFamily: `'Inter', 'Segoe UI', sans-serif`,
        borderRadius: isMobile ? '0' : '1rem',
        overflow: 'hidden', // Evita el scroll del layout completo
        transition: 'background 0.3s ease, color 0.3s ease, border-radius 0.3s ease',
        boxShadow: isMobile ? 'none' : '0 8px 30px rgba(0,0,0,0.2)',
        flexDirection: isMobile ? 'column' : 'row', // Layout responsivo principal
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
            backgroundColor: pageBg, // Usa pageBg para mantener la consistencia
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
          minWidth: isMobile ? '100%' : '280px', // Min-width para desktop
          height: isMobile ? '100vh' : '100%', // 100% de la altura del padre (main div)
          position: isMobile ? 'fixed' : 'relative',
          top: 0,
          left: isMobile ? (showMobileSidebar ? '0' : '-100%') : '0',
          background: sidebarBg,
          color: textColor, // Usa textColor para el texto general
          padding: '2rem 1.5rem',
          display: 'flex',
          flexDirection: 'column',
          borderRight: isMobile ? 'none' : `1px solid ${borderColor}`, // Border Right
          transition: 'left 0.3s ease, background 0.3s ease, color 0.3s ease, border-color 0.3s ease',
          zIndex: 100,
          boxShadow: isMobile ? '0 0 20px rgba(0,0,0,0.3)' : 'none', // Sombra para sidebar móvil
          flexShrink: 0, // Evita que se encoja
          overflowY: isMobile ? 'auto' : 'hidden', // Sidebar puede scrollear en móvil si su contenido es largo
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
              <span style={{ fontSize: '1.2rem', fontWeight: 600 }}>{t('ciroPage.historyTitle')}</span>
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
              borderRadius: '1.25rem', // Ajustado a 1.25rem para consistencia con Sofia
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
            [ Ciro Image Placeholder ]
          </div>

          <h2 style={{ fontSize: '1.75rem', fontWeight: 700, marginBottom: '0.5rem', color: textColor }}>{assistantName}</h2>
          <p style={{ fontSize: '0.95rem', opacity: 0.9, lineHeight: 1.5, color: textColor }}>
            {t('ciroPage.assistantRole')}
          </p>

          <button
            onClick={handleNewChat}
            style={{
              marginTop: '2rem',
              marginBottom: '1rem',
              padding: '0.8rem 1.25rem',
              background: darkMode ? 'rgba(255,255,255,0.1)' : '#fff', // Fondo adaptado al modo oscuro/claro
              color: darkMode ? '#fff' : primaryColor, // Color de texto principal
              borderRadius: '0.75rem',
              border: `1px solid ${darkMode ? '#4a5568' : accentColor}`, // Borde con accentColor para consistencia
              fontWeight: 600,
              cursor: 'pointer',
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              transition: 'all 0.2s ease',
              boxShadow: '0 2px 8px rgba(0,0,0,0.05)', // Sombra consistente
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
            <Sparkles size={18} /> {t('ciroPage.newChatButton')}
          </button>
        </div>

        {/* History Section within Sidebar */}
        <div
          style={{
            flex: 1, // Permite que la sección de historial se desplace si el contenido es largo
            marginTop: '2rem',
            overflowY: 'auto',
            paddingRight: '0.5rem',
            scrollbarWidth: 'thin',
            scrollbarColor: `${darkMode ? '#4A4A4A' : '#C4C4C4'} transparent`,
          }}
        >
          <h4 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '1rem', color: textColor }}>{t('ciroPage.historyTitle')}</h4>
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
                {t('ciroPage.noHistory')}
              </p>
            )}
          </ul>
        </div>
      </aside>

      {/* Main Chat Section (Flexible and Content Scrollable) */}
      <section
        style={{
          flex: 1, // Ocupa el espacio restante horizontalmente en desktop
          display: isMobile && showMobileSidebar ? 'none' : 'flex',
          flexDirection: 'column', // Los hijos se apilan verticalmente
          padding: isMobile ? '1rem' : '2.5rem 3rem',
          paddingTop: isMobile ? '1rem' : '2.5rem',
          background: pageBg,
          transition: 'background 0.3s ease',
          width: isMobile ? '100%' : 'auto', // Ancho auto para desktop flex row
          minWidth: 0, // Permite que se encoja
          overflow: 'hidden', // La sección en sí no scrollea, delega el scroll a un hijo
          position: 'relative', // Para el posicionamiento del modal de adjuntos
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
                color: textColor, // Usa textColor para el color del título
                letterSpacing: '-0.03em',
              }}
            >
              {t('ciroPage.initialGreeting', { assistantName: assistantName })}
            </h1>
          </div>
        )}

        {/* Chat Messages Container (THE ONLY SCROLLABLE PART) */}
        <div
          ref={scrollRef}
          style={{
            flex: 1, // Toma todo el espacio vertical disponible por encima del formulario
            overflowY: 'auto', // Habilita el scroll vertical aquí
            paddingRight: isMobile ? '0' : '1rem',
            paddingBottom: '1rem', // Pequeño padding para evitar que el último mensaje toque el borde del form
            display: 'flex',
            flexDirection: 'column',
            gap: '1rem',
            scrollbarWidth: 'thin',
            scrollbarColor: `${darkMode ? '#4A4A4A' : '#C4C4C4'} transparent`,
            WebkitOverflowScrolling: 'touch', // Scroll suave en iOS
          }}
        >
          {allMessagesToRender.map((msg, i) => (
            // Contenedor de cada mensaje (burbuja + adjunto si existe)
            <div
              key={`message-block-${i}`}
              ref={messageRefs[i]} // Ref para el scroll a mensajes específicos
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem', // Espacio entre adjunto y texto dentro de la misma "burbuja" de mensaje
                alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start', // Alineación derecha/izquierda
                maxWidth: isMobile ? '90%' : '75%', // Ancho máximo de la burbuja
                width: 'fit-content', // El ancho se ajusta al contenido hasta el maxWidth
              }}
            >
              {/* CAMBIO: Bloque para MÚLTIPLES adjuntos enviados */}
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
                          alt={`Archivo adjunto: ${attachment.name}`}
                          style={{
                            maxWidth: '100%',
                            maxHeight: '180px', // Altura máxima para imágenes grandes en el chat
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
                          {/* Icono genérico para documentos si no es imagen, usando Paperclip para consistencia */}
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

              {/* Bloque para el texto del mensaje (BURBUJA NORMAL) */}
              {((typeof msg.content === 'string' ? msg.content : msg.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join('')).trim().length > 0 || !(msg.fileAttachments && msg.fileAttachments.length > 0)) && ( // CAMBIO: Muestra el texto si hay texto O no hay adjuntos
                <div
                  style={{
                    alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                    background: msg.role === 'user' ? userBubbleBg : assistantBubbleBg, // APLICADO: Fondo sutil
                    color: msg.role === 'user' ? userBubbleText : assistantBubbleText,
                    padding: '0.75rem 1rem',
                    borderRadius: '1.25rem',
                    borderTopLeftRadius: msg.role === 'user' ? '1.25rem' : '0.5rem',
                    borderTopRightRadius: msg.role === 'user' ? '0.5rem' : '1.25rem',
                    maxWidth: '100%',
                    boxShadow: msg.role === 'user' ? '0 3px 8px rgba(0,0,0,0.1)' : assistantBubbleShadow, // APLICADO: Sombra sutil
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
                  {msg.role !== 'user' && ( // Botón de guardar en Brain (solo para mensajes del asistente)
                    <button
                      onClick={() => saveToBrain(
                        typeof msg.content === 'string'
                          ? msg.content
                          : msg.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(''),
                        i
                      )}
                      title="Guardar en Brain"
                      style={{
                        position: 'absolute',
                        bottom: '-8px',
                        right: '-8px',
                        backgroundColor: saveAnimationStatus[i] ? '#4CAF50' : (darkMode ? '#3a475a' : '#e0e5ea'), // Color de guardado
                        color: saveAnimationStatus[i] ? '#fff' : (darkMode ? '#a0aec0' : '#718096'),
                        borderRadius: '50%',
                        padding: '6px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        border: 'none',
                        cursor: 'pointer',
                        boxShadow: '0 2px 5px rgba(0,0,0,0.1)',
                        transition: 'transform 0.2s ease, background-color 0.2s ease, color 0.2s ease',
                        transform: saveAnimationStatus[i] ? 'scale(1.2)' : 'scale(1)',
                        userSelect: 'none',
                      }}
                      onMouseDown={e => (e.currentTarget.style.transform = saveAnimationStatus[i] ? 'scale(1.2)' : 'scale(0.9)')}
                      onMouseUp={e => (e.currentTarget.style.transform = saveAnimationStatus[i] ? 'scale(1.2)' : 'scale(1)')}
                      onMouseLeave={e => (e.currentTarget.style.transform = saveAnimationStatus[i] ? 'scale(1.2)' : 'scale(1)')}
                    >
                      {saveAnimationStatus[i] ? <Check size={16} /> : <Plus size={16} />}
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}

          {/* 8. También es probable que necesites ajustar el indicador de Typing para que no se muestre cuando el modal está activo */}
          {loading && streamingAssistantText === null && !showActionModal && (
            <div
              style={{
                alignSelf: 'flex-start',
                background: assistantBubbleBg, // APLICADO: Fondo sutil
                color: assistantBubbleText,
                padding: '0.75rem 1.25rem',
                borderRadius: '1.25rem',
                borderTopLeftRadius: '0.5rem',
                maxWidth: isMobile ? '85%' : '50%',
                boxShadow: assistantBubbleShadow, // APLICADO: Sombra sutil
                display: 'flex',
                gap: '0.5rem',
                alignItems: 'center',
                justifyContent: 'center',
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
            flexShrink: 0, // Crucial: la barra de entrada no se encoge
            padding: '1rem 0',
            display: 'flex',
            flexDirection: 'column', // Permite apilar la previsualización del archivo y el input
            gap: '0.5rem', // Espacio entre previsualización y input
            alignItems: 'flex-start', // Alinea el contenido a la izquierda
            backgroundColor: pageBg,
            borderTop: `1px solid ${borderColor}`,
            transition: 'background-color 0.3s ease, border-color 0.3s ease',
            width: '100%',
            position: 'relative', // Para el posicionamiento absoluto del modal de adjuntos
            marginTop: 'auto', // Empuja el formulario hacia el fondo en un contenedor flex column
          }}
        >
          {/* Input de archivo oculto */}
          <input
            type="file"
            ref={fileInputRef}
            onChange={onFileChange}
            style={{ display: 'none' }}
            multiple // CAMBIO: Permite la selección de múltiples archivos
          />

          {/* CAMBIO: Previsualización de archivos adjuntos (si hay alguno) */}
          {attachedFiles.length > 0 && (
            <div style={{
              display: 'flex',
              flexWrap: 'wrap', // Permite que las previsualizaciones salten de línea
              gap: '0.5rem', // Espacio entre las miniaturas
              marginBottom: '0.5rem', // Espacio por debajo de las previsualizaciones
            }}>
              {attachedFiles.map((file, index) => (
                <div key={`preview-${index}`} style={{
                  display: 'flex',
                  alignItems: 'center',
                  padding: '0.4rem 0.6rem', // Padding reducido para hacerlo más compacto
                  gap: '0.5rem', // Espacio reducido
                  backgroundColor: darkMode ? '#2d3748' : '#fff', // Fondo adaptado
                  border: `1px solid ${modalBorder}`,
                  borderRadius: '0.5rem', // Bordes redondeados más pequeños
                  maxWidth: isMobile ? '80%' : '350px', // Ancho máximo responsivo
                  boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
                  transition: 'all 0.2s ease',
                }}>
                  {file.type.startsWith('image/') && attachedFilePreviews[index] ? (
                    <img src={attachedFilePreviews[index]} alt="Preview" style={{
                      width: '24px', // Tamaño de miniatura
                      height: '24px', // Tamaño de miniatura
                      objectFit: 'cover',
                      borderRadius: '0.25rem', // Bordes de imagen más pequeños
                      flexShrink: 0
                    }} />
                  ) : (
                    <Paperclip size={18} style={{ flexShrink: 0, color: primaryColor }} /> // Icono más pequeño para documento
                  )}
                  <span style={{
                    flexGrow: 1,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    fontSize: '0.8rem', // Tamaño de fuente más pequeño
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
                      padding: '0.1rem', // Padding del botón X
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: '50%',
                      flexShrink: 0,
                      userSelect: 'none',
                    }}
                    title="Eliminar adjunto"
                  >
                    <XCircle size={14} /> {/* Tamaño del icono X */}
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Contenedor del input de texto y botones de acción */}
          <div style={{ display: 'flex', width: '100%', gap: '0.75rem', alignItems: 'flex-end' }}>
            {/* Botón de adjuntar */}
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
              title="Adjuntar archivo"
            >
              <Paperclip size={24} />
            </button>

            {/* Textarea de entrada de mensaje */}
            <textarea
              ref={inputRef}
              name="msg"
              placeholder={t('ciroPage.typeQuestionPlaceholder')}
              disabled={loading}
              rows={1}
              style={{
                flex: 1,
                padding: '1rem 1.25rem', // Padding interior consistente
                borderRadius: '1.5rem', // Bordes redondeados
                border: `1px solid ${borderColor}`,
                fontSize: '1rem',
                backgroundColor: darkMode ? '#2d3748' : '#fff', // Fondo adaptado
                color: textColor,
                boxShadow: 'inset 0 1px 3px rgba(0,0,0,0.05)',
                transition: 'all 0.2s ease',
                outline: 'none',
                resize: 'none',
                minHeight: '2.8rem', // Altura mínima para una línea
                maxHeight: '150px', // Altura máxima antes de que aparezca el scroll interno
                overflowY: 'auto', // Scroll interno del textarea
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
              onInput={(e) => { // Auto-resize del textarea
                const target = e.target as HTMLTextAreaElement;
                target.style.height = 'auto';
                target.style.height = `${target.scrollHeight}px`;
              }}
              onKeyDown={handleKeyDown} // APLICADO: Envío al presionar Enter
            />
            {/* Botón de enviar */}
            <button
              type="submit"
              disabled={loading}
              style={{
                background: primaryColor, // Usa primaryColor para el botón de enviar de Ciro
                color: '#fff',
                border: 'none',
                padding: '0.8rem',
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: loading ? 'not-allowed' : 'pointer',
                boxShadow: '0 4px 10px rgba(0,0,0,0.2)',
                transition: 'all 0.2s ease',
                flexShrink: 0,
                userSelect: 'none',
              }}
              onMouseEnter={e => { if (!loading) e.currentTarget.style.transform = 'scale(1.05)'; }}
              onMouseLeave={e => { if (!loading) e.currentTarget.style.transform = 'scale(1)'; }}
              onMouseDown={e => { if (!loading) e.currentTarget.style.transform = 'scale(0.95)'; }}
              onMouseUp={e => { if (!loading) e.currentTarget.style.transform = 'scale(1.05)'; }}
            >
              <Send size={20} />
            </button>
          </div> {/* Fin del contenedor del input y botones */}

          {/* Modal de adjuntar (posicionamiento absoluto relativo al form) */}
          {showAttachModal && (
            <div
              style={{
                position: 'absolute',
                bottom: 'calc(100% + 10px)', // Posicionado encima del formulario
                left: '0', // Alineado a la izquierda del formulario
                backgroundColor: modalBg,
                border: `1px solid ${modalBorder}`,
                borderRadius: '0.75rem',
                boxShadow: '0 4px 15px rgba(0,0,0,0.2)',
                padding: '0.75rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem', // Espacio reducido en el modal
                zIndex: 101,
                minWidth: '160px', // Ancho mínimo reducido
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
                  padding: '0.6rem 0.8rem', // Padding reducido
                  borderRadius: '0.5rem',
                  border: 'none',
                  background: 'none',
                  color: textColor,
                  fontSize: '0.95rem', // Fuente ligeramente más pequeña
                  cursor: 'pointer',
                  transition: 'background-color 0.2s ease',
                  userSelect: 'none',
                }}
                onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}
                onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
              >
                <Image size={20} /> Imágenes
              </button>
              {/* Botón de Documentos eliminado según la última instrucción */}
            </div>
          )}
        </form>
      </section>

      {/* 8. Renderizar ActionModalManager: */}
      {/* ⭐ RENDERIZADO CENTRALIZADO DE MODALES DE ACCIÓN ⭐ */}
      <ActionModalManager 
        modalState={showActionModal} 
        onClose={handleModalCloseAndAssistantResponse} 
      />

      {/* CAMBIO: Modal para ver imagen en grande */}
      {selectedImage && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: '100%',
            height: '100%',
            backgroundColor: 'rgba(0, 0, 0, 0.85)', // Fondo oscuro y semi-transparente
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 200, // Por encima de todo
            backdropFilter: 'blur(5px)', // Efecto de desenfoque
            animation: 'fadeIn 0.3s forwards',
          }}
          onClick={() => setSelectedImage(null)} // Cerrar al hacer clic fuera de la imagen
        >
          <style>{`
            @keyframes fadeIn {
              from { opacity: 0; }
              to { opacity: 1; }
            }
          `}</style>
          <img
            src={selectedImage}
            alt="Vista previa de la imagen"
            style={{
              maxWidth: '90%',
              maxHeight: '90%',
              objectFit: 'contain',
              borderRadius: '0.75rem',
              boxShadow: '0 8px 30px rgba(0,0,0,0.5)',
              userSelect: 'none',
              animation: 'zoomIn 0.3s forwards',
            }}
            onClick={(e) => e.stopPropagation()} // Evitar que el clic en la imagen cierre el modal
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