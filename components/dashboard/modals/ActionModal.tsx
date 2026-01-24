// components/dashboard/modals/ActionModal.tsx
// Versión refactorizada - Canvas ahora es una página separada

'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  X, Sparkles, Minus, User2, ArrowUp, Paperclip,
  Globe, Copy, StopCircle, Zap, Network, MessageSquare,
  PanelRight, AppWindow, ExternalLink
} from 'lucide-react';
import { AnimatePresence, motion, LayoutGroup } from 'framer-motion';
import { useRouter } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
// @ts-ignore
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';

import styles from '@/styles/modals/ActionModal.module.css';
import { useDarkMode } from '@/context/DarkModeContext';

// Componentes
import WorkflowListContainer from '@/components/dashboard/workflows/WorkflowListContainer';

// --- Interfaces ---
interface ActionModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'floating' | 'sidebar';
  setMode: (mode: 'floating' | 'sidebar') => void;
}

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isStreaming?: boolean;
}

type ViewMode = 'chat' | 'workflows';

export default function ActionModal({ isOpen, onClose, mode, setMode }: ActionModalProps) {
  const { darkMode } = useDarkMode();
  const router = useRouter();
  
  // Estado de vista (ya no incluye 'canvas')
  const [viewMode, setViewMode] = useState<ViewMode>('chat');
  const [showViewMenu, setShowViewMenu] = useState(false);
  
  // Estados del Chat
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (isOpen && viewMode === 'chat') {
      setTimeout(() => textareaRef.current?.focus(), 150);
    }
  }, [isOpen, viewMode]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
    }
  }, [input]);

  // Auto-scroll
  useEffect(() => {
    if (scrollRef.current && viewMode === 'chat') {
      const { scrollHeight, clientHeight } = scrollRef.current;
      scrollRef.current.scrollTo({ top: scrollHeight - clientHeight, behavior: 'smooth' });
    }
  }, [messages, isLoading, viewMode]);

  const handleViewModeChange = (newMode: ViewMode) => {
    setViewMode(newMode);
  };

  // 👇 NUEVO: Navegar al Canvas como página separada
  const handleOpenCanvas = () => {
    onClose(); // Cerrar el modal primero
    router.push('/dashboard/canvas');
  };

  const handleSendMessage = async () => { 
    if (!input.trim() || isLoading) return;
    
    const userMessage: Message = {
      id: `msg_${Date.now()}`,
      role: 'user',
      content: input.trim(),
    };
    
    setMessages(prev => [...prev, userMessage]);
    setInput('');
    setIsLoading(true);
    
    // Simular respuesta de IA (reemplazar con tu lógica real)
    setTimeout(() => {
      const aiMessage: Message = {
        id: `msg_${Date.now()}_ai`,
        role: 'assistant',
        content: 'Esta es una respuesta de ejemplo. Integra aquí tu API de IA.',
      };
      setMessages(prev => [...prev, aiMessage]);
      setIsLoading(false);
    }, 1500);
  };
  
  const stopGeneration = () => { 
    setIsLoading(false);
  };
  
  const handleKeyDown = (e: React.KeyboardEvent) => { 
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const containerClasses = `${styles.modalContainer} ${mode === 'sidebar' ? styles.sidebarMode : styles.floatingMode}`;

  return (
    <motion.div
      className={containerClasses}
      initial={{ opacity: 0, scale: 0.9, y: 20, filter: 'blur(10px)', transformOrigin: 'bottom right' }}
      animate={{
        opacity: 1, scale: 1, y: 0, filter: 'blur(0px)',
        transition: { type: "spring", damping: 25, stiffness: 350, mass: 0.8 }
      }}
      exit={{ opacity: 0, scale: 0.9, y: 20, filter: 'blur(10px)', transition: { duration: 0.2 } }}
      onClick={(e) => e.stopPropagation()}
    >
      
      {/* HEADER */}
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <div className={styles.headerTitleGroup}>
            <div className={styles.aiBadge}>
              <Sparkles size={14} className={styles.sparkleIcon} />
              <span>Beta</span>
            </div>
            <span className={styles.headerTitle}>
              {viewMode === 'workflows' ? 'Workflow Center' : 'Ciro Assistant'}
            </span>
          </div>
        </div>

        <div className={styles.headerActions}>
          {/* Botón de Workflows */}
          <button
            className={`${styles.iconBtn} ${viewMode === 'workflows' ? styles.activeTab : ''}`}
            title="Workflow Actions"
            onClick={() => handleViewModeChange(viewMode === 'workflows' ? 'chat' : 'workflows')}
          >
            <Zap size={18} className={viewMode === 'workflows' ? styles.filledIcon : ''} />
          </button>

          {/* 👇 MODIFICADO: Botón de Canvas - Ahora navega a la página */}
          <button
            className={styles.iconBtn}
            title="Open Canvas (Full Page)"
            onClick={handleOpenCanvas}
          >
            <Network size={18} />
            <ExternalLink size={10} style={{ 
              position: 'absolute', 
              bottom: '4px', 
              right: '4px',
              opacity: 0.7,
            }} />
          </button>

          {/* Toggle Vista (Floating/Sidebar) */}
          <div className={styles.viewToggleWrapper}>
            <button onClick={() => setShowViewMenu(!showViewMenu)} className={styles.iconBtn}>
              {mode === 'sidebar' ? <PanelRight size={18} /> : <AppWindow size={18} />}
            </button>
            <AnimatePresence>
              {showViewMenu && (
                <motion.div
                  initial={{opacity: 0, y: 10, scale: 0.95}} 
                  animate={{opacity: 1, y: 0, scale: 1}} 
                  exit={{opacity: 0, scale: 0.95}}
                  className={styles.viewDropdown}
                >
                  <button onClick={() => { setMode('sidebar'); setShowViewMenu(false)}} className={styles.dropdownItem}>
                    Sidebar
                  </button>
                  <button onClick={() => { setMode('floating'); setShowViewMenu(false)}} className={styles.dropdownItem}>
                    Flotante
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <button onClick={onClose} className={styles.iconBtn}>
            <Minus size={18} />
          </button>
        </div>
      </header>

      {/* ÁREA DE CONTENIDO */}
      <div className={styles.content} ref={scrollRef}>
        <AnimatePresence mode="wait">
          
          {/* MODO CHAT */}
          {viewMode === 'chat' && (
            <motion.div
              key="chat-view"
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              transition={{ duration: 0.2 }}
              className="flex flex-col min-h-full"
            >
              <LayoutGroup>
                {messages.length === 0 ? (
                  <HeroSection setInput={setInput} onOpenCanvas={handleOpenCanvas} />
                ) : (
                  <div className={styles.messageList}>
                    <AnimatePresence initial={false}>
                      {messages.map((msg) => (
                        <MessageItem key={msg.id} message={msg} />
                      ))}
                    </AnimatePresence>
                    <div style={{ height: 20 }} />
                  </div>
                )}
              </LayoutGroup>
            </motion.div>
          )}

          {/* MODO WORKFLOWS */}
          {viewMode === 'workflows' && (
            <motion.div
              key="workflows-view"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.2 }}
              className="h-full flex flex-col"
            >
              <WorkflowListContainer onBack={() => handleViewModeChange('chat')} />
            </motion.div>
          )}

        </AnimatePresence>
      </div>

      {/* INPUT AREA */}
      <div className={styles.inputWrapper}>
        {isLoading && (
          <motion.div 
            initial={{opacity:0, y: 10}} 
            animate={{opacity:1, y: 0}} 
            className={styles.stopContainer}
          >
            <button onClick={stopGeneration} className={styles.stopButton}>
              <StopCircle size={14} /> Detener generación
            </button>
          </motion.div>
        )}
        
        <div className={styles.inputGlassContainer}>
          <textarea
            ref={textareaRef}
            className={styles.textarea}
            placeholder={viewMode === 'workflows' ? "Filtrar workflows..." : "Pregúntame cualquier cosa..."}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            disabled={isLoading}
          />
          
          <div className={styles.inputFooter}>
            <div className={styles.inputTools}>
              <button className={styles.toolBtn}><Paperclip size={16} /></button>
              <button className={styles.toolBtn}><Globe size={16} /></button>
            </div>
            <button
              onClick={handleSendMessage}
              disabled={!input.trim() || isLoading}
              className={`${styles.sendBtn} ${input.trim() ? styles.active : ''}`}
            >
              <ArrowUp size={18} />
            </button>
          </div>
        </div>
        <div className={styles.footerNote}>AI can make mistakes. Check important info.</div>
      </div>
    </motion.div>
  );
}

// --- SUBCOMPONENTES ---

function HeroSection({ setInput, onOpenCanvas }: { setInput: (s: string) => void; onOpenCanvas: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }} 
      animate={{ opacity: 1, y: 0 }}
      className={styles.hero}
    >
      <div className={styles.heroIcon}><Sparkles size={32} /></div>
      <h3>¿Cómo puedo ayudarte hoy?</h3>
      <div className={styles.suggestions}>
        <SuggestionCard label="Crear workflow automático" onClick={() => setInput("Crea un workflow que...")} />
        <SuggestionCard label="Analizar mis integraciones" onClick={() => setInput("Analiza mis integraciones conectadas")} />
        <SuggestionCard label="Abrir Canvas visual" onClick={onOpenCanvas} icon={<Network size={14} />} />
      </div>
    </motion.div>
  );
}

function SuggestionCard({ label, onClick, icon }: { label: string; onClick: () => void; icon?: React.ReactNode }) {
  return (
    <button className={styles.suggestionCard} onClick={onClick}>
      {icon && <span style={{ marginRight: '6px' }}>{icon}</span>}
      <span>{label}</span>
      <ArrowUp size={14} className={styles.suggestionArrow}/>
    </button>
  )
}

function MessageItem({ message }: { message: Message }) {
  const isUser = message.role === 'user';
  
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 10, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      className={`${styles.messageRow} ${isUser ? styles.userRow : styles.aiRow}`}
    >
      <div className={styles.avatar}>
        {isUser ? <User2 size={18} /> : <Sparkles size={18} />}
      </div>
      
      <div className={styles.bubble}>
        {isUser ? (
          <p>{message.content}</p>
        ) : (
          <div className={styles.markdownContainer}>
            <ReactMarkdown
              components={{
                code({node, inline, className, children, ...props}: any) {
                  const match = /language-(\w+)/.exec(className || '');
                  return !inline && match ? (
                    <div className={styles.codeBlock}>
                      <div className={styles.codeHeader}>
                        <span>{match[1]}</span>
                        <button className={styles.copyBtn} onClick={() => navigator.clipboard.writeText(String(children))}>
                          <Copy size={12} /> Copiar
                        </button>
                      </div>
                      <SyntaxHighlighter style={vscDarkPlus} language={match[1]} PreTag="div" {...props}>
                        {String(children).replace(/\n$/, '')}
                      </SyntaxHighlighter>
                    </div>
                  ) : (
                    <code className={styles.inlineCode} {...props}>{children}</code>
                  )
                }
              }}
            >
              {message.content || "..."}
            </ReactMarkdown>
            {message.isStreaming && <span className={styles.blinkingCursor} />}
          </div>
        )}
      </div>
    </motion.div>
  );
}