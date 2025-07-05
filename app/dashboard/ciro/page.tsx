'use client';

import { useState, useRef, useEffect } from 'react';
import { Send, Plus, Check, Sparkles, Menu, ArrowLeft, Paperclip, FileText, Image, FileSpreadsheet } from 'lucide-react';
import { summarizeMessage } from '@/lib/ai/utils/summarize';
import { useMessageRefs } from '@/hooks/useMessageRefs';
import { useDarkMode } from '@/context/DarkModeContext';
import MarkdownMessage from '@/components/dashboard/MarkdownMessage';
import { useUser } from '@clerk/nextjs';
import { useLanguage } from '@/context/LanguageContext';
import { ChatMessage, Role, ContentPart } from '@/lib/ai/types'; // Asegúrate de importar ChatMessage, Role, ContentPart

// Interfaz que extiende ChatMessage para incluir el adjunto de archivo para el UI
interface ChatMessageWithFile extends ChatMessage {
  fileAttachment?: { // Información del archivo adjunto para mostrar en el UI
    name: string;
    type: string;
    previewUrl?: string; // URL Base64 para imágenes o icono para documentos
  };
}

export default function CiroPage() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const { t } = useLanguage();

  const assistantName = "Ciro";
  const storeKey = 'blue';

  const [messages, setMessages] = useState<ChatMessageWithFile[]>([ // Usamos ChatMessageWithFile
    {
      role: 'ciro', // Cambiado de 'from' a 'role'
      content: t('ciroPage.initialGreeting', { assistantName: assistantName }), // Cambiado de 'text' a 'content'
    },
  ]);
  const [historyItems, setHistoryItems] = useState<{ summary: string; index: number }[]>([]);
  const [loading, setLoading] = useState(false);
  const [streamingAssistantText, setStreamingAssistantText] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null); // Ref para el input de archivo
  const scrollRef = useRef<HTMLDivElement>(null);
  // Ajustado messageRefs para el nuevo esquema de claves y posibles bloques de archivo
  const messageRefs = useMessageRefs(messages.length + (streamingAssistantText ? 1 : 0)); // Ahora sigue el índice general

  const [saveAnimationStatus, setSaveAnimationStatus] = useState<{ [key: number]: boolean }>({});
  const [isMobile, setIsMobile] = useState(false);
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);
  const [showAttachModal, setShowAttachModal] = useState(false); // Estado para el modal de adjuntos
  const [attachedFile, setAttachedFile] = useState<File | null>(null); // Estado para el archivo adjunto
  const [attachedFilePreview, setAttachedFilePreview] = useState<string | null>(null); // Estado para la previsualización

  // Colores y gradientes para una UI limpia, serena y profesional (Azul)
  const primaryColor = '#3B82F6';
  const accentColor = darkMode ? '#2563EB' : '#1D4ED8';
  const userBubbleBg = primaryColor;
  const userBubbleText = '#fff';

  // Ajustes de colores para un look más sereno y profesional
  const assistantBubbleBg = darkMode ? '#262626' : '#E5E7EB';
  const assistantBubbleText = darkMode ? '#E0E0E0' : '#374151';
  const pageBg = darkMode ? '#171717' : '#F9FAFB';
  const sidebarBg = darkMode ? '#1F1F1F' : '#F3F4F6';
  const textColor = darkMode ? '#E0E0E0' : '#374151';
  const borderColor = darkMode ? '#333333' : '#D1D5DB';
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
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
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
      source: `chat-${assistantName.toLowerCase()}`, // ✅ Fuente dinámica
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
      setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('ciroPage.authError') }]);
      console.error(`Error: Usuario no autenticado o ID no disponible para ${assistantName}.`);
      return;
    }
    const currentUserId = user.id;

    // ⭐ CREAR EL OBJETO DE MENSAJE DEL USUARIO CON LA INFORMACIÓN DEL ARCHIVO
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


      const res = await fetch('/api/ciro', { // ✅ RUTA CORRECTA: /api/ciro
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
          newMessages.push({ role: assistantName.toLowerCase() as Role, content: t('ciroPage.contactError') });
        } else {
          newMessages.push({ role: assistantName.toLowerCase() as Role, content: accumulatedContent + "\n\n" + t('ciroPage.processErrorPartial') });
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
      { role: 'ciro', content: t('ciroPage.initialGreeting', { assistantName: assistantName }) },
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

        <div>
          <div
            style={{
              width: '100%',
              height: '160px',
              backgroundColor: darkMode ? '#262626' : '#FFFFFF',
              borderRadius: '0.75rem',
              marginBottom: '1.5rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 600,
              fontSize: '1.1rem',
              color: darkMode ? '#A0A0A0' : '#6B7280',
              boxShadow: '0 2px 8px rgba(0,0,0,0.05)',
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
              background: 'none',
              color: primaryColor,
              borderRadius: '0.75rem',
              border: `1px solid ${borderColor}`,
              fontWeight: 600,
              cursor: 'pointer',
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              transition: 'all 0.2s ease',
              boxShadow: '0 2px 5px rgba(0,0,0,0.05)',
              backgroundColor: darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.02)',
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

        <div
          style={{
            flex: 1,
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

      {/* Main chat */}
      <section
        style={{
          flex: 1,
          display: isMobile && showMobileSidebar ? 'none' : 'flex',
          flexDirection: 'column',
          padding: isMobile ? '1rem' : '2.5rem 3rem',
          paddingTop: isMobile ? '1rem' : '2.5rem',
          background: pageBg,
          transition: 'background 0.3s ease',
          width: '100%',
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
              {t('ciroPage.initialGreeting', { assistantName: assistantName })}
            </h1>
          </div>
        )}

        {/* Chat Messages Container */}
        <div
          ref={scrollRef}
          style={{
            flex: 1,
            overflowY: 'auto',
            paddingRight: isMobile ? '0' : '1rem',
            paddingBottom: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '1rem', // Usamos 1rem para la separación entre mensajes completos
            scrollbarWidth: 'thin',
            scrollbarColor: `${darkMode ? '#4A4A4A' : '#C4C4C4'} transparent`,
          }}
        >
          {/* 💡 RENDERIZAR: Usa allMessagesToRender */}
          {allMessagesToRender.map((msg, i) => (
            // ⭐ EL KEY VA EN EL DIV ENVOLTORIO
            <div key={`message-block-${i}`} style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}> {/* Gap entre adjunto y texto si ambos existen */}
              {/* ⭐ Bloque para el adjunto (IMAGEN o DOCUMENTO) */}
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
                      {msg.fileAttachment.type.includes('pdf') ? (
                        <FileText size={24} color={primaryColor} />
                      ) : msg.fileAttachment.type.includes('spreadsheet') || msg.fileAttachment.type.includes('excel') ? (
                        <FileSpreadsheet size={24} color="#27AE60" />
                      ) : msg.fileAttachment.type.includes('word') || msg.fileAttachment.type.includes('document') ? (
                        <FileText size={24} color="#2196F3" />
                      ) : (
                        <Paperclip size={24} color={primaryColor} />
                      )}
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {msg.fileAttachment.name}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* ⭐ Bloque para el texto del mensaje (BURBUJA NORMAL) */}
              {(typeof msg.content === 'string' ? msg.content : msg.content.filter(part => part.type === 'text').map(part => (part as {text:string}).text).join('')).trim().length > 0 && (
                <div
                  ref={messageRefs[i]} // Ahora la ref va en el div que contiene el texto del mensaje
                  style={{
                    alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                    background: msg.role === 'user' ? userBubbleBg : assistantBubbleBg,
                    color: msg.role === 'user' ? userBubbleText : assistantBubbleText,
                    padding: '0.8rem 1.2rem',
                    borderRadius: '1.2rem',
                    borderTopLeftRadius: msg.role === 'user' ? '1.2rem' : '0.6rem',
                    borderTopRightRadius: msg.role === 'user' ? '0.6rem' : '1.2rem',
                    maxWidth: isMobile ? '88%' : '70%',
                    boxShadow: '0 2px 6px rgba(0,0,0,0.08)',
                    position: 'relative',
                    transition: 'all 0.2s ease',
                    fontSize: isMobile ? '0.9rem' : '0.95rem',
                  }}
                >
                  <MarkdownMessage
                    text={
                      typeof msg.content === 'string'
                        ? msg.content
                        : msg.content.filter(part => part.type === 'text').map(part => (part as {text: string}).text).join('')
                    }
                  />
                  {/* Botón de guardar en Brain (solo para mensajes del asistente) */}
                  {msg.role !== 'user' && ( // No necesitamos 'typeof msg.content === string' aquí si siempre pasamos un string a saveToBrain
                    <button
                      onClick={() => saveToBrain(
                        typeof msg.content === 'string'
                          ? msg.content
                          : msg.content.filter(part => part.type === 'text').map(part => (part as {text: string}).text).join(''),
                        i
                      )}
                      title="Guardar en Brain"
                      style={{
                        position: 'absolute',
                        bottom: '-8px',
                        right: '-8px',
                        backgroundColor: saveAnimationStatus[i] ? '#28A745' : (darkMode ? '#333333' : '#E0E0E0'),
                        color: saveAnimationStatus[i] ? '#fff' : (darkMode ? '#A0A0A0' : '#718096'),
                        borderRadius: '50%',
                        padding: '6px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        border: 'none',
                        cursor: 'pointer',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
                        transition: 'transform 0.2s ease, background-color 0.2s ease, color 0.2s ease',
                        transform: saveAnimationStatus[i] ? 'scale(1.15)' : 'scale(1)',
                      }}
                      onMouseDown={e => (e.currentTarget.style.transform = saveAnimationStatus[i] ? 'scale(1.15)' : 'scale(0.95)')}
                      onMouseUp={e => (e.currentTarget.style.transform = saveAnimationStatus[i] ? 'scale(1.15)' : 'scale(1)')}
                      onMouseLeave={e => (e.currentTarget.style.transform = saveAnimationStatus[i] ? 'scale(1.15)' : 'scale(1)')}
                    >
                      {saveAnimationStatus[i] ? <Check size={16} /> : <Plus size={16} />}
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}

          {/* 💡 CONDICIÓN: El indicador de carga se muestra SOLO si 'loading' es true Y no hay texto en streaming */}
          {loading && streamingAssistantText === null && (
            <div
              style={{
                alignSelf: 'flex-start',
                background: assistantBubbleBg,
                color: assistantBubbleText,
                padding: '0.75rem 1.25rem',
                borderRadius: '1.2rem',
                borderTopLeftRadius: '0.6rem',
                maxWidth: isMobile ? '88%' : '50%',
                boxShadow: '0 2px 6px rgba(0,0,0,0.05)',
                display: 'flex',
                gap: '0.5rem',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'currentColor', animation: 'bounce 1s infinite alternate' }} />
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'currentColor', animation: 'bounce 1s infinite alternate 0.2s' }} />
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'currentColor', animation: 'bounce 1s infinite alternate 0.4s' }} />
              <style>{`@keyframes bounce { 0% { transform: translateY(0); opacity: 0.7; } 100% { transform: translateY(-4px); opacity: 1; } }`}</style>
            </div>
          )}
        </div>

        {/* Input Form */}
        <form
          onSubmit={handleSubmit}
          style={{
            flexShrink: 0,
            padding: '1rem 0',
            display: 'flex',
            gap: '0.75rem',
            alignItems: 'center',
            backgroundColor: pageBg,
            borderTop: `1px solid ${borderColor}`,
            transition: 'background-color 0.3s ease, border-color 0.3s ease',
            width: '100%',
            position: 'relative',
          }}
        >
          {/* Input oculto para adjuntar archivo */}
          <input
            type="file"
            ref={fileInputRef}
            onChange={onFileChange}
            style={{ display: 'none' }}
          />

          {/* Botón de adjuntar */}
          <button
            type="button"
            onClick={() => setShowAttachModal(!showAttachModal)}
            style={{
              background: 'none',
              border: 'none',
              color: textColor,
              padding: '0.5rem',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              transition: 'background-color 0.2s ease',
              marginRight: '0.5rem',
            }}
            onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}
            onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
            title="Adjuntar archivo"
          >
            <Paperclip size={24} />
          </button>

          {/* Modal/Preview de archivo adjunto */}
          {attachedFile && (
            <div style={{
              position: 'absolute',
              bottom: 'calc(100% + 15px)',
              left: '1rem',
              backgroundColor: modalBg,
              border: `1px solid ${modalBorder}`,
              borderRadius: '0.75rem',
              padding: '0.75rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.75rem',
              zIndex: 102,
              boxShadow: '0 4px 10px rgba(0,0,0,0.1)',
              animation: 'fadeInUp 0.3s forwards',
              maxWidth: 'calc(100% - 2rem)',
            }}>
              {attachedFilePreview ? (
                <img src={attachedFilePreview} alt="Preview" style={{ width: '40px', height: '40px', objectFit: 'cover', borderRadius: '0.5rem' }} />
              ) : (
                <FileText size={24} style={{ flexShrink: 0, color: primaryColor }} />
              )}
              <span style={{
                flexGrow: 1,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                fontSize: '0.9rem',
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
                  padding: '0.2rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: '50%',
                }}
                title="Eliminar adjunto"
              >
                <Plus size={16} style={{ transform: 'rotate(45deg)' }} />
              </button>
            </div>
          )}

          {/* Modal de selección de tipo de archivo (Imágenes/Documentos) */}
          {showAttachModal && (
            <div
              style={{
                position: 'absolute',
                bottom: 'calc(100% + 10px)',
                left: isMobile ? '1rem' : '4rem',
                backgroundColor: modalBg,
                border: `1px solid ${modalBorder}`,
                borderRadius: '0.75rem',
                boxShadow: '0 4px 15px rgba(0,0,0,0.2)',
                padding: '1rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.75rem',
                zIndex: 101,
                minWidth: '180px',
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
                  padding: '0.7rem 1rem',
                  borderRadius: '0.5rem',
                  border: 'none',
                  background: 'none',
                  color: textColor,
                  fontSize: '1rem',
                  cursor: 'pointer',
                  transition: 'background-color 0.2s ease',
                }}
                onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}
                onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
              >
                <Image size={20} /> Imágenes
              </button>
              <button
                onClick={() => handleAttachFile('document')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                  padding: '0.7rem 1rem',
                  borderRadius: '0.5rem',
                  border: 'none',
                  background: 'none',
                  color: textColor,
                  fontSize: '1rem',
                  cursor: 'pointer',
                  transition: 'background-color 0.2s ease',
                }}
                onMouseEnter={e => e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}
                onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
              >
                <FileText size={20} /> Documentos
              </button>
            </div>
          )}

          <input
            ref={inputRef}
            name="msg"
            placeholder={t('ciroPage.typeQuestionPlaceholder')}
            disabled={loading}
            style={{
              flex: 1,
              padding: '0.9rem 1.25rem',
              borderRadius: '2.5rem',
              border: `1px solid ${borderColor}`,
              fontSize: '0.95rem',
              backgroundColor: darkMode ? '#262626' : '#FFFFFF',
              color: textColor,
              boxShadow: 'inset 0 1px 4px rgba(0,0,0,0.07)',
              transition: 'all 0.2s ease',
              outline: 'none',
            }}
            onFocus={e => {
              e.target.style.borderColor = primaryColor;
              e.target.style.boxShadow = `0 0 0 3px ${primaryColor}40, inset 0 1px 4px rgba(0,0,0,0.07)`;
            }}
            onBlur={e => {
              e.target.style.borderColor = borderColor;
              e.target.style.boxShadow = 'inset 0 1px 4px rgba(0,0,0,0.07)';
            }}
          />
          <button
            type="submit"
            disabled={loading}
            style={{
              background: primaryColor,
              color: '#fff',
              border: 'none',
              padding: '0.9rem',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: loading ? 'not-allowed' : 'pointer',
              boxShadow: '0 4px 10px rgba(0,0,0,0.2)',
              transition: 'all 0.2s ease',
            }}
            onMouseEnter={e => { if (!loading) e.currentTarget.style.transform = 'scale(1.05)'; }}
            onMouseLeave={e => { if (!loading) e.currentTarget.style.transform = 'scale(1)'; }}
            onMouseDown={e => { if (!loading) e.currentTarget.style.transform = 'scale(0.95)'; }}
            onMouseUp={e => { if (!loading) e.currentTarget.style.transform = 'scale(1.05)'; }}
          >
            <Send size={20} />
          </button>
        </form>
      </section>
    </div>
  );
}