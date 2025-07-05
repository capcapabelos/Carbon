'use client';

import { useState, useRef, useEffect } from 'react';
import { Send, Plus, Check, Sparkles, Menu, ArrowLeft, Paperclip, FileText, Image, FileSpreadsheet } from 'lucide-react';
import { summarizeMessage } from '@/lib/ai/utils/summarize';
import { useMessageRefs } from '@/hooks/useMessageRefs';
import { useDarkMode } from '@/context/DarkModeContext';
import MarkdownMessage from '@/components/dashboard/MarkdownMessage';
import { useUser } from '@clerk/nextjs';
import { useLanguage } from '@/context/LanguageContext';
import { ChatMessage, Role, ContentPart } from '@/lib/ai/types'; // Import Role and ContentPart as well

// Adjusted to extend the updated ChatMessage structure
interface ChatMessageWithFile extends ChatMessage {
  // ChatMessage already has 'role' and 'content'
  fileAttachment?: { // Información del archivo adjunto para mostrar en el UI
    name: string;
    type: string;
    previewUrl?: string; // URL Base64 para imágenes o icono para documentos
  };
}

export default function SofiaPage() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const { t } = useLanguage();

  const assistantName = "Sofía";
  const storeKey = 'blue';

  const [messages, setMessages] = useState<ChatMessageWithFile[]>([
    {
      role: 'sofia', // Changed 'from' to 'role'
      content: t('sofiaPage.initialGreeting', { assistantName: assistantName }), // Changed 'text' to 'content'
    },
  ]);
  const [historyItems, setHistoryItems] = useState<{ summary: string; index: number }[]>([]);
  const [loading, setLoading] = useState(false);
  const [streamingAssistantText, setStreamingAssistantText] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Los messageRefs ahora deben contar los *bloques* generados por el mensaje
  const messageRefs = useMessageRefs(messages.length + (streamingAssistantText ? 1 : 0) + (messages.filter(m => m.role === 'user' && m.fileAttachment).length));


  const [saveAnimationStatus, setSaveAnimationStatus] = useState<{ [key: number]: boolean }>({});
  const [isMobile, setIsMobile] = useState(false);
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);
  const [showAttachModal, setShowAttachModal] = useState(false);
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [attachedFilePreview, setAttachedFilePreview] = useState<string | null>(null);

  // Colores y gradientes de Sofía (Naranja)
  const primaryColor = '#FF5722';
  const sofiaGradient = 'linear-gradient(135deg, #FF7043, #FF9800)';
  const accentColorLightMode = '#EA580C';

  // Colores dinámicos basados en el modo oscuro
  const userBubbleBg = sofiaGradient;
  const userBubbleText = '#fff';
  const assistantBubbleBg = darkMode ? '#2d3748' : '#f0f4f8';
  const assistantBubbleText = darkMode ? '#e2e8f0' : '#2d3748';
  const pageBg = darkMode ? '#1a202c' : '#f8fbfc';
  const sidebarBg = darkMode ? sofiaGradient : 'linear-gradient(135deg, #FFDAB9, #FFE4B5)';
  const textColor = darkMode ? '#e2e8f0' : '#2d3748';
  const borderColor = darkMode ? '#4a5568' : '#cbd5e0';
  const modalBg = darkMode ? '#2d3748' : '#fff';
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

  const handleAttachFile = (fileType: 'image' | 'document') => {
    setShowAttachModal(false);

    if (fileInputRef.current) {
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = inputRef.current?.value.trim();

    if (!value && !attachedFile) return;

    if (!isLoaded || !user || !user.id) {
      setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: t('sofiaPage.authError') }]); // Changed 'from' to 'role' and 'text' to 'content'
      console.error(`Error: Usuario no autenticado o ID no disponible para ${assistantName}.`);
      return;
    }
    const currentUserId = user.id;

    // ⭐ CREAR EL OBJETO DE MENSAJE DEL USUARIO CON LA INFORMACIÓN DEL ARCHIVO
    let userMessage: ChatMessageWithFile;
    if (attachedFile) {
      // If there's an attached file, content becomes an array of ContentPart
      const fileContentPart: ContentPart = {
        type: attachedFile.type.startsWith('image/') ? 'image_url' : 'text', // Simple check for image, extend as needed
        image_url: attachedFile.type.startsWith('image/') ? { url: attachedFilePreview || '' } : undefined, // Only for images
        text: attachedFile.type.startsWith('image/') ? undefined : `Archivo adjunto: ${attachedFile.name}`, // Text for documents
      };

      const contentParts: ContentPart[] = [];
      if (value) {
        contentParts.push({ type: 'text', text: value });
      }
      if (attachedFile.type.startsWith('image/')) {
        contentParts.push({
          type: 'image_url',
          image_url: { url: attachedFilePreview || '' }
        });
      } else {
        contentParts.push({
          type: 'text',
          text: `[Archivo adjunto: ${attachedFile.name}]` // Placeholder for non-image files
        });
      }

      userMessage = {
        role: 'user',
        content: contentParts, // Content is now an array of parts
        fileAttachment: {
          name: attachedFile.name,
          type: attachedFile.type,
          previewUrl: attachedFilePreview || undefined, // Only for images
        }
      };
    } else {
      userMessage = {
        role: 'user',
        content: value, // Content is plain string
      };
    }

    setMessages(prev => [...prev, userMessage]); // Añadir el mensaje al chat

    // Limpiar el input de texto y los estados de archivo
    if (inputRef.current) inputRef.current.value = '';
    setAttachedFile(null);
    setAttachedFilePreview(null);

    setLoading(true);
    setStreamingAssistantText(null);

    let accumulatedContent = '';

    try {
      // Adjust history mapping to use 'role' and 'content'
      const prevHistory = messages.slice(-10).filter(m => m.role === 'user' || m.role === assistantName.toLowerCase())
        .map(m => ({
          role: m.role,
          // If content is an array, extract text parts for history to avoid issues with non-text models
          content: typeof m.content === 'string' ? m.content : m.content.filter(part => part.type === 'text').map(part => (part as {text: string}).text).join(' '),
        }));


      const body: { prompt: string; userId: string; history: any[]; file?: { base64: string; name: string; type: string; }; } = {
        prompt: value,
        userId: currentUserId,
        history: prevHistory,
      };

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

      const res = await fetch('/api/sofia', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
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

      setMessages(prev => [...prev, { role: assistantName.toLowerCase() as Role, content: accumulatedContent }]); // Changed 'from' to 'role' and 'text' to 'content'
      setStreamingAssistantText(null);

      // Summarize the user's prompt (original text value)
      if (value && value.length > 8) {
        const summary = summarizeMessage(value);
        setHistoryItems(prev => [...prev, { summary, index: messages.length }]);
      }

    } catch (error) {
      console.error('Error fetching stream:', error);
      setMessages(prev => {
        const newMessages = [...prev];
        if (!accumulatedContent.trim()) {
          newMessages.push({ role: assistantName.toLowerCase() as Role, content: t('sofiaPage.contactError') }); // Changed 'from' to 'role' and 'text' to 'content'
        } else {
          newMessages.push({ role: assistantName.toLowerCase() as Role, content: accumulatedContent + "\n\n" + t('sofiaPage.processErrorPartial') }); // Changed 'from' to 'role' and 'text' to 'content'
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
      { role: assistantName.toLowerCase() as Role, content: t('sofiaPage.initialGreeting', { assistantName: assistantName }) }, // Changed 'from' to 'role' and 'text' to 'content'
    ]);
    setHistoryItems([]);
    setStreamingAssistantText(null);
    setAttachedFile(null);
    setAttachedFilePreview(null);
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
        {t('sofiaPage.notAuthenticated')}
      </div>
    );
  }

  const allMessagesToRender = [...messages];
  if (streamingAssistantText !== null) {
    allMessagesToRender.push({ role: assistantName.toLowerCase() as Role, content: streamingAssistantText }); // Changed 'from' to 'role' and 'text' to 'content'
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
      {isMobile && !showMobileSidebar && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '1rem',
            backgroundColor: darkMode ? '#1a202c' : '#f8fbfc',
            borderBottom: darkMode ? '1px solid #2d3748' : '1px solid #e2e8f0',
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
          height: isMobile ? '100vh' : '100%',
          position: isMobile ? 'fixed' : 'relative',
          top: 0,
          left: isMobile ? (showMobileSidebar ? '0' : '-100%') : '0',
          background: sidebarBg,
          color: darkMode ? '#fff' : '#2d3748',
          padding: '2rem 1.5rem',
          display: 'flex',
          flexDirection: 'column',
          borderRight: isMobile ? 'none' : (darkMode ? '1px solid #2d3748' : '1px solid #e2e8f0'),
          transition: 'left 0.3s ease, background 0.3s ease, color 0.3s ease, border-color 0.3s ease',
          zIndex: 100,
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
                color: darkMode ? '#fff' : '#2d3748',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
              }}
            >
              <ArrowLeft size={24} />
              <span style={{ fontSize: '1.2rem', fontWeight: 600 }}>{t('sofiaPage.historyTitle')}</span>
            </button>
          </div>
        )}

        <div>
          <div
            style={{
              width: '100%',
              height: '160px',
              backgroundColor: darkMode ? '#2d3748' : '#fff',
              borderRadius: '1.25rem',
              marginBottom: '1.5rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 600,
              fontSize: '1.1rem',
              color: darkMode ? '#a0aec0' : '#4a5568',
              boxShadow: '0 4px 10px rgba(0,0,0,0.1)',
              transition: 'background-color 0.3s ease, color 0.3s ease',
            }}
          >
            [ Sofía Image Placeholder ]
          </div>

          <h2 style={{ fontSize: '1.75rem', fontWeight: 700, marginBottom: '0.5rem', color: darkMode ? '#fff' : '#2d3748' }}>{assistantName}</h2>
          <p style={{ fontSize: '0.95rem', opacity: 0.9, lineHeight: 1.5, color: darkMode ? '#e2e8f0' : '#4a5568' }}>
            {t('sofiaPage.assistantRole')}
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
              border: `1px solid ${darkMode ? '#4a5568' : accentColorLightMode}`,
              fontWeight: 600,
              cursor: 'pointer',
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              transition: 'all 0.2s ease',
              boxShadow: '0 2px 8px rgba(0,0,0,0.05)',
            }}
            onMouseEnter={e => e.currentTarget.style.transform = 'translateY(-2px)'}
            onMouseLeave={e => e.currentTarget.style.transform = 'translateY(0)'}
          >
            <Sparkles size={18} /> {t('sofiaPage.newChatButton')}
          </button>
        </div>

        <div
          style={{
            flex: 1,
            marginTop: '2rem',
            overflowY: 'auto',
            paddingRight: '0.5rem',
            scrollbarWidth: 'thin',
            scrollbarColor: `${darkMode ? '#4a5568' : '#cbd5e0'} transparent`,
          }}
        >
          <h4 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '1rem', color: darkMode ? '#e2e8f0' : '#2d3748' }}>{t('sofiaPage.historyTitle')}</h4>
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
                    color: darkMode ? '#a0aec0' : '#4a5568',
                    fontSize: '0.875rem',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    transition: 'background-color 0.2s ease, color 0.2s ease',
                  }}
                  onMouseEnter={e => {
                    e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)';
                    e.currentTarget.style.color = darkMode ? '#fff' : '#000';
                  }}
                  onMouseLeave={e => {
                    e.currentTarget.style.backgroundColor = 'transparent';
                    e.currentTarget.style.color = darkMode ? '#a0aec0' : '#4a5568';
                  }}
                >
                  {item.summary}
                </button>
              </li>
            ))}
            {historyItems.length === 0 && (
              <p style={{ fontSize: '0.875rem', color: darkMode ? '#a0aec0' : '#718096' }}>
                {t('sofiaPage.noHistory')}
              </p>
            )}
          </ul>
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
          width: isMobile ? '100%' : 'auto',
        }}
      >
        {!isMobile && (
          <div style={{ flexShrink: 0, marginBottom: '2rem' }}>
            <h1
              style={{
                fontSize: '2.8rem',
                fontWeight: 800,
                marginBottom: '0.5rem',
                color: darkMode ? '#fff' : '#2d3748',
                letterSpacing: '-0.03em',
              }}
            >
              {t('sofiaPage.initialGreeting', { assistantName: assistantName })}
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
            gap: '1rem', // ⭐ Separación entre CADA BLOQUE (adjunto, texto, respuesta IA)
            scrollbarWidth: 'thin',
            scrollbarColor: `${darkMode ? '#4a5568' : '#cbd5e0'} transparent`,
          }}
        >
          {allMessagesToRender.map((msg, i) => (
            <> {/* Fragmento para agrupar los posibles múltiples elementos por mensaje */}
              {/* ⭐ Bloque para el adjunto (IMAGEN o DOCUMENTO) */}
              {msg.role === 'user' && msg.fileAttachment && ( // Changed msg.from to msg.role
                <div
                  key={`file-${i}`} // Key único para este bloque
                  ref={messageRefs[i * 2]} // Referencia para el bloque del adjunto
                  style={{
                    alignSelf: 'flex-end', // Siempre a la derecha para mensajes de usuario
                    maxWidth: isMobile ? '85%' : '300px', // Ancho máximo para la tarjeta de adjunto
                    width: 'fit-content', // Ajustar al contenido
                    display: 'flex',
                    flexDirection: 'column', // Contenido en columna para imagen y texto/icono
                    borderRadius: '0.75rem',
                    overflow: 'hidden',
                    // ⭐ ESTILOS DE LA "TARJETA" DEL ADJUNTO
                    backgroundColor: msg.fileAttachment.type.startsWith('image/') ? 'transparent' : (darkMode ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.03)'),
                    padding: msg.fileAttachment.type.startsWith('image/') ? '0' : '0.6rem 0.8rem',
                    boxShadow: msg.fileAttachment.type.startsWith('image/') ? 'none' : '0 1px 4px rgba(0,0,0,0.1)',
                    border: msg.fileAttachment.type.startsWith('image/') ? 'none' : (darkMode ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(0,0,0,0.08)'),
                    // ⭐ QUITAMOS MARGEN INFERIOR AQUÍ, LA SEPARACIÓN ES EL GAP DEL PADRE
                  }}
                >
                  {msg.fileAttachment.previewUrl && msg.fileAttachment.type.startsWith('image/') ? (
                    <img
                      src={msg.fileAttachment.previewUrl}
                      alt={`Archivo adjunto: ${msg.fileAttachment.name}`}
                      style={{
                        maxWidth: '100%', // Se adapta al contenedor del adjunto
                        maxHeight: '180px',
                        width: 'auto',
                        height: 'auto',
                        display: 'block',
                        borderRadius: '0.4rem',
                        objectFit: 'contain',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
                        border: 'none',
                        // ⭐ Margen interno si hay texto debajo
                        marginBottom: (typeof msg.content === 'string' ? msg.content : '').trim().length > 0 ? '0.5rem' : '0', // Adjusted to check text content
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
              {/* Se renderiza solo si hay texto O si no hay adjunto (para mensajes de solo texto) */}
              {/* Added a helper function to extract text for rendering */}
              {((typeof msg.content === 'string' ? msg.content : msg.content.filter(part => part.type === 'text').map(part => (part as {text:string}).text).join('')).trim().length > 0 || !msg.fileAttachment) && (
                <div
                  key={`text-${i}`} // Key único para este bloque
                  ref={msg.role === 'user' && msg.fileAttachment ? messageRefs[i * 2 + 1] : messageRefs[i]} // Adjusted ref based on role
                  style={{
                    alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start', // Changed msg.from to msg.role
                    background: msg.role === 'user' ? userBubbleBg : assistantBubbleBg, // Changed msg.from to msg.role
                    color: msg.role === 'user' ? userBubbleText : assistantBubbleText, // Changed msg.from to msg.role
                    padding: '0.75rem 1rem',
                    borderRadius: '1.25rem',
                    borderTopLeftRadius: msg.role === 'user' ? '1.25rem' : '0.5rem', // Changed msg.from to msg.role
                    borderTopRightRadius: msg.role === 'user' ? '0.5rem' : '1.25rem', // Changed msg.from to msg.role
                    maxWidth: isMobile ? '85%' : '75%',
                    boxShadow: '0 3px 8px rgba(0,0,0,0.1)',
                    position: 'relative', // Para el botón de guardar
                    transition: 'all 0.2s ease',
                    fontSize: isMobile ? '0.95rem' : 'inherit',
                    // ⭐ QUITAMOS TODOS LOS MARGENES INTERNOS AQUÍ, USAMOS EL GAP DEL PADRE PARA LA SEPARACIÓN ENTRE BLOQUES
                  }}
                >
                  {/* Ensure MarkdownMessage always receives a string */}
                  <MarkdownMessage
                    text={
                      typeof msg.content === 'string'
                        ? msg.content
                        : msg.content.filter(part => part.type === 'text').map(part => (part as {text: string}).text).join('')
                    }
                  />
                  {/* Botón de guardar en Brain (solo para mensajes del asistente) */}
                  {msg.role !== 'user' && msg.content !== streamingAssistantText && ( // Changed msg.from to msg.role and msg.text to msg.content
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
                        backgroundColor: saveAnimationStatus[i] ? '#4CAF50' : (darkMode ? '#3a475a' : '#e0e5ea'),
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
            </>
          ))}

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
                justifyContent: 'center', // Alineación para los puntos
              }}
            >
              <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: 'currentColor', animation: 'bounce 1s infinite alternate' }} />
              <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: 'currentColor', animation: 'bounce 1s infinite alternate 0.2s' }} />
              <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: 'currentColor', animation: 'bounce 1s infinite alternate 0.4s' }} />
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
            gap: '0.75rem',
            alignItems: 'center',
            backgroundColor: pageBg,
            borderTop: `1px solid ${borderColor}`,
            transition: 'background-color 0.3s ease, border-color 0.3s ease',
            width: '100%',
            position: 'relative',
          }}
        >
          <input
            type="file"
            ref={fileInputRef}
            onChange={onFileChange}
            style={{ display: 'none' }}
          />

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

          <input
            ref={inputRef}
            name="msg"
            placeholder={t('sofiaPage.typeQuestionPlaceholder')}
            disabled={loading}
            style={{
              flex: 1,
              padding: '1rem 1.25rem',
              borderRadius: '2rem',
              border: `1px solid ${borderColor}`,
              fontSize: '1rem',
              backgroundColor: darkMode ? '#2d3748' : '#fff',
              color: textColor,
              boxShadow: 'inset 0 1px 3px rgba(0,0,0,0.05)',
              transition: 'all 0.2s ease',
              outline: 'none',
            }}
            onFocus={e => {
              e.target.style.borderColor = primaryColor;
              e.target.style.boxShadow = `0 0 0 3px ${primaryColor}40`;
            }}
            onBlur={e => {
              e.target.style.borderColor = borderColor;
              e.target.style.boxShadow = 'inset 0 1px 3px rgba(0,0,0,0.05)';
            }}
          />
          <button
            type="submit"
            disabled={loading}
            style={{
              background: sofiaGradient,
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
            }}
            onMouseEnter={e => { if (!loading) e.currentTarget.style.transform = 'scale(1.05)'; }}
            onMouseLeave={e => { if (!loading) e.currentTarget.style.transform = 'scale(1)'; }}
            onMouseDown={e => { if (!loading) e.currentTarget.style.transform = 'scale(0.95)'; }}
            onMouseUp={e => { if (!loading) e.currentTarget.style.transform = 'scale(1.05)'; }}
          >
            <Send size={20} />
          </button>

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
        </form>
      </section>
    </div>
  );
}