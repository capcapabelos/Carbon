'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  X, Sparkles, PanelRight, Minus,
  AppWindow, User2, ArrowUp, Paperclip,
  Globe, Copy, StopCircle, Zap
} from 'lucide-react';
import { AnimatePresence, motion, LayoutGroup } from 'framer-motion';
import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
// @ts-ignore
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
import styles from '@/styles/modals/ActionModal.module.css';

// --- IMPORT DEL NUEVO COMPONENTE ---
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

export default function ActionModal({ isOpen, onClose, mode, setMode }: ActionModalProps) {
  const [showViewMenu, setShowViewMenu] = useState(false);
  
  // Controla si estamos en la vista de "Acciones Rápidas" (Zap)
  const [isZapMode, setIsZapMode] = useState(false);

  // Estados del Chat
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => textareaRef.current?.focus(), 150);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) setIsZapMode(false);
  }, [isOpen]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
    }
  }, [input]);

  // Scroll automático solo si NO estamos en modo Zap
  useEffect(() => {
    if (scrollRef.current && !isZapMode) {
      const { scrollHeight, clientHeight } = scrollRef.current;
      scrollRef.current.scrollTo({ top: scrollHeight - clientHeight, behavior: 'smooth' });
    }
  }, [messages, isLoading, isZapMode]);

  const handleSendMessage = async () => { /* Lógica de chat aquí... */ };
  const stopGeneration = () => { /* Lógica de stop aquí... */ };
  const handleKeyDown = (e: React.KeyboardEvent) => { /* Lógica de enter aquí... */ };

  // --- LÓGICA DEL RAYITO ---
  const handleZapClick = () => {
    if (mode === 'floating') {
        setMode('sidebar'); // Expandimos para mejor vista
    }
    setIsZapMode(true);
  };

  return (
    <motion.div
      className={`${styles.modalContainer} ${mode === 'sidebar' ? styles.sidebarMode : styles.floatingMode}`}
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
        <div className={styles.headerTitleGroup}>
          <div className={styles.aiBadge}>
            <Sparkles size={14} className={styles.sparkleIcon} />
            <span>Beta</span>
          </div>
          <span className={styles.headerTitle}>
            {isZapMode ? 'Workflow Center' : 'Ciro Assistant'}
          </span>
        </div>
        
        <div className={styles.headerActions}>
           {/* BOTÓN ZAP CON LÓGICA DE COLOR ACTIVO */}
           <button
             className={`${styles.iconBtn} ${isZapMode ? 'text-[var(--primary)] bg-[var(--primary)]/10' : ''}`}
             title="Workflow Actions"
             onClick={handleZapClick}
           >
            <Zap size={18} className={isZapMode ? "fill-current" : ""} />
          </button>

          <div className={styles.viewToggleWrapper}>
            <button onClick={() => setShowViewMenu(!showViewMenu)} className={styles.iconBtn}>
              {mode === 'sidebar' ? <PanelRight size={18} /> : <AppWindow size={18} />}
            </button>
            <AnimatePresence>
               {showViewMenu && (
                 <motion.div
                   initial={{opacity: 0, y: 10, scale: 0.95}} animate={{opacity: 1, y: 0, scale: 1}} exit={{opacity: 0, scale: 0.95}}
                   className={styles.viewDropdown}
                 >
                   <button onClick={() => { setMode('sidebar'); setShowViewMenu(false)}} className={styles.dropdownItem}>Sidebar</button>
                   <button onClick={() => { setMode('floating'); setShowViewMenu(false)}} className={styles.dropdownItem}>Flotante</button>
                 </motion.div>
               )}
            </AnimatePresence>
          </div>
          <button onClick={onClose} className={styles.iconBtn}><Minus size={18} /></button>
        </div>
      </header>

      {/* ÁREA DE CONTENIDO */}
      <div className={styles.content} ref={scrollRef}>
        <AnimatePresence mode="wait">
            
            {/* VISTA 1: MODO ZAP (IMPORTADO) */}
            {isZapMode ? (
                <motion.div
                    key="zap-view"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    transition={{ duration: 0.2 }}
                    className="h-full flex flex-col"
                >
                    <WorkflowListContainer onBack={() => setIsZapMode(false)} />
                </motion.div>
            ) : (
            
            /* VISTA 2: CHAT NORMAL */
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
        </AnimatePresence>
      </div>

      {/* INPUT AREA */}
      <div className={styles.inputWrapper}>
        {isLoading && (
          <motion.div initial={{opacity:0, y: 10}} animate={{opacity:1, y: 0}} className={styles.stopContainer}>
            <button onClick={stopGeneration} className={styles.stopButton}>
              <StopCircle size={14} /> Detener generación
            </button>
          </motion.div>
        )}
        
        <div className={styles.inputGlassContainer}>
          <textarea
            ref={textareaRef}
            className={styles.textarea}
            placeholder={isZapMode ? "Filtrar workflows..." : "Pregúntame cualquier cosa..."}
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

// --- SUBCOMPONENTES DE AYUDA (Hero, MessageItem) ---

function HeroSection({ setInput }: { setInput: (s: string) => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
      className={styles.hero}
    >
      <div className={styles.heroIcon}><Sparkles size={32} /></div>
      <h3>¿Cómo puedo ayudarte hoy?</h3>
      <div className={styles.suggestions}>
        <SuggestionCard label="Resumir este documento" onClick={() => setInput("Resume este documento clave por clave.")} />
        <SuggestionCard label="Generar código React" onClick={() => setInput("Crea un componente de React para...")} />
        <SuggestionCard label="Analizar datos" onClick={() => setInput("Analiza los datos mostrados en la tabla.")} />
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