'use client';

import { useState } from 'react';
import Link from 'next/link';
import ImageNext from 'next/image';
import { Menu, Sparkles, X, ArrowLeft } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

import { useDarkMode } from '@/context/DarkModeContext';
import { useLanguage } from '@/context/LanguageContext';
import ThaliaImage from '@/public/avatars/moradocortado.png';

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

interface Conversation {
  id: string;
  date: string;
  title: string;
  messages: Message[];
}

interface ThaliaSidebarProps {
  assistantName: string;
  historyConversations?: Conversation[];
  handleNewChat: () => void;
  handleLoadConversation: (conversationId: string) => void;
  isMobile: boolean;
  showMobileSidebar: boolean;
  setShowMobileSidebar: (show: boolean) => void;
  isLoaded: boolean;
  user: any;
}

const ThaliaSidebar: React.FC<ThaliaSidebarProps> = ({
  assistantName,
  historyConversations = [],
  handleNewChat,
  handleLoadConversation,
  isMobile,
  showMobileSidebar,
  setShowMobileSidebar,
  isLoaded,
  user,
}) => {
  const { darkMode } = useDarkMode();
  const { t } = useLanguage();

  const [isHoveringProTools, setIsHoveringProTools] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [expandedDates, setExpandedDates] = useState<Record<string, boolean>>({});

  const primaryColor = '#8B5CF6';
  const sidebarBg = darkMode ? '#171717' : '#F9FAFB';
  const textColor = darkMode ? '#E0E0E0' : '#374151';
  const borderColor = darkMode ? '#333333' : '#D1D5DB';

  // **Cálculo de estado derivado directamente en el cuerpo del componente.**
  // Esta es la corrección clave.
  const groupedHistory: Record<string, Conversation[]> = {};
  historyConversations.forEach(conv => {
    if (!groupedHistory[conv.date]) {
      groupedHistory[conv.date] = [];
    }
    groupedHistory[conv.date].push(conv);
  });

  const toggleDateDropdown = (date: string) => {
    setExpandedDates(prev => ({
      ...prev,
      [date]: !prev[date],
    }));
  };

  if (!isLoaded || !user) {
    return null;
  }

  const sidebarWidth = isExpanded ? '300px' : '64px';
  const sidebarPadding = isExpanded ? '2rem 1.5rem' : '1.5rem 1rem';

  return (
    <aside
      style={{
        width: sidebarWidth,
        minWidth: sidebarWidth,
        height: '100vh',
        position: isMobile ? 'fixed' : 'relative',
        top: 0,
        left: isMobile ? (showMobileSidebar ? '0' : '-100%') : '0',
        background: sidebarBg,
        padding: sidebarPadding,
        display: 'flex',
        flexDirection: 'column',
        borderRight: isMobile ? 'none' : `1px solid ${borderColor}`,
        transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
        zIndex: 100,
        boxShadow: '0 0 20px rgba(0,0,0,0.3)',
        flexShrink: 0,
        overflowY: isExpanded ? 'auto' : 'hidden',
      }}
    >
      {/* Botón de menú para abrir/cerrar */}
      {!isMobile && (
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '2rem' }}>
          <button
            onClick={() => setIsExpanded(!isExpanded)}
            style={{
              background: 'none',
              border: 'none',
              color: textColor,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '0.5rem',
              borderRadius: '50%',
              transition: 'background-color 0.2s ease',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
          >
            {isExpanded ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>
      )}

      {isExpanded && (
        <>
          <div
            style={{
              position: 'relative',
              width: '100%',
              height: '180px',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'flex-end',
              marginBottom: '1rem',
            }}
          >
            <ImageNext
              src={ThaliaImage}
              alt="Thalia Avatar"
              width={150}
              height={180}
              style={{ display: 'block', width: 'auto', height: '100%', objectFit: 'contain', objectPosition: 'center bottom' }}
            />
            <div
              style={{
                content: '""',
                position: 'absolute',
                bottom: 0,
                left: 0,
                width: '100%',
                height: '1px',
                background: darkMode ? `linear-gradient(to right, rgba(255,255,255,0) 0%, rgba(255,255,255,0.6) 25%, rgba(255,255,255,0.9) 50%, rgba(255,255,255,0.6) 75%, rgba(255,255,255,0) 100%)` : `linear-gradient(to right, rgba(139,0,206,0) 0%, rgba(128,0,128,0.6) 25%, rgba(186,85,211,0.9) 50%, rgba(128,0,128,0.6) 75%, rgba(139,0,206,0) 100%)`,
                filter: 'blur(0.5px)',
                pointerEvents: 'none',
              }}
            />
          </div>
          
          <h2 style={{ fontSize: '1.75rem', fontWeight: 700, marginBottom: '0.5rem' }}>{assistantName}</h2>
          <p style={{ fontSize: '0.95rem', opacity: 0.9, lineHeight: 1.5 }}>{t('Arquitecta de Tienda y Experiencia Web')}</p>

          <button
            onClick={handleNewChat}
            style={{
              marginTop: '2rem',
              marginBottom: '1rem',
              padding: '0.8rem 1.25rem',
              background: darkMode ? 'rgba(255,255,255,0.1)' : '#fff',
              color: darkMode ? '#fff' : primaryColor,
              borderRadius: '0.75rem',
              border: `1px solid ${darkMode ? '#4a5568' : '#800080'}`,
              fontWeight: 600,
              cursor: 'pointer',
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              transition: 'all 0.2s ease',
              boxShadow: '0 2px 8px rgba(0,0,0,0.05)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 2px 5px rgba(0,0,0,0.05)'; }}
          >
            <Sparkles size={18} />
            {t('New chat') || 'New chat'}
          </button>
          
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', marginTop: '2rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h4 style={{ fontSize: '1rem', fontWeight: 700 }}>Thalia Pro Tools</h4>
              <Link
                href="/dashboard/thalia/protools"
                style={{
                  fontSize: '0.875rem',
                  textDecoration: isHoveringProTools ? 'underline' : 'none',
                  cursor: 'pointer',
                  opacity: isHoveringProTools ? 1 : 0.8,
                  transition: 'opacity 0.2s ease',
                }}
                onMouseEnter={() => setIsHoveringProTools(true)}
                onMouseLeave={(e) => {
                  e.currentTarget.style.textDecoration = 'none';
                  setIsHoveringProTools(false);
                }}
              >
                Ver Todo
              </Link>
            </div>
            
            <div
              style={{
                flex: 1,
                overflowY: 'auto',
                paddingRight: '0.5rem',
                scrollbarWidth: 'thin',
                scrollbarColor: `${darkMode ? '#4A4A4A' : '#C4C4C4'} transparent`,
              }}
            >
              <ul style={{ listStyle: 'none', padding: 0 }}>
                {Object.keys(groupedHistory).sort((a, b) => b.localeCompare(a)).map(date => (
                  <li key={date} style={{ marginBottom: '1rem' }}>
                    <button
                      onClick={() => toggleDateDropdown(date)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        width: '100%',
                        padding: '0.6rem 0.75rem',
                        background: 'none',
                        border: 'none',
                        borderRadius: '0.5rem',
                        fontSize: '0.9rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                        color: textColor,
                        transition: 'background-color 0.2s ease',
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
                    >
                      <span>{date}</span>
                      <ArrowLeft
                        size={18}
                        style={{
                          transform: expandedDates[date] ? 'rotate(-90deg)' : 'rotate(0deg)',
                          transition: 'transform 0.2s ease',
                        }}
                      />
                    </button>
                    <AnimatePresence>
                      {expandedDates[date] && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.2 }}
                          style={{ overflow: 'hidden' }}
                        >
                          <ul style={{ listStyle: 'none', paddingLeft: '1.5rem', marginTop: '0.5rem' }}>
                            {groupedHistory[date].map(conv => (
                              <li key={conv.id} style={{ marginBottom: '0.5rem' }}>
                                <button
                                  onClick={() => handleLoadConversation(conv.id)}
                                  style={{
                                    display: 'block',
                                    width: '100%',
                                    textAlign: 'left',
                                    padding: '0.6rem 0.75rem',
                                    background: 'none',
                                    border: 'none',
                                    borderRadius: '0.5rem',
                                    fontSize: '0.875rem',
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    transition: 'background-color 0.2s ease',
                                  }}
                                  onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'; }}
                                  onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
                                >
                                  {conv.title}
                                </button>
                              </li>
                            ))}
                          </ul>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </li>
                ))}
                {historyConversations.length === 0 && (
                  <p style={{ fontSize: '0.875rem', color: darkMode ? '#A0A0A0' : '#6B7280' }}>
                    {t('No hay historial de chat.') || 'No chat history.'}
                  </p>
                )}
              </ul>
            </div>
          </div>
        </>
      )}
    </aside>
  );
};

export default ThaliaSidebar;