'use client';

import { useState, useRef, useEffect } from 'react';
import { Send, Plus, Sparkles, Check, Menu, ArrowLeft } from 'lucide-react'; // Importamos Check, Sparkles, Menu, ArrowLeft
import { summarizeMessage } from '@/lib/ai/utils/summarize';
import { useMessageRefs } from '@/hooks/useMessageRefs';
import { useDarkMode } from '@/context/DarkModeContext';
import MarkdownMessage from '@/components/dashboard/MarkdownMessage';
import { useUser } from '@clerk/nextjs';
import { useLanguage } from '@/context/LanguageContext';

export default function ThaliaPage() {
  const { darkMode } = useDarkMode();
  const { user, isLoaded } = useUser();
  const { t } = useLanguage();

  const assistantName = "Thalia";
  const storeKey = 'blue';

  const [messages, setMessages] = useState([
    {
      from: 'thalia',
      text: t('thaliaPage.initialGreeting', { assistantName: assistantName }),
    },
  ]);
  const [historyItems, setHistoryItems] = useState<{ summary: string; index: number }[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const messageRefs = useMessageRefs(messages.length);

  const [saveAnimationStatus, setSaveAnimationStatus] = useState<{ [key: number]: boolean }>({});
  const [isMobile, setIsMobile] = useState(false); // New state to track mobile size
  const [showMobileSidebar, setShowMobileSidebar] = useState(false); // New state for mobile sidebar visibility

  // Colores y gradientes para una UI limpia, serena y profesional (Morado)
  const primaryColor = '#8B5CF6'; // Un morado vibrante pero suave
  const accentColor = darkMode ? '#7C3AED' : '#6D28D9'; // Tono más oscuro para acentos
  const userBubbleBg = primaryColor; // Las burbujas del usuario con el color primario
  const userBubbleText = '#fff';

  // Ajustes de colores para un look más sereno y profesional
  const assistantBubbleBg = darkMode ? '#262626' : '#E5E7EB'; // Gris oscuro casi negro / Gris muy claro
  const assistantBubbleText = darkMode ? '#E0E0E0' : '#374151'; // Blanco grisáceo / Gris oscuro
  const pageBg = darkMode ? '#171717' : '#F9FAFB'; // Fondo muy oscuro / Fondo muy claro
  const sidebarBg = darkMode ? '#1F1F1F' : '#F3F4F6'; // Gris ligeramente más claro que el fondo / Gris claro
  const textColor = darkMode ? '#E0E0E0' : '#374151'; // Texto principal
  const borderColor = darkMode ? '#333333' : '#D1D5DB'; // Bordes sutiles

  // --- Effect for Mobile View Detection ---
  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 767px)');
    const handleMediaQueryChange = (event: MediaQueryListEvent) => {
      setIsMobile(event.matches);
      if (!event.matches) {
        setShowMobileSidebar(false); // Hide sidebar if transitioning to desktop
      }
    };

    setIsMobile(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleMediaQueryChange);
    return () => {
      mediaQuery.removeEventListener('change', handleMediaQueryChange);
    };
  }, []); // Run only once on mount

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, loading]);

  // FUNCIÓN saveToBrain CON ANIMACIÓN
  const saveToBrain = async (text: string, messageIndex: number) => { // Recibe messageIndex
    if (!user || !user.id) {
      console.error('Error: Usuario no autenticado o ID no disponible para guardar en Brain.');
      return;
    }

    // Activa la animación del tick inmediatamente
    setSaveAnimationStatus(prev => ({ ...prev, [messageIndex]: true }));

    const body = {
      userId: user.id,
      storeKey,
      type: 'text',
      title: `Mensaje de ${assistantName} - ${new Date().toLocaleTimeString()}`, // Título específico de Thalia
      content: text,
      source: `chat-${assistantName.toLowerCase()}`, // Fuente específica para Thalia
      category: null,
      fileUrl: null,
      position: 0,
      createdAt: new Date().toISOString(),
    };

    try {
      const res = await fetch('/api/brain', { // CORREGIDO: A /api/brain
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
      // Desactiva la animación del tick después de un breve momento
      setTimeout(() => {
        setSaveAnimationStatus(prev => ({ ...prev, [messageIndex]: false }));
      }, 800); // Duración de la animación del tick (800ms)
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = inputRef.current?.value.trim();
    if (!value) return;

    if (!isLoaded || !user || !user.id) {
      setMessages(prev => [...prev, { from: assistantName.toLowerCase(), text: t('thaliaPage.authError') }]);
      console.error(`Error: Usuario no autenticado o ID no disponible para ${assistantName}.`);
      return;
    }
    const currentUserId = user.id;

    const userMessage = { from: 'user', text: value };
    setMessages(prev => [...prev, userMessage]);
    if (inputRef.current) inputRef.current.value = '';

    const prevHistory = messages.slice(-10).filter(m => m.from === 'user' || m.from === assistantName.toLowerCase())
      .map(m => ({ role: m.from === 'user' ? 'user' : 'assistant', content: m.text }));

    setLoading(true);
    try {
      const res = await fetch('/api/thalia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: value, userId: currentUserId, history: prevHistory }),
      });

      const data = await res.json();
      if (data.output) {
        setMessages(prev => [...prev, { from: assistantName.toLowerCase(), text: data.output }]);
        if (value.length > 8) {
          const summary = summarizeMessage(value);
          setHistoryItems(prev => [...prev, { summary, index: messages.length }]);
        }
      } else {
        setMessages(prev => [...prev, { from: assistantName.toLowerCase(), text: t('thaliaPage.processError') }]);
      }
    } catch {
      setMessages(prev => [...prev, { from: assistantName.toLowerCase(), text: t('thaliaPage.contactError') }]);
    } finally {
      setLoading(false);
    }
  };

  const handleNewChat = () => {
    setMessages([
      { from: assistantName.toLowerCase(), text: t('thaliaPage.initialGreeting', { assistantName: assistantName }) },
    ]);
    setHistoryItems([]);
    setSaveAnimationStatus({}); // Limpiar estado de animación al iniciar nuevo chat
    if (isMobile) {
      setShowMobileSidebar(false); // Close sidebar after starting new chat on mobile
    }
  };

  const scrollToMessage = (index: number) => {
    const messageElement = messageRefs[index]?.current;
    const container = scrollRef.current;
    if (messageElement && container) {
      const relativeOffset = messageElement.offsetTop - container.offsetTop;
      container.scrollTo({ top: relativeOffset - 40, behavior: 'smooth' });
      if (isMobile) {
        setShowMobileSidebar(false); // Close sidebar after clicking history item on mobile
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
        {t('thaliaPage.notAuthenticated')}
      </div>
    );
  }

  return (
    <div
      style={{
        display: 'flex',
        height: '100vh',
        background: pageBg,
        color: textColor,
        fontFamily: `'Inter', 'Segoe UI', sans-serif`,
        borderRadius: isMobile ? '0' : '1rem', // No border radius on mobile for full screen
        overflow: 'hidden',
        transition: 'background 0.3s ease, color 0.3s ease, border-radius 0.3s ease',
        boxShadow: isMobile ? 'none' : '0 8px 30px rgba(0,0,0,0.2)', // No shadow on mobile
        flexDirection: isMobile ? 'column' : 'row', // Stack vertically on mobile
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
            backgroundColor: pageBg, // Match pageBg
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
          {/* Optional: Add a profile picture or more controls here */}
        </div>
      )}

      {/* Sidebar (Conditional Rendering and Positioning for Mobile) */}
      <aside
        style={{
          width: isMobile ? '100%' : '300px', // Full width on mobile
          height: isMobile ? '100vh' : '100%', // Full height on mobile
          position: isMobile ? 'fixed' : 'relative', // Fixed on mobile, relative on desktop
          top: 0,
          left: isMobile ? (showMobileSidebar ? '0' : '-100%') : '0', // Slide in/out
          background: sidebarBg,
          color: textColor,
          padding: '2rem 1.5rem',
          display: 'flex',
          flexDirection: 'column',
          borderRight: isMobile ? 'none' : `1px solid ${borderColor}`, // No border on mobile sidebar
          transition: 'left 0.3s ease, background 0.3s ease, color 0.3s ease, border-color 0.3s ease',
          zIndex: 100, // Ensure sidebar is on top on mobile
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
              <span style={{ fontSize: '1.2rem', fontWeight: 600 }}>{t('thaliaPage.historyTitle')}</span>
            </button>
          </div>
        )}

        <div>
          <div
            style={{
              width: '100%',
              height: '160px',
              backgroundColor: darkMode ? '#262626' : '#FFFFFF', // Blanco o gris muy oscuro
              borderRadius: '0.75rem', // Bordes más suaves
              marginBottom: '1.5rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 600,
              fontSize: '1.1rem',
              color: darkMode ? '#A0A0A0' : '#6B7280', // Gris suave
              boxShadow: '0 2px 8px rgba(0,0,0,0.05)',
              transition: 'background-color 0.3s ease, color 0.3s ease',
            }}
          >
            [ Thalia Image Placeholder ]
          </div>

          <h2 style={{ fontSize: '1.75rem', fontWeight: 700, marginBottom: '0.5rem', color: textColor }}>{assistantName}</h2>
          <p style={{ fontSize: '0.95rem', opacity: 0.9, lineHeight: 1.5, color: textColor }}>
            {t('thaliaPage.assistantRole')}
          </p>

          <button
            onClick={handleNewChat}
            style={{
              marginTop: '2rem',
              marginBottom: '1rem',
              padding: '0.8rem 1.25rem',
              background: 'none', // Fondo transparente
              color: primaryColor, // Texto con el color primario
              borderRadius: '0.75rem',
              border: `1px solid ${borderColor}`, // Borde sutil
              fontWeight: 600,
              cursor: 'pointer',
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              transition: 'all 0.2s ease',
              boxShadow: '0 2px 5px rgba(0,0,0,0.05)',
              backgroundColor: darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.02)', // Fondo muy sutil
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
            <Sparkles size={18} /> {t('thaliaPage.newChatButton')}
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
          <h4 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '1rem', color: textColor }}>{t('thaliaPage.historyTitle')}</h4>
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
                {t('thaliaPage.noHistory')}
              </p>
            )}
          </ul>
        </div>
      </aside>

      {/* Main chat */}
      <section
        style={{
          flex: 1,
          display: isMobile && showMobileSidebar ? 'none' : 'flex', // Hide chat section if mobile sidebar is open
          flexDirection: 'column',
          padding: isMobile ? '1rem' : '2.5rem 3rem', // Reduced padding for mobile, original for desktop
          paddingTop: isMobile ? '1rem' : '2.5rem', // Adjust top padding for mobile header, original for desktop
          background: pageBg,
          transition: 'background 0.3s ease',
          width: isMobile ? '100%' : 'auto', // Full width on mobile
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
              {t('thaliaPage.initialGreeting', { assistantName: assistantName })}
            </h1>
          </div>
        )}

        {/* Chat Messages Container */}
        <div
          ref={scrollRef}
          style={{
            flex: 1,
            overflowY: 'auto',
            paddingRight: isMobile ? '0' : '1rem', // No right padding on mobile
            paddingBottom: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.75rem', // Menor espacio entre burbujas
            scrollbarWidth: 'thin',
            scrollbarColor: `${darkMode ? '#4A4A4A' : '#C4C4C4'} transparent`,
          }}
        >
          {messages.map((msg, i) => (
            <div
              key={i}
              ref={messageRefs[i]}
              style={{
                alignSelf: msg.from === 'user' ? 'flex-end' : 'flex-start',
                background: msg.from === 'user' ? userBubbleBg : assistantBubbleBg,
                color: msg.from === 'user' ? userBubbleText : assistantBubbleText,
                padding: '0.8rem 1.2rem', // Padding más fino
                borderRadius: '1.2rem', // Bordes más redondeados
                borderTopLeftRadius: msg.from === 'user' ? '1.2rem' : '0.6rem', // Ligeramente asimétrico
                borderTopRightRadius: msg.from === 'user' ? '0.6rem' : '1.2rem', // Ligeramente asimétrico
                maxWidth: isMobile ? '88%' : '70%', // Más ancho en móvil, fino en desktop
                boxShadow: '0 2px 6px rgba(0,0,0,0.08)', // Sombra más suave
                position: 'relative',
                transition: 'all 0.2s ease',
                fontSize: isMobile ? '0.9rem' : '0.95rem', // Texto ligeramente más pequeño
              }}
            >
              <MarkdownMessage text={msg.text} />
              {msg.from !== 'user' && (
                <button
                  onClick={() => saveToBrain(msg.text, i)}
                  title="Guardar en Brain"
                  style={{
                    position: 'absolute',
                    bottom: '-8px',
                    right: '-8px', // Always on the right for assistant bubbles
                    backgroundColor: saveAnimationStatus[i] ? '#28A745' : (darkMode ? '#333333' : '#E0E0E0'), // Verde para guardado, gris para normal
                    color: saveAnimationStatus[i] ? '#fff' : (darkMode ? '#A0A0A0' : '#718096'),
                    borderRadius: '50%',
                    padding: '6px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: 'none',
                    cursor: 'pointer',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.15)', // Sombra más sutil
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

          {loading && (
            <div
              style={{
                alignSelf: 'flex-start',
                background: assistantBubbleBg,
                color: assistantBubbleText,
                padding: '0.75rem 1.25rem',
                borderRadius: '1.2rem',
                borderTopLeftRadius: '0.6rem',
                maxWidth: isMobile ? '88%' : '50%', // Wider on mobile, consistent with other assistant bubbles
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
            padding: '1rem 0', // Adjusted padding for mobile
            display: 'flex',
            gap: '0.75rem', // Slightly smaller gap for mobile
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
            placeholder={t('thaliaPage.typeQuestionPlaceholder')}
            disabled={loading}
            style={{
              flex: 1,
              padding: '0.9rem 1.25rem', // Ajustado para un look más fino
              borderRadius: '2.5rem', // Más redondeado para un look moderno
              border: `1px solid ${borderColor}`,
              fontSize: '0.95rem', // Tamaño de fuente sutil
              backgroundColor: darkMode ? '#262626' : '#FFFFFF',
              color: textColor,
              boxShadow: 'inset 0 1px 4px rgba(0,0,0,0.07)', // Sombra interna sutil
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
              background: primaryColor, // Color de acento
              color: '#fff',
              border: 'none',
              padding: '0.9rem', // Ajustado para un look más fino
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