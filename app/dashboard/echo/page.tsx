'use client';

import { useState, useRef, useEffect } from 'react';
// Eliminar FileSpreadsheet y FileText si no se usan más allá de las burbujas de mensaje (que ya usan Paperclip)
import { Send, Plus, Check, Sparkles, Menu, ArrowLeft, Paperclip, Image, XCircle } from 'lucide-react';
import { summarizeMessage } from '@/lib/ai/utils/summarize';
import { useMessageRefs } from '@/hooks/useMessageRefs';
import { useDarkMode } from '@/context/DarkModeContext';
import MarkdownMessage from '@/components/dashboard/MarkdownMessage';
import { useUser } from '@clerk/nextjs';
import { useLanguage } from '@/context/LanguageContext';
import { ChatMessage, Role, ContentPart } from '@/lib/ai/types';

// Interfaz que extiende ChatMessage para incluir el adjunto de archivo para el UI
interface ChatMessageWithFile extends ChatMessage {
  fileAttachment?: { // Información del archivo adjunto para mostrar en el UI
    name: string;
    type: string;
    previewUrl?: string; // URL Base64 para imágenes o icono para documentos
  };
}

export default function EchoPage() { // <-- Nombre del componente: EchoPage
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const { t } = useLanguage();

  const assistantName = "Echo"; // <--- Nombre del asistente: Echo
  const storeKey = 'blue';

  const [messages, setMessages] = useState<ChatMessageWithFile[]>([
    {
      role: 'echo', // <--- Rol del asistente
      content: t('echoPage.initialGreeting', { assistantName: assistantName }), // <--- Texto inicial para Echo
    },
  ]);
  const [historyItems, setHistoryItems] = useState<{ summary: string; index: number }[]>([]);
  const [loading, setLoading] = useState(false);
  const [streamingAssistantText, setStreamingAssistantText] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null); // Tipo correcto para textarea
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // messageRefs ajustado para incluir la posible previsualización de archivos del usuario si se cuenta como un "mensaje" completo en el índice
  const messageRefs = useMessageRefs(messages.length + (streamingAssistantText ? 1 : 0) + (messages.filter(m => m.role === 'user' && m.fileAttachment).length));


  const [saveAnimationStatus, setSaveAnimationStatus] = useState<{ [key: number]: boolean }>({});
  const [isMobile, setIsMobile] = useState(false);
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);
  const [showAttachModal, setShowAttachModal] = useState(false);
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [attachedFilePreview, setAttachedFilePreview] = useState<string | null>(null);

  // Colores y gradientes para Echo (Verde Sereno y Profesional)
  const primaryColor = '#10B981'; // Verde principal
  const accentColor = darkMode ? '#059669' : '#047857'; // Verde más oscuro para acentos o bordes
  const userBubbleBg = primaryColor; // Burbuja de usuario en verde sólido
  const userBubbleText = '#fff';

  const assistantBubbleBg = darkMode ? '#262626' : '#E5E7EB'; // Burbuja asistente: gris oscuro/claro
  const assistantBubbleText = darkMode ? '#E0E0E0' : '#374151'; // Texto: gris claro/oscuro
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

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }
  }, [messages, loading, streamingAssistantText]);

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

  // Manejador para el cambio de archivo
  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setAttachedFile(file);
      // Generar una previsualización si es una imagen
      if (file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onloadend = () => {
          setAttachedFilePreview(reader.result as string);
        };
        reader.readAsDataURL(file);
      } else {
        setAttachedFilePreview(null); // No hay preview para otros tipos (PDF, DOCX)
      }
      console.log('Archivo adjunto:', file.name, file.type);
    } else {
      setAttachedFile(null);
      setAttachedFilePreview(null);
    }
  };

  // Manejador para el modal de adjuntar archivo
  const handleAttachFile = (fileType: 'image' | 'document') => {
    setShowAttachModal(false); // Cierra el modal una vez seleccionado el tipo

    if (fileInputRef.current) {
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = inputRef.current?.value.trim();
    const trimmedValue = value || ''; // Aseguramos que value siempre sea un string

    // Si no hay texto ni archivo, no hacer nada
    if (!trimmedValue && !attachedFile) return;

    if (!isLoaded || !user || !user.id) {
      setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('echoPage.authError') }]); // <--- Texto de error
      console.error(`Error: Usuario no autenticado o ID no disponible para ${assistantName}.`);
      return;
    }
    const currentUserId = user.id;

    // CREAR EL OBJETO DE MENSAJE DEL USUARIO CON LA INFORMACIÓN DEL ARCHIVO
    let userMessage: ChatMessageWithFile;
    const contentParts: ContentPart[] = []; // Para construir el contenido multimodal

    if (trimmedValue) {
      contentParts.push({ type: 'text', text: trimmedValue });
    }

    if (attachedFile) {
      if (attachedFile.type.startsWith('image/')) {
        contentParts.push({
          type: 'image_url',
          image_url: { url: attachedFilePreview || '' } // Usamos la URL base64 de la preview
        });
      } else {
        // Para archivos no-imagen, puedes añadir un placeholder de texto
        contentParts.push({
          type: 'text',
          text: `[Archivo adjunto: ${attachedFile.name}, tipo: ${attachedFile.type}]`
        });
      }
      userMessage = {
        role: 'user',
        content: contentParts, // El contenido es un array de ContentPart
        fileAttachment: { // Información para el UI
          name: attachedFile.name,
          type: attachedFile.type,
          previewUrl: attachedFilePreview || undefined,
        }
      };
    } else {
      // Mensaje solo de texto
      userMessage = {
        role: 'user',
        content: trimmedValue, // El contenido es solo un string
      };
    }

    setMessages(prev => [...prev, userMessage]); // Añadir el mensaje al chat
    if (inputRef.current) inputRef.current.value = '';
    setAttachedFile(null); // Limpiar el archivo adjunto
    setAttachedFilePreview(null); // Limpiar la previsualización

    setLoading(true);
    setStreamingAssistantText(null);

    let accumulatedContent = '';

    try {
      // Procesar historial para el backend: Convertir ContentPart[] a string para summarizeChatHistory
      const prevHistory = messages.slice(-10).filter(m => m.role === 'user' || m.role === assistantName.toLowerCase())
        .map(m => ({
          role: m.role,
          content: typeof m.content === 'string'
            ? m.content
            : m.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join(' ')
        }));

      // Preparar el cuerpo de la solicitud para el backend
      const body: { prompt: string; userId: string; history: any[]; file?: { base64: string; name: string; type: string; }; } = {
        prompt: trimmedValue, // El texto del prompt principal
        userId: currentUserId,
        history: prevHistory,
      };

      // Si hay archivo adjunto, convertirlo a Base64 y añadirlo al body
      if (attachedFile) {
        const reader = new FileReader();
        const base64Promise = new Promise<string>((resolve, reject) => {
          reader.onloadend = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(attachedFile);
        });
        const base64File = await base64Promise;

        body.file = {
          base64: base64File,
          name: attachedFile.name,
          type: attachedFile.type,
        };
      }


      const res = await fetch('/api/echo', { // <--- RUTA CORRECTA: /api/echo
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body), // Enviamos el body con el archivo opcional
      });

      if (!res.ok || !res.body) {
        throw new Error(`HTTP error! status: ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      const readStream = async () => {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          const chunk = decoder.decode(value, { stream: true });
          accumulatedContent += chunk;
          setStreamingAssistantText(accumulatedContent);
        }
      };

      await readStream();

      setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent }]);
      setStreamingAssistantText(null);

      if (trimmedValue && trimmedValue.length > 8) {
        const summary = summarizeMessage(trimmedValue);
        setHistoryItems(prev => [...prev, { summary, index: messages.length }]);
      }

    } catch (error) {
      console.error('Error fetching stream:', error);
      setMessages(prev => {
        const newMessages = [...prev];
        if (!accumulatedContent.trim()) {
          newMessages.push({ role: assistantName.toLowerCase() as Role, content: t('echoPage.contactError') }); // <--- Texto de error
        } else {
          newMessages.push({ role: assistantName.toLowerCase() as Role, content: accumulatedContent + "\n\n" + t('echoPage.processErrorPartial') }); // <--- Texto de error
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
      { role: 'echo', content: t('echoPage.initialGreeting', { assistantName: assistantName }) }, // <--- Texto inicial para Echo
    ]);
    setHistoryItems([]);
    setSaveAnimationStatus({});
    setStreamingAssistantText(null);
    setAttachedFile(null); // Limpiar archivo adjunto al nuevo chat
    setAttachedFilePreview(null); // Limpiar previsualización al nuevo chat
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
        {t('echoPage.notAuthenticated')} {/* <--- Texto de no autenticado */}
      </div>
    );
  }

  const allMessagesToRender = [...messages];
  if (streamingAssistantText !== null) {
    allMessagesToRender.push({ role: assistantName.toLowerCase() as Role, content: streamingAssistantText });
  }

  return ( // <--- Asegurando que el return esté correctamente envuelto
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
              <span style={{ fontSize: '1.2rem', fontWeight: 600 }}>{t('echoPage.historyTitle')}</span> {/* <--- Título del historial */}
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
            [ Echo Image Placeholder ]
          </div>

          <h2 style={{ fontSize: '1.75rem', fontWeight: 700, marginBottom: '0.5rem', color: textColor }}>{assistantName}</h2>
          <p style={{ fontSize: '0.95rem', opacity: 0.9, lineHeight: 1.5, color: textColor }}>
            {t('echoPage.assistantRole')} {/* <--- Rol del asistente */}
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
            <Sparkles size={18} /> {t('echoPage.newChatButton')} {/* <--- Texto del botón */}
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
          <h4 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '1rem', color: textColor }}>{t('echoPage.historyTitle')}</h4>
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
                {t('echoPage.noHistory')} {/* <--- Mensaje de no historial */}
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
              {t('echoPage.initialGreeting', { assistantName: assistantName })} {/* <--- Título inicial */}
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
              {/* Bloque para el adjunto (IMAGEN o DOCUMENTO) */}
              {msg.role === 'user' && msg.fileAttachment && (
                <div
                  style={{
                    alignSelf: 'flex-end', // Siempre a la derecha para mensajes de usuario
                    maxWidth: isMobile ? '85%' : '300px', // Ancho máximo para la tarjeta de adjunto
                    width: 'fit-content', // Ajustar al contenido
                    display: 'flex',
                    flexDirection: 'column', // Contenido en columna para imagen y texto/icono
                    borderRadius: '0.75rem',
                    overflow: 'hidden',
                    backgroundColor: msg.fileAttachment.type.startsWith('image/') ? 'transparent' : (darkMode ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.03)'),
                    padding: msg.fileAttachment.type.startsWith('image/') ? '0' : '0.6rem 0.8rem',
                    boxShadow: msg.fileAttachment.type.startsWith('image/') ? 'none' : '0 1px 4px rgba(0,0,0,0.1)',
                    border: msg.fileAttachment.type.startsWith('image/') ? 'none' : (darkMode ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(0,0,0,0.08)'),
                  }}
                >
                  {msg.fileAttachment.previewUrl && msg.fileAttachment.type.startsWith('image/') ? (
                    <img
                      src={msg.fileAttachment.previewUrl}
                      alt={`Archivo adjunto: ${msg.fileAttachment.name}`}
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
                        {msg.fileAttachment.name}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Bloque para el texto del mensaje (BURBUJA NORMAL) */}
              {((typeof msg.content === 'string' ? msg.content : msg.content.filter(part => part.type === 'text').map(part => (part as { text: string }).text).join('')).trim().length > 0 || !msg.fileAttachment) && ( // Muestra si hay texto O si no hay adjunto
                <div
                  ref={messageRefs[i]} // Ahora la ref va en el div que contiene el texto del mensaje
                  style={{
                    alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                    background: msg.role === 'user' ? userBubbleBg : assistantBubbleBg,
                    color: msg.role === 'user' ? userBubbleText : assistantBubbleText,
                    padding: '0.75rem 1rem', // Padding para la burbuja
                    borderRadius: '1.25rem', // Bordes redondeados
                    borderTopLeftRadius: msg.role === 'user' ? '1.25rem' : '0.5rem', // Esquina específica para estilo chat
                    borderTopRightRadius: msg.role === 'user' ? '0.5rem' : '1.25rem', // Esquina específica para estilo chat
                    maxWidth: isMobile ? '85%' : '75%', // Ancho máximo de la burbuja
                    boxShadow: '0 3px 8px rgba(0,0,0,0.1)',
                    position: 'relative',
                    transition: 'all 0.2s ease',
                    fontSize: isMobile ? '0.95rem' : 'inherit',
                    wordBreak: 'break-word', // Asegura que palabras largas se rompan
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

          {/* Typing Indicator */}
          {loading && streamingAssistantText === null && (
            <div
              style={{
                alignSelf: 'flex-start',
                background: assistantBubbleBg,
                color: assistantBubbleText,
                padding: '0.75rem 1.25rem',
                borderRadius: '1.25rem',
                borderTopLeftRadius: '0.5rem',
                maxWidth: isMobile ? '85%' : '50%',
                boxShadow: '0 2px 6px rgba(0,0,0,0.05)',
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
          />

          {/* Previsualización del archivo adjunto (si hay) */}
          {attachedFile && (
            <div style={{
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
              {attachedFilePreview && attachedFile.type.startsWith('image/') ? (
                <img src={attachedFilePreview} alt="Preview" style={{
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
                {attachedFile.name}
              </span>
              <button
                type="button"
                onClick={() => { setAttachedFile(null); setAttachedFilePreview(null); }}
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
              placeholder={t('echoPage.typeQuestionPlaceholder')} {/* <--- Placeholder */}
              disabled={loading}
              rows={1}
              style={{
                flex: 1,
                padding: '1rem 1.25rem', // Padding interior consistente
                borderRadius: '1.5rem', // Bordes redondeados
                border: `1px solid ${borderColor}`,
                fontSize: '1rem',
                backgroundColor: darkMode ? '#2d3748' : '#fff', // Fondo adaptado (ajustado de Ciro para Echo)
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
            />
            {/* Botón de enviar */}
            <button
              type="submit"
              disabled={loading}
              style={{
                background: primaryColor, // Usa primaryColor para el botón de enviar de Echo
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
    </div>
  );
}