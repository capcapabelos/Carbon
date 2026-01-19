// components/dashboard/modals/ActionModal.tsx

'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  X, Sparkles, Minus, User2, ArrowUp, Paperclip,
  Globe, Copy, StopCircle, Zap, Network, MessageSquare,
  PanelRight, AppWindow
} from 'lucide-react';
import { AnimatePresence, motion, LayoutGroup } from 'framer-motion';
import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
// @ts-ignore
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';

import styles from '@/styles/modals/ActionModal.module.css';
import { useDarkMode } from '@/context/DarkModeContext';

// Componentes
import WorkflowListContainer from '@/components/dashboard/workflows/WorkflowListContainer';
import CanvasBody from '@/components/dashboard/canvas/body/CanvasBody';

// --- Interfaces ---
interface ActionModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'floating' | 'sidebar';
  setMode: (mode: 'floating' | 'sidebar') => void;
  setIsCanvasMode?: (isCanvas: boolean) => void;
}

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isStreaming?: boolean;
}

type ViewMode = 'chat' | 'workflows' | 'canvas';

export default function ActionModal({ isOpen, onClose, mode, setMode, setIsCanvasMode }: ActionModalProps) {
  const { darkMode } = useDarkMode();
  
  // Estado de vista
  const [viewMode, setViewMode] = useState<ViewMode>('chat');
  const [showViewMenu, setShowViewMenu] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  
  // Estados del Chat
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Activar fullscreen cuando entramos en canvas
  useEffect(() => {
    if (viewMode === 'canvas') {
      setIsFullscreen(true);
    }
  }, [viewMode]);

  // Notificar al Layout cuando cambia el modo Canvas
  useEffect(() => {
    if (setIsCanvasMode) {
      setIsCanvasMode(viewMode === 'canvas');
    }
  }, [viewMode, setIsCanvasMode]);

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

  // Auto-scroll solo en modo chat
  useEffect(() => {
    if (scrollRef.current && viewMode === 'chat') {
      const { scrollHeight, clientHeight } = scrollRef.current;
      scrollRef.current.scrollTo({ top: scrollHeight - clientHeight, behavior: 'smooth' });
    }
  }, [messages, isLoading, viewMode]);

  const handleViewModeChange = (newMode: ViewMode) => {
    setViewMode(newMode);
    // Si salimos de canvas y no estamos en fullscreen forzado, podemos salir
    if (newMode !== 'canvas' && !isFullscreen) {
      // mantener el estado actual
    }
  };

  const handleSendMessage = async () => { 
    // Tu lógica de chat aquí
  };
  
  const stopGeneration = () => { 
    // Tu lógica aquí
  };
  
  const handleKeyDown = (e: React.KeyboardEvent) => { 
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  // Contenedor principal con clases condicionales
  const containerClasses = isFullscreen 
    ? `${styles.fullscreenContainer} ${darkMode ? styles.dark : styles.light}`
    : `${styles.modalContainer} ${mode === 'sidebar' ? styles.sidebarMode : styles.floatingMode}`;

  return (
    <motion.div
      className={containerClasses}
      initial={isFullscreen ? 
        { opacity: 0 } : 
        { opacity: 0, scale: 0.9, y: 20, filter: 'blur(10px)', transformOrigin: 'bottom right' }
      }
      animate={isFullscreen ?
        { opacity: 1 } :
        {
          opacity: 1, scale: 1, y: 0, filter: 'blur(0px)',
          transition: { type: "spring", damping: 25, stiffness: 350, mass: 0.8 }
        }
      }
      exit={isFullscreen ?
        { opacity: 0 } :
        { opacity: 0, scale: 0.9, y: 20, filter: 'blur(10px)', transition: { duration: 0.2 } }
      }
      onClick={(e) => e.stopPropagation()}
    >
      
      {/* HEADER */}
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          {isFullscreen ? (
            <>
              <div className={styles.logo}>S</div>
              <div className={styles.aiBadge}>
                <Sparkles size={14} />
                <span>Beta</span>
              </div>
            </>
          ) : (
            <div className={styles.headerTitleGroup}>
              <div className={styles.aiBadge}>
                <Sparkles size={14} className={styles.sparkleIcon} />
                <span>Beta</span>
              </div>
              <span className={styles.headerTitle}>
                {viewMode === 'workflows' ? 'Workflow Center' : 'Ciro Assistant'}
              </span>
            </div>
          )}
        </div>
        
        {/* Tabs de Modo - Solo en fullscreen */}
        {isFullscreen && (
          <div className={styles.modeTabs}>
            <button
              className={`${styles.modeTab} ${viewMode === 'chat' ? styles.active : ''}`}
              onClick={() => handleViewModeChange('chat')}
            >
              <MessageSquare size={18} />
              <span>Chat</span>
            </button>
            <button
              className={`${styles.modeTab} ${viewMode === 'workflows' ? styles.active : ''}`}
              onClick={() => handleViewModeChange('workflows')}
            >
              <Zap size={18} />
              <span>Workflows</span>
            </button>
            <button
              className={`${styles.modeTab} ${viewMode === 'canvas' ? styles.active : ''}`}
              onClick={() => handleViewModeChange('canvas')}
            >
              <Network size={18} />
              <span>Canvas</span>
            </button>
          </div>
        )}

        <div className={styles.headerActions}>
          {/* Botones de navegación - Solo cuando NO está en fullscreen */}
          {!isFullscreen && (
            <>
              <button
                className={`${styles.iconBtn} ${viewMode === 'workflows' ? 'text-[var(--primary)] bg-[var(--primary)]/10' : ''}`}
                title="Workflow Actions"
                onClick={() => handleViewModeChange('workflows')}
              >
                <Zap size={18} className={viewMode === 'workflows' ? "fill-current" : ""} />
              </button>

              <button
                className={`${styles.iconBtn} ${viewMode === 'canvas' ? 'text-[var(--primary)] bg-[var(--primary)]/10' : ''}`}
                title="Canvas Mode"
                onClick={() => handleViewModeChange('canvas')}
              >
                <Network size={18} className={viewMode === 'canvas' ? "fill-current" : ""} />
              </button>

              {/* Toggle Vista (Floating/Sidebar) - Solo en chat y workflows */}
              {(viewMode === 'chat' || viewMode === 'workflows') && (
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
              )}
            </>
          )}

          <button onClick={onClose} className={styles.iconBtn}>
            <Minus size={18} />
          </button>
        </div>
      </header>

      {/* ÁREA DE CONTENIDO */}
      <div className={styles.content} ref={viewMode !== 'canvas' ? scrollRef : undefined}>
        <AnimatePresence mode="wait">
          
          {/* MODO CHAT */}
          {viewMode === 'chat' && (
            <motion.div
              key="chat-view"
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              transition={{ duration: 0.2 }}
              className={isFullscreen ? styles.chatView : "flex flex-col min-h-full"}
            >
              <LayoutGroup>
                {messages.length === 0 ? (
                  <HeroSection setInput={setInput} />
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
              className={isFullscreen ? styles.workflowsView : "h-full flex flex-col"}
            >
              <WorkflowListContainer onBack={() => handleViewModeChange('chat')} />
            </motion.div>
          )}

          {/* MODO CANVAS */}
          {viewMode === 'canvas' && (
            <motion.div
              key="canvas-view"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className={styles.canvasView}
            >
              <CanvasBody darkMode={darkMode} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* INPUT AREA - Solo visible en modos chat y workflows */}
      {viewMode !== 'canvas' && (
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
      )}
    </motion.div>
  );
}

// --- SUBCOMPONENTES ---

function HeroSection({ setInput }: { setInput: (s: string) => void }) {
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
        <SuggestionCard label="Optimizar procesos" onClick={() => setInput("¿Cómo puedo optimizar mis procesos?")} />
      </div>
    </motion.div>
  );
}

function SuggestionCard({ label, onClick }: { label: string, onClick: () => void }) {
  return (
    <button className={styles.suggestionCard} onClick={onClick}>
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