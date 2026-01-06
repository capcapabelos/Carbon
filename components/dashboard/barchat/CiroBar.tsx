"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import {
  Send,
  Plus,
  Mic,
  XCircle,
  Square,
  Upload,
  AlertCircle,
  X,
  Settings // Icono para indicar configuración
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useDarkMode } from "@/context/DarkModeContext";
import styles from "@/styles/components/CiroBar.module.css";
import { useUser } from "@clerk/nextjs";
import { useDroppable, useDndMonitor } from "@dnd-kit/core"; // 👈 Importamos useDndMonitor
import { toast } from "sonner"; // 👈 Importamos sonner

// Importamos la carta
import WorkflowCard from "@/components/dashboard/workflows/WorkflowCard";

// ... (Tipos y Helpers se mantienen igual) ...
// (Omitidos para brevedad, mantener tu código original aquí)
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
   // ... (mantener tu lógica original)
   const type = mimeType.toLowerCase();
   if (type.includes('pdf')) return '/logos/pdf.png';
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
  // ... (Hooks de usuario y estado omitidos, mantener igual)
  const { user } = useUser();
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [attachedFilePreviews, setAttachedFilePreviews] = useState<string[]>([]);
  const [showAttachModal, setShowAttachModal] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // 🟢 ESTADO PARA RASTREAR QUÉ WORKFLOW SE ESTÁ ARRASTRANDO
  const [draggedWorkflow, setDraggedWorkflow] = useState<any | null>(null);

  // 🟢 MONITOR DND KIT: Intercepta eventos globales de arrastre
  useDndMonitor({
    onDragStart(event) {
      if (event.active.data.current) {
        setDraggedWorkflow(event.active.data.current);
      }
    },
    onDragEnd(event) {
      const isOverCiroBar = event.over?.id === 'ciro-drop-zone';
      const isNeedsConfig = event.active.data.current?.status === 'needs_configuration';

      // Si soltaron sobre la barra Y necesita configuración -> Notificación
      if (isOverCiroBar && isNeedsConfig) {
        toast.warning("Configuración incompleta", {
          description: "Debes configurar el workflow antes de poder ejecutarlo.",
          icon: <Settings className="text-amber-500" size={18} />,
          duration: 4000,
        });
      }
      setDraggedWorkflow(null);
    },
    onDragCancel() {
      setDraggedWorkflow(null);
    }
  });

  // 🟢 EFECTO DE REBOTE (BOUNCE): Seguridad por si el contexto padre permite el drop
  useEffect(() => {
    if (droppedWorkflow && droppedWorkflow.status === 'needs_configuration') {
        // Si entra un workflow sin configurar, lo limpiamos inmediatamente
        if (onClearWorkflow) onClearWorkflow();
    }
  }, [droppedWorkflow, onClearWorkflow]);

  // 🟢 HOOK DE DROP
  const { setNodeRef, isOver } = useDroppable({
    id: 'ciro-drop-zone',
    // Opcional: data para que el padre sepa quién somos
    data: { accept: ['workflow'] } 
  });

  // Lógica de validación visual
  const isConfigError = isOver && draggedWorkflow?.status === 'needs_configuration';
  const isDragConflict = isOver && droppedWorkflow; // Ya hay uno y traen otro
  const isDragAccept = isOver && !droppedWorkflow && !isConfigError;

  const cx = (...classes: (string | undefined | null | false)[]) => classes.filter(Boolean).join(" ");

  // ... (Manejadores de archivos: processFiles, onFileChange, drag nativo handleDragEnter... mantener igual)
  const processFiles = useCallback((incomingFiles: File[]) => {
      // (Tu lógica original)
      setAttachedFiles(prev => [...prev, ...incomingFiles]); // Simplificado para demo
  }, []);
  
  const onFileChange = (e: any) => processFiles(Array.from(e.target.files));
  const handleDragEnter = (e: any) => { e.preventDefault(); setIsDraggingFile(true); };
  const handleDragLeave = (e: any) => { e.preventDefault(); setIsDraggingFile(false); };
  const handleDrop = (e: any) => { 
      e.preventDefault(); setIsDraggingFile(false); 
      if(e.dataTransfer.files) processFiles(Array.from(e.dataTransfer.files));
  };
  const handleFormSubmit = (e: any) => {
      e.preventDefault();
      if(droppedWorkflow) { onExecuteWorkflow?.(droppedWorkflow); return; }
      onSendMessage(inputRef.current?.value || "", attachedFiles);
  };
  const handleKeyDown = (e: any) => { if(e.key === 'Enter' && !e.shiftKey) handleFormSubmit(e); };
  const removeFile = (i: number) => {}; // Tu lógica
  const handleMicClick = () => {}; // Tu lógica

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
          // Clases condicionales para feedback visual
          isDragAccept && styles.dragAccept,
          (isDragConflict || isConfigError) && styles.dragError, // Error si hay conflicto O falta config
          droppedWorkflow && styles.docked
        )}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
       
        animate={{
            width: droppedWorkflow ? 'auto' : (isMobile ? '95%' : '60%'),
            maxWidth: droppedWorkflow ? '95%' : '800px',
            borderRadius: droppedWorkflow ? '24px' : '2rem',
            padding: droppedWorkflow ? '0' : '0.25rem',
        }}
        transition={{ type: "spring", stiffness: 300, damping: 25 }}
      >
        <AnimatePresence>
          {isOver && (
            <motion.div
                className={cx(
                    styles.dragOverlay, 
                    darkMode && styles.dark, 
                    (isDragConflict || isConfigError) && styles.dragOverlayError // Estilo de error
                )}
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            >
              <div className={styles.dragIconWrapper}>
                  {/* Iconografía dinámica según el error */}
                  {isDragConflict ? (
                      <AlertCircle size={28} />
                  ) : isConfigError ? (
                      <Settings size={28} /> // Icono de configuración si ese es el error
                  ) : (
                      <Upload size={28} strokeWidth={2.5} />
                  )}
              </div>
              <span className={styles.dragText}>
                  {isDragConflict 
                    ? t("Solo se permite un workflow") 
                    : isConfigError 
                        ? t("Requiere configuración previa") 
                        : t("Soltar para acoplar")
                  }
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
                    <button
                        type="button"
                        onClick={(e) => {
                            e.preventDefault(); e.stopPropagation();
                            if(onClearWorkflow) onClearWorkflow();
                        }}
                        className={cx(styles.undockButton, darkMode && styles.dark)}
                        title="Desacoplar estrategia"
                    >
                        <X size={16} strokeWidth={3} />
                    </button>

                    <WorkflowCard
                        workflow={droppedWorkflow}
                        isExpanded={false}
                        isExiting={false}
                        processingId={null}
                        isDocked={true}
                        onToggleExpand={() => {}}
                        onOpenDetails={() => {}}
                        onDiscard={() => {}}
                        onConfigure={() => {}}
                        onExecute={(e) => {
                            e.preventDefault();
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
                   {/* ... (Contenido del chat input, mantener igual) ... */}
                   {/* Se incluye solo la estructura básica para referencia */}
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
                            // ... props del textarea
                            rows={1}
                            className={cx(styles.textarea, darkMode && styles.dark)}
                            onChange={(e) => setInputValue(e.target.value)}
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
                {/* ... Botones de Enviar / Micrófono ... */}
                 <motion.button key="send" type="submit" className={cx(styles.actionButton, styles.primaryButton)}>
                      <Send size={20} />
                 </motion.button>
            </div>
        )}
      </motion.form>
      {showAttachModal && ( <div/> )}
    </motion.div>
  );
}