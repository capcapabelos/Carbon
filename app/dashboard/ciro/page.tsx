'use client';

import { useState, useRef, useEffect } from 'react';
import { Send, Plus, Check, Sparkles, Menu, ArrowLeft } from 'lucide-react';
import { summarizeMessage } from '@/lib/ai/utils/summarize';
import { useMessageRefs } from '@/hooks/useMessageRefs';
import { useDarkMode } from '@/context/DarkModeContext';
import MarkdownMessage from '@/components/dashboard/MarkdownMessage';
import { useUser } from '@clerk/nextjs';
import { useLanguage } from '@/context/LanguageContext';

export default function CiroPage() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const { t } = useLanguage();

  const assistantName = "Ciro";
  const storeKey = 'blue';

  const [messages, setMessages] = useState([
    {
      from: 'ciro',
      text: t('ciroPage.initialGreeting', { assistantName: assistantName }),
    },
  ]);
  const [historyItems, setHistoryItems] = useState<{ summary: string; index: number }[]>([]);
  const [loading, setLoading] = useState(false);
  // 💡 NUEVO ESTADO: Para el texto del asistente que se está escribiendo en tiempo real
  const [streamingAssistantText, setStreamingAssistantText] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // 💡 AJUSTE: El tamaño de messageRefs debe considerar el mensaje en streaming
  const messageRefs = useMessageRefs(messages.length + (streamingAssistantText ? 1 : 0));

  const [saveAnimationStatus, setSaveAnimationStatus] = useState<{ [key: number]: boolean }>({});
  const [isMobile, setIsMobile] = useState(false);
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);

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
    // 💡 AJUSTE: Incluir streamingAssistantText para un scroll suave mientras se escribe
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = inputRef.current?.value.trim();
    if (!value) return;

    if (!isLoaded || !user || !user.id) {
      setMessages(prev => [...prev, { from: assistantName.toLowerCase(), text: t('ciroPage.authError') }]); // ✅ Nombre dinámico
      console.error(`Error: Usuario no autenticado o ID no disponible para ${assistantName}.`); // ✅ Nombre dinámico
      return;
    }
    const currentUserId = user.id;

    const prevHistory = messages.slice(-10).filter(m => m.from === 'user' || m.from === assistantName.toLowerCase()) // ✅ Nombre dinámico
      .map(m => ({ role: m.from === 'user' ? 'user' : 'assistant', content: m.text }));

    const userMessage = { from: 'user', text: value };
    setMessages(prev => [...prev, userMessage]);
    if (inputRef.current) inputRef.current.value = '';

    setLoading(true);
    setStreamingAssistantText(null); // 💡 LIMPIAR: Asegurarse de que no haya texto anterior de streaming

    let accumulatedContent = ''; // 💡 DECLARACIÓN: Fuera del try-catch para alcance

    try {
      const res = await fetch('/api/ciro', { // ✅ RUTA CORRECTA: /api/ciro
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ prompt: value, userId: currentUserId, history: prevHistory }),
      });

      if (!res.ok || !res.body) {
        throw new Error(`HTTP error! status: ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      // Función para leer el stream
      const readStream = async () => {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          const chunk = decoder.decode(value, { stream: true });
          accumulatedContent += chunk;
          setStreamingAssistantText(accumulatedContent); // 💡 ACTUALIZAR: Estado del texto en streaming
        }
      };

      await readStream(); // Inicia la lectura del stream

      // 💡 FINALIZAR STREAMING: Añade el mensaje completo al array de mensajes
      setMessages(prev => [...prev, { from: assistantName.toLowerCase(), text: accumulatedContent }]); // ✅ Nombre dinámico
      setStreamingAssistantText(null); // 💡 LIMPIAR: Estado de streaming una vez completado

      if (value.length > 8) {
        const summary = summarizeMessage(value);
        setHistoryItems(prev => [...prev, { summary, index: messages.length }]);
      }

    } catch (error) {
      console.error('Error fetching stream:', error);
      // 💡 MANEJO DE ERRORES: Añadir mensaje de error si no se acumuló contenido real
      setMessages(prev => {
        const newMessages = [...prev];
        if (!accumulatedContent.trim()) {
          newMessages.push({ from: assistantName.toLowerCase(), text: t('ciroPage.contactError') }); // ✅ Nombre dinámico
        } else {
          // Si llegó algo pero hubo un error, se añade lo que llegó con un mensaje de error parcial
          newMessages.push({ from: assistantName.toLowerCase(), text: accumulatedContent + "\n\n" + t('ciroPage.processErrorPartial') });
        }
        return newMessages;
      });
      setStreamingAssistantText(null); // Limpiar el estado de streaming incluso con error
    } finally {
      setLoading(false);
    }
  };

  const handleNewChat = () => {
    setMessages([
      { from: assistantName.toLowerCase(), text: t('ciroPage.initialGreeting', { assistantName: assistantName }) }, // ✅ Nombre dinámico
    ]);
    setHistoryItems([]);
    setSaveAnimationStatus({}); // Limpiar estado de animación al iniciar nuevo chat
    setStreamingAssistantText(null); // 💡 LIMPIAR: También al iniciar nuevo chat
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

  // Conditional rendering for loading and not authenticated states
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

  // 💡 COMBINAR MENSAJES: Para la renderización
  const allMessagesToRender = [...messages];
  if (streamingAssistantText !== null) {
    allMessagesToRender.push({ from: assistantName.toLowerCase(), text: streamingAssistantText });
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
            gap: '0.75rem',
            scrollbarWidth: 'thin',
            scrollbarColor: `${darkMode ? '#4A4A4A' : '#C4C4C4'} transparent`,
          }}
        >
          {/* 💡 RENDERIZAR: Usa allMessagesToRender */}
          {allMessagesToRender.map((msg, i) => (
            <div
              key={i}
              ref={messageRefs[i]}
              style={{
                alignSelf: msg.from === 'user' ? 'flex-end' : 'flex-start',
                background: msg.from === 'user' ? userBubbleBg : assistantBubbleBg,
                color: msg.from === 'user' ? userBubbleText : assistantBubbleText,
                padding: '0.8rem 1.2rem',
                borderRadius: '1.2rem',
                borderTopLeftRadius: msg.from === 'user' ? '1.2rem' : '0.6rem',
                borderTopRightRadius: msg.from === 'user' ? '0.6rem' : '1.2rem',
                maxWidth: isMobile ? '88%' : '70%',
                boxShadow: '0 2px 6px rgba(0,0,0,0.08)',
                position: 'relative',
                transition: 'all 0.2s ease',
                fontSize: isMobile ? '0.9rem' : '0.95rem',
              }}
            >
              <MarkdownMessage text={msg.text} />
              {/* 💡 CONDICIÓN: Muestra el botón solo si NO es el mensaje en streaming */}
              {msg.from !== 'user' && msg.text !== streamingAssistantText && (
                <button
                  onClick={() => saveToBrain(msg.text, i)}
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
          }}
        >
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