'use client';

import React, { useState, useEffect, useRef } from 'react';
import { 
  X, Sparkles, PanelRight, Minus, 
  AppWindow, Sidebar, Check, User2, 
  ArrowUp, Paperclip, Globe, Copy, StopCircle, RefreshCw
} from 'lucide-react';
import { AnimatePresence, motion, LayoutGroup } from 'framer-motion';
import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
// @ts-ignore - Ignoramos la falta de tipos para este estilo específico para evitar errores de compilación
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
import styles from '@/styles/modals/ActionModal.module.css'; 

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
  const [isVisible, setIsVisible] = useState(false);
  const [showViewMenu, setShowViewMenu] = useState(false);
  
  // Estados del Chat
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [abortController, setAbortController] = useState<AbortController | null>(null);
  
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Efecto de montaje y desmontaje
  useEffect(() => {
    if (isOpen) {
      setIsVisible(true);
      setTimeout(() => textareaRef.current?.focus(), 150);
    } else {
      const timer = setTimeout(() => setIsVisible(false), 300);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  // Auto-resize del Textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
    }
  }, [input]);

  // Auto-scroll inteligente
  useEffect(() => {
    if (scrollRef.current) {
      const { scrollHeight, clientHeight } = scrollRef.current;
      scrollRef.current.scrollTo({ top: scrollHeight - clientHeight, behavior: 'smooth' });
    }
  }, [messages, isLoading]);

  // --- LÓGICA DE ENVÍO Y STREAMING ---
  const handleSendMessage = async () => {
    if (!input.trim() || isLoading) return;

    const userMsgId = Date.now().toString();
    const userMsg: Message = { id: userMsgId, role: 'user', content: input };
    
    setMessages(prev => [...prev, userMsg]);
    setInput('');
    if(textareaRef.current) textareaRef.current.style.height = 'auto'; // Reset height
    setIsLoading(true);

    // Crear mensaje placeholder para el asistente
    const aiMsgId = (Date.now() + 1).toString();
    setMessages(prev => [...prev, { id: aiMsgId, role: 'assistant', content: '', isStreaming: true }]);

    const controller = new AbortController();
    setAbortController(controller);

    try {
      const response = await fetch('/api/workflows/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: userMsg.content, history: messages }),
        signal: controller.signal
      });

      if (!response.ok) throw new Error('Error API');
      if (!response.body) return;

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let accumulatedText = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        accumulatedText += chunk;

        // Actualizamos el último mensaje en tiempo real
        setMessages(prev => prev.map(msg => 
          msg.id === aiMsgId ? { ...msg, content: accumulatedText } : msg
        ));
      }

    } catch (error: any) {
      if (error.name !== 'AbortError') {
        console.error(error);
        setMessages(prev => prev.map(msg => 
          msg.id === aiMsgId ? { ...msg, content: msg.content + '\n\n*[Error de conexión]*', isStreaming: false } : msg
        ));
      }
    } finally {
      setIsLoading(false);
      setMessages(prev => prev.map(msg => 
        msg.id === aiMsgId ? { ...msg, isStreaming: false } : msg
      ));
      setAbortController(null);
    }
  };

  const stopGeneration = () => {
    if (abortController) {
      abortController.abort();
      setIsLoading(false);
      setAbortController(null);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  if (!isVisible && !isOpen) return null;

  return (
    <motion.div 
      className={`${styles.modalContainer} ${mode === 'sidebar' ? styles.sidebarMode : styles.floatingMode}`}
      initial={{ opacity: 0, scale: 0.95, y: 20 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95, y: 20 }}
      transition={{ type: "spring", damping: 25, stiffness: 300 }}
      // Importante: stopPropagation asegura que clicks dentro no cierren si hay overlay fuera
      onClick={(e) => e.stopPropagation()} 
    >
      
      {/* HEADER LIMPIO */}
      <header className={styles.header}>
        <div className={styles.headerTitleGroup}>
          <div className={styles.aiBadge}>
            <Sparkles size={14} className={styles.sparkleIcon} />
            <span>Beta</span>
          </div>
          <span className={styles.headerTitle}>Ciro Assistant</span>
        </div>
        
        <div className={styles.headerActions}>
          <div className={styles.viewToggleWrapper}>
            <button onClick={() => setShowViewMenu(!showViewMenu)} className={styles.iconBtn}>
              {mode === 'sidebar' ? <PanelRight size={18} /> : <AppWindow size={18} />}
            </button>
            <AnimatePresence>
               {showViewMenu && (
                 <motion.div 
                   initial={{opacity: 0, y: 10}} animate={{opacity: 1, y: 0}} exit={{opacity: 0}}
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
      </div>

      {/* INPUT AREA FLOTANTE */}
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
            placeholder="Pregúntame cualquier cosa..."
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