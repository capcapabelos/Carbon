"use client";

import { useState, useRef, useCallback } from "react";
import {
  Send,
  Plus,
  Mic,
  XCircle,
  Square,
  Upload,
  AlertCircle,
  X // Importamos la X para el botón de cerrar
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useDarkMode } from "@/context/DarkModeContext";
import styles from "@/styles/components/CiroBar.module.css";
import { useUser } from "@clerk/nextjs";
import { useGooglePicker } from "@/hooks/useGooglePicker";
import { useDroppable } from "@dnd-kit/core"; 

// Importamos la carta
import WorkflowCard from "@/components/dashboard/workflows/WorkflowCard"; 

// ============================================================================
// Tipos y Helpers
// ============================================================================
declare global {
  interface Window {
    webkitSpeechRecognition: any;
  }
  interface SpeechRecognitionEvent extends Event {
    results: SpeechRecognitionResultList;
    resultIndex: number;
  }
  interface SpeechRecognitionErrorEvent extends Event {
    error: string;
  }
  // Google types omitidos para brevedad, se mantienen igual...
  const google: any;
}

interface CiroBarProps {
  loading: boolean;
  streamingAssistantText: string | null;
  regeneratingMessage: { id: number; content: string } | null;
  isInputCentered: boolean;
  hasSentFirstMessage: boolean;
  isMobile: boolean;
  t: (key: string) => string;
  onSendMessage: (prompt: string, files: File[]) => void;
  onCancelResponse: () => void;
  droppedWorkflow?: any | null;
  onExecuteWorkflow?: (workflow: any) => void;
  onClearWorkflow?: () => void;
}

const getLogoSrc = (mimeType: string, fileName: string): string | null => {
  const type = mimeType.toLowerCase();
  const extension = fileName.slice(((fileName.lastIndexOf(".") - 1) >>> 0) + 2).toLowerCase();
  if (type.includes('pdf')) return '/logos/pdf.png';
  if (type.includes('spreadsheet') || extension.includes('xls')) return '/logos/excel.png';
  if (type.includes('docx') || extension === 'docx') return '/logos/docx.png';
  if (type.includes('word') || extension === 'doc') return '/logos/word.png';
  if (type.includes('txt') || extension === 'txt') return '/logos/txt.png';
  if (extension === 'png' || type === 'image/png') return '/logos/png.png';
  if (type.startsWith('image/')) return null;
  return '/logos/file.png';
};

// ============================================================================
// COMPONENTE PRINCIPAL
// ============================================================================
export default function CiroBar({
  loading,
  streamingAssistantText,
  regeneratingMessage,
  isInputCentered,
  isMobile,
  t,
  onSendMessage,
  onCancelResponse,
  droppedWorkflow,     
  onExecuteWorkflow,   
  onClearWorkflow       
}: CiroBarProps) {
  const { darkMode } = useDarkMode();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any | null>(null);
  const { user } = useUser();
  // Hooks omitidos para brevedad
  
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [attachedFilePreviews, setAttachedFilePreviews] = useState<string[]>([]);
  const [showAttachModal, setShowAttachModal] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // 🟢 HOOK DE DROP
  const { setNodeRef, isOver } = useDroppable({
    id: 'ciro-drop-zone',
  });

  const isDragConflict = isOver && droppedWorkflow;
  const isDragAccept = isOver && !droppedWorkflow;

  const cx = (...classes: (string | undefined | null | false)[]) => classes.filter(Boolean).join(" ");

  // ... (Lógica de processFiles, onFileChange igual que antes)
  const processFiles = useCallback((incomingFiles: File[]) => {
    let newFiles = [...attachedFiles];
    let newPreviews = [...attachedFilePreviews];
    const remainingSlots = 3 - newFiles.length;
    if (remainingSlots <= 0) return; // Simple return
    const filesToProcess = incomingFiles.slice(0, remainingSlots);
    for (const file of filesToProcess) {
      newFiles.push(file);
      if (file.type.startsWith("image/") && getLogoSrc(file.type, file.name) === null) {
        const reader = new FileReader();
        reader.onloadend = () => setAttachedFilePreviews(prev => [...prev, reader.result as string]);
        reader.readAsDataURL(file);
      } else {
        const logoSrc = getLogoSrc(file.type, file.name);
        newPreviews.push(logoSrc || '/logos/file.png');
      }
    }
    setAttachedFiles(newFiles);
    if (newPreviews.length > attachedFilePreviews.length) setAttachedFilePreviews(newPreviews);
  }, [attachedFiles, attachedFilePreviews]);

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    processFiles(files);
    e.target.value = ""; 
  };

  const handleDragEnter = (e: React.DragEvent) => { 
    e.preventDefault(); e.stopPropagation(); 
    if (!loading && !streamingAssistantText) setIsDraggingFile(true); 
  };
  const handleDragLeave = (e: React.DragEvent) => { 
    e.preventDefault(); e.stopPropagation(); 
    if (e.currentTarget.contains(e.relatedTarget as Node)) return; 
    setIsDraggingFile(false); 
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation();
    setIsDraggingFile(false);
    if (droppedWorkflow) return; 
    if (loading || streamingAssistantText) return;
    const files = Array.from(e.dataTransfer.files);
    if (files && files.length > 0) processFiles(files);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (droppedWorkflow) {
        if (onExecuteWorkflow) onExecuteWorkflow(droppedWorkflow);
        return;
    }
    const value = inputRef.current?.value.trim() || "";
    if (!value && attachedFiles.length === 0) return;
    onSendMessage(value, attachedFiles);
    if (inputRef.current) { inputRef.current.value = ""; inputRef.current.style.height = "auto"; }
    setAttachedFiles([]); setAttachedFilePreviews([]); setInputValue("");
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!loading && !streamingAssistantText && !regeneratingMessage) handleFormSubmit({ preventDefault: () => {} } as React.FormEvent);
    }
  };

  const removeFile = (index: number) => {
    setAttachedFiles((prev) => prev.filter((_, i) => i !== index));
    setAttachedFilePreviews((prev) => prev.filter((_, i) => i !== index));
  };

  const handleMicClick = () => isRecording ? setIsRecording(false) : setIsRecording(true); // Simplificado para ejemplo

  const showSendButton = inputValue.trim().length > 0 || attachedFiles.length > 0; 
  const showPauseButton = loading || streamingAssistantText !== null || regeneratingMessage;
  const hasContent = attachedFiles.length > 0;

  return (
    <motion.div
      className={styles.container}
      initial={{ y: 0 }}
      animate={{ y: isInputCentered ? (isMobile ? -250 : -200) : 0 }}
      transition={{ type: "spring", stiffness: 100, damping: 20 }}
    >
      <motion.form
        ref={setNodeRef}
        onSubmit={handleFormSubmit}
        className={cx(
          styles.form,
          darkMode && styles.dark,
          isMobile && styles.mobileForm,
          isDragAccept && styles.dragAccept,
          isDragConflict && styles.dragError,
          droppedWorkflow && styles.docked // Clase clave
        )}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        
        // Animamos el ancho y el padding
        animate={{
            width: droppedWorkflow ? 'auto' : (isMobile ? '95%' : '60%'), 
            maxWidth: droppedWorkflow ? '95%' : '800px',
            borderRadius: droppedWorkflow ? '24px' : '2rem',
            padding: droppedWorkflow ? '0' : '0.25rem', // Sin padding interno si hay workflow
        }}
        transition={{ type: "spring", stiffness: 300, damping: 25 }}
      >
        <AnimatePresence>
          {isOver && (
            <motion.div 
                className={cx(styles.dragOverlay, darkMode && styles.dark, isDragConflict && styles.dragOverlayError)} 
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            >
              <div className={styles.dragIconWrapper}>
                  {isDragConflict ? <AlertCircle size={28} /> : <Upload size={28} strokeWidth={2.5} />}
              </div>
              <span className={styles.dragText}>
                  {isDragConflict ? t("Solo se permite un workflow") : t("Soltar para acoplar")}
              </span>
            </motion.div>
          )}
        </AnimatePresence>

        <input type="file" ref={fileInputRef} onChange={onFileChange} style={{ display: "none" }} multiple />
        
        {/* ========================================================
            CONTENIDO PRINCIPAL (Switchea entre Workflow y Chat)
           ======================================================== */}
        <AnimatePresence mode="wait">
            
            {/* MODO WORKFLOW DOCKED */}
            {droppedWorkflow ? (
                <motion.div
                    key="workflow-dock"
                    initial={{ opacity: 0, scale: 0.9, y: 10 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.9, y: 10 }}
                    transition={{ type: "spring", stiffness: 400, damping: 30 }}
                    className={styles.dockWrapper}
                >
                    {/* Botón Flotante para Desacoplar (Cerrar) */}
                    <button 
                        type="button" 
                        onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if(onClearWorkflow) onClearWorkflow();
                        }}
                        className={cx(styles.undockButton, darkMode && styles.dark)}
                        title="Desacoplar estrategia"
                    >
                        <X size={16} strokeWidth={3} />
                    </button>

                    {/* La Carta */}
                    <WorkflowCard 
                        workflow={droppedWorkflow}
                        isExpanded={false}
                        isExiting={false}
                        processingId={null}
                        isDocked={true} // 👈 Importante: Activa modo ejecución
                        onToggleExpand={() => {}} 
                        onOpenDetails={() => {}}
                        onDiscard={() => {}}
                        onConfigure={() => {}}
                        onExecute={(e) => {
                            e.preventDefault(); // Prevenimos submit doble
                            if(onExecuteWorkflow) onExecuteWorkflow(droppedWorkflow);
                        }}
                    />
                </motion.div>
            ) : (
                
                /* MODO CHAT NORMAL */
                <motion.div 
                    key="input-mode" 
                    initial={{ opacity: 0 }} 
                    animate={{ opacity: 1 }} 
                    exit={{ opacity: 0 }} 
                    className={styles.chatModeWrapper}
                >
                      <AnimatePresence>
                        {hasContent && (
                          <motion.div className={styles.filesContainer} initial={{ height: 0 }} animate={{ height: "auto" }} exit={{ height: 0 }}>
                            {attachedFiles.map((file, index) => (
                                <div key={index} className={styles.previewItem}>{file.name}
                                    <button type="button" onClick={() => removeFile(index)}><XCircle size={14} /></button>
                                </div>
                            ))}
                          </motion.div>
                        )}
                      </AnimatePresence>

                      <div className={styles.actionArea}>
                        <button type="button" onClick={() => setShowAttachModal(!showAttachModal)} className={cx(styles.attachButton, darkMode && styles.dark)}>
                          <Plus size={22} />
                        </button>
                        <div className={styles.inputWrapper}>
                          {inputValue.trim().length === 0 && !isRecording && !hasContent && (
                            <span className={cx(styles.placeholder, darkMode && styles.dark)}>{t("Pregunta a Echo")}</span>
                          )}
                          <textarea
                            ref={inputRef}
                            disabled={loading || !!regeneratingMessage || isTranscribing}
                            rows={1}
                            className={cx(styles.textarea, darkMode && styles.dark)}
                            onInput={(e) => {
                              const target = e.target as HTMLTextAreaElement;
                              setInputValue(target.value);
                              target.style.height = "auto";
                              target.style.height = `${target.scrollHeight}px`;
                            }}
                            onKeyDown={handleKeyDown}
                          />
                        </div>
                    </div>
                </motion.div>
            )}
        </AnimatePresence>

        {/* ========================================================
            BOTONES DE ACCIÓN (SOLO EN MODO CHAT)
           ======================================================== */}
        {!droppedWorkflow && (
            <div style={{ paddingRight: '0.5rem', paddingBottom: '0.2rem', display: 'flex', alignItems: 'flex-end', height: '100%' }}>
                <AnimatePresence mode="wait">
                  {showPauseButton ? (
                    <motion.button key="pause" onClick={onCancelResponse} className={cx(styles.actionButton, styles.primaryButton)}>
                      <Square size={20} fill="white" strokeWidth={0} />
                    </motion.button>
                  ) : isRecording ? (
                    <motion.button key="stop" onClick={handleMicClick} className={cx(styles.actionButton, styles.primaryButton)}>
                      <Square size={20} fill="white" strokeWidth={0} />
                    </motion.button>
                  ) : showSendButton ? (
                    <motion.button key="send" type="submit" className={cx(styles.actionButton, styles.primaryButton)}>
                      <Send size={20} />
                    </motion.button>
                  ) : (
                    <motion.button key="mic" onClick={handleMicClick} className={cx(styles.actionButton, styles.secondaryButton, darkMode && styles.dark)}>
                      <Mic size={22} />
                    </motion.button>
                  )}
                </AnimatePresence>
            </div>
        )}
      </motion.form>
      {showAttachModal && ( <div/> )} 
    </motion.div>
  );
}