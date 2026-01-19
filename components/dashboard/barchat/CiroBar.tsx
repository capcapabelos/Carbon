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
  ImageIcon,
  Globe,
} from "lucide-react";
import { motion, AnimatePresence, useMotionValue, useTransform, useSpring } from "framer-motion";
import ImageNext from "next/image";
import DriveLogo from "@/public/logos/drive.png";
import { useDarkMode } from "@/context/DarkModeContext";
import styles from "@/styles/components/CiroBar.module.css";
import { useUser } from "@clerk/nextjs";
import { useGooglePicker } from "@/hooks/useGooglePicker";
import { useDroppable, useDndContext } from "@dnd-kit/core";
import { toast } from "sonner";

import WorkflowCard from "@/components/dashboard/workflows/WorkflowCard";

// ============================================================================
// Tipos y Helpers
// ============================================================================.
declare global {
  interface Window {
    webkitSpeechRecognition: any;
  }
  const google: {
    picker: {
      DocsView: new (viewId: string) => {
        setIncludeFolders: (include: boolean) => any;
        setSelectFolderEnabled: (enabled: boolean) => any;
      };
      ViewId: { DOCS: string; [key: string]: string };
      PickerBuilder: new () => {
        addView: (view: any) => any;
        setOAuthToken: (token: string) => any;
        setDeveloperKey: (key: string) => any;
        setCallback: (callback: (data: any) => void) => any;
        build: () => { setVisible: (visible: boolean) => void };
      };
      Action: { PICKED: string; [key: string]: string };
    };
  };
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
// Configuración de Animaciones Apple-Level
// ============================================================================
const springConfig = {
  // Spring suave y natural - como iOS
  gentle: { type: "spring" as const, stiffness: 120, damping: 20, mass: 1 },
  // Spring con rebote sutil
  bouncy: { type: "spring" as const, stiffness: 400, damping: 25, mass: 0.8 },
  // Spring muy suave para transformaciones grandes
  smooth: { type: "spring" as const, stiffness: 80, damping: 20, mass: 1.2 },
  // Spring rápido para micro-interacciones
  snappy: { type: "spring" as const, stiffness: 500, damping: 30, mass: 0.5 },
  // Spring para entrada/salida de elementos
  entrance: { type: "spring" as const, stiffness: 200, damping: 22, mass: 0.9 },
};

// Variantes para el contenedor principal del formulario
const formVariants = {
  chat: (isMobile: boolean) => ({
    width: isMobile ? '95%' : '60%',
    maxWidth: '800px',
    borderRadius: '2rem',
    padding: '0.25rem',
  }),
  chatExpanded: (isMobile: boolean) => ({
    width: isMobile ? '95%' : '70%',
    maxWidth: '900px',
    borderRadius: '1.75rem',
    padding: '0.5rem',
  }),
  dragging: (isMobile: boolean) => ({
    width: isMobile ? '95%' : '85%',
    maxWidth: '1000px',
    borderRadius: '1.5rem',
    padding: '0',
  }),
  docked: {
    width: 'auto',
    maxWidth: '95%',
    borderRadius: '1.5rem',
    padding: '0',
  },
};

// Variantes para archivos individuales
const fileItemVariants = {
  initial: { 
    opacity: 0, 
    scale: 0.3, 
    y: 20,
    filter: "blur(10px)",
  },
  animate: { 
    opacity: 1, 
    scale: 1, 
    y: 0,
    filter: "blur(0px)",
  },
  exit: { 
    opacity: 0, 
    scale: 0.5, 
    x: -30,
    filter: "blur(8px)",
  },
  hover: {
    scale: 1.02,
    y: -2,
    boxShadow: "0 8px 25px rgba(0, 0, 0, 0.15)",
  },
};

// Variantes para el drag overlay
const dragOverlayVariants = {
  initial: { 
    opacity: 0, 
    scale: 0.95,
    backdropFilter: "blur(0px)",
  },
  animate: { 
    opacity: 1, 
    scale: 1,
    backdropFilter: "blur(20px)",
    transition: {
      duration: 0.3,
      ease: [0.23, 1, 0.32, 1] as const, // ← Añadir "as const"
    }
  },
  exit: { 
    opacity: 0, 
    scale: 0.98,
    backdropFilter: "blur(0px)",
    transition: {
      duration: 0.2,
      ease: [0.23, 1, 0.32, 1] as const, // ← Añadir "as const"
    }
  },
};

// Variantes para el workflow card cuando se acopla
const workflowDockVariants = {
  initial: { 
    opacity: 0, 
    scale: 0.6, 
    y: 40,
    rotateX: 15,
    filter: "blur(12px)",
  },
  animate: { 
    opacity: 1, 
    scale: 1, 
    y: 0,
    rotateX: 0,
    filter: "blur(0px)",
    transition: {
      ...springConfig.bouncy,
      opacity: { duration: 0.25 },
      filter: { duration: 0.3 },
    }
  },
  exit: { 
    opacity: 0, 
    scale: 0.7, 
    y: 30,
    rotateX: -10,
    filter: "blur(10px)",
    transition: {
      ...springConfig.snappy,
      opacity: { duration: 0.15 },
    }
  },
};

// Variantes para el botón de desacoplar
const undockButtonVariants = {
  initial: { 
    opacity: 0, 
    scale: 0,
    rotate: -180,
  },
  animate: { 
    opacity: 1, 
    scale: 1,
    rotate: 0,
    transition: {
      ...springConfig.bouncy,
      delay: 0.15,
    }
  },
  exit: { 
    opacity: 0, 
    scale: 0,
    rotate: 180,
    transition: {
      duration: 0.2,
    }
  },
  hover: {
    scale: 1.15,
    rotate: 90,
    transition: springConfig.snappy,
  },
  tap: {
    scale: 0.85,
  },
};

// Variantes para los botones de acción (send, mic, etc.)
const actionButtonVariants = {
  initial: { scale: 0, opacity: 0, rotate: -90 },
  animate: { 
    scale: 1, 
    opacity: 1, 
    rotate: 0,
    transition: springConfig.bouncy,
  },
  exit: { 
    scale: 0, 
    opacity: 0, 
    rotate: 90,
    transition: { duration: 0.15 },
  },
  hover: {
    scale: 1.08,
    transition: springConfig.snappy,
  },
  tap: {
    scale: 0.92,
  },
};

// Variantes para el icono del drag
const dragIconVariants = {
  initial: { scale: 0.8, opacity: 0 },
  animate: { 
    scale: [0.96, 1.02, 0.96],
    opacity: 1,
    transition: {
      scale: {
        repeat: Infinity,
        duration: 2.5,
        ease: "easeInOut" as const,  // ← Añadir "as const"
      },
      opacity: { duration: 0.3 },
    }
  },
  error: {
    x: [0, -4, 4, -4, 4, -2, 2, 0],
    transition: {
      duration: 0.5,
      ease: "easeOut" as const,  // ← Añadir "as const"
    }
  },
};

// Variantes para el modal de adjuntar
const modalVariants = {
  initial: { 
    opacity: 0, 
    y: 15, 
    scale: 0.9,
    filter: "blur(8px)",
  },
  animate: { 
    opacity: 1, 
    y: 0, 
    scale: 1,
    filter: "blur(0px)",
    transition: {
      ...springConfig.entrance,
      staggerChildren: 0.05,
    }
  },
  exit: { 
    opacity: 0, 
    y: 10, 
    scale: 0.95,
    filter: "blur(4px)",
    transition: {
      duration: 0.15,
    }
  },
};

const modalItemVariants = {
  initial: { opacity: 0, x: -10 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -5 },
};

// Variantes para el contenedor de archivos
const filesContainerVariants = {
  initial: { height: 0, opacity: 0 },
  animate: { 
    height: "auto", 
    opacity: 1,
    transition: {
      height: springConfig.gentle,
      opacity: { duration: 0.2 },
      staggerChildren: 0.08,
      delayChildren: 0.1,
    }
  },
  exit: { 
    height: 0, 
    opacity: 0,
    transition: {
      height: springConfig.gentle,
      opacity: { duration: 0.15 },
      staggerChildren: 0.05,
      staggerDirection: -1,
    }
  },
};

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
  const { user } = useUser();
  const { pickerLoaded } = useGooglePicker();

  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [attachedFilePreviews, setAttachedFilePreviews] = useState<string[]>([]);
  const [showAttachModal, setShowAttachModal] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  
  const [isDraggingExternalFile, setIsDraggingExternalFile] = useState(false);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [isSearchingWeb, setIsSearchingWeb] = useState(false);
  
  // Estado para animación de error en drag
  const [isDragError, setIsDragError] = useState(false);

  const { active } = useDndContext();
  const { setNodeRef, isOver } = useDroppable({ id: 'ciro-drop-zone' });

  const isInvalidWorkflow = droppedWorkflow?.status === 'needs_configuration';
  const effectiveWorkflow = isInvalidWorkflow ? null : droppedWorkflow;

  // Spring values para animaciones fluidas
  const formScale = useSpring(1, springConfig.gentle);
  const glowIntensity = useSpring(0, springConfig.smooth);

  useEffect(() => {
    if (isInvalidWorkflow && onClearWorkflow) {
      setIsDragError(true);
      toast.error(t("Configuración requerida"), {
        description: t("Debes configurar la estrategia antes de ejecutarla."),
        duration: 4000,
      });
      setTimeout(() => {
        setIsDragError(false);
        onClearWorkflow();
      }, 500);
    }
  }, [isInvalidWorkflow, onClearWorkflow, t]);

  // Actualizar efectos visuales según el estado de drag
  useEffect(() => {
    if (isOver || isDraggingExternalFile) {
      formScale.set(1.02);
      glowIntensity.set(1);
    } else {
      formScale.set(1);
      glowIntensity.set(0);
    }
  }, [isOver, isDraggingExternalFile, formScale, glowIntensity]);

  const draggedWorkflow = active?.data?.current;
  const draggedNeedsConfig = draggedWorkflow?.status === 'needs_configuration';
  
  const isAnyDragActive = isOver || isDraggingExternalFile;
  const isDragConflict = isOver && effectiveWorkflow;
  const isConfigError = isOver && draggedNeedsConfig;
  
  const isDragAccept = (isOver && !effectiveWorkflow && !draggedNeedsConfig) || (isDraggingExternalFile && !effectiveWorkflow);

  const cx = (...classes: (string | undefined | null | false)[]) => classes.filter(Boolean).join(" ");

  const processFiles = useCallback((incomingFiles: File[]) => {
    let newFiles = [...attachedFiles];
    let newPreviews = [...attachedFilePreviews];
    const remainingSlots = 3 - newFiles.length;

    if (remainingSlots <= 0) {
      toast.warning(t("Máximo 3 archivos permitidos"));
      return;
    }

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
  }, [attachedFiles, attachedFilePreviews, t]);

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.types.includes("Files")) {
      setIsDraggingExternalFile(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingExternalFile(false);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingExternalFile(false);
    
    if (effectiveWorkflow || loading || streamingAssistantText) return;

    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      processFiles(files);
    }
  };

  const handleAttachFile = (fileType: "image" | "drive" | "web" | "generate") => {
    setShowAttachModal(false);
    if (fileInputRef.current) {
      fileInputRef.current.multiple = true;
      switch (fileType) {
        case "image":
          setIsGeneratingImage(false); setIsSearchingWeb(false);
          fileInputRef.current.accept = "image/*, application/pdf, .doc, .docx, .txt, .xls, .xlsx";
          fileInputRef.current.click();
          break;
        case "drive":
          setIsGeneratingImage(false); setIsSearchingWeb(false);
          if (!pickerLoaded) return;
          (async () => {
            try {
              const res = await fetch("/api/integrations/drive/picker", { headers: { "X-User-Id": user?.id || "" } });
              const data = await res.json();
              if (!data.access_token) {
                const connectRes = await fetch("/api/integrations/drive/connect", {
                  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: user?.id })
                });
                const connectData = await connectRes.json();
                if (connectData.authUrl) window.location.href = connectData.authUrl;
                return;
              }
              const accessToken = data.access_token;
              const view = new google.picker.DocsView(google.picker.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(true);
              const picker = new google.picker.PickerBuilder()
                .addView(view).setOAuthToken(accessToken)
                .setDeveloperKey(process.env.NEXT_PUBLIC_GOOGLE_PICKER_API_KEY || "")
                .setCallback(async (pickerData: any) => {
                  if (pickerData.action === google.picker.Action.PICKED) {
                  }
                }).build();
              picker.setVisible(true);
            } catch (err) { console.error("Error Drive Picker:", err); toast.error("No se pudo abrir Drive."); }
          })();
          break;
        case "web":
          setAttachedFiles([]); setAttachedFilePreviews([]); setIsGeneratingImage(false);
          setIsSearchingWeb(true); setInputValue(t("Busca en internet") + " ");
          inputRef.current?.focus();
          break;
        case "generate":
          setAttachedFiles([]); setAttachedFilePreviews([]); setIsGeneratingImage(true);
          setIsSearchingWeb(false); setInputValue(t("Genera una imagen") + " ");
          inputRef.current?.focus();
          break;
      }
    }
  };

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    processFiles(files);
    e.target.value = "";
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (effectiveWorkflow) {
      if (onExecuteWorkflow) onExecuteWorkflow(effectiveWorkflow);
      return;
    }
    const value = inputRef.current?.value.trim() || "";
    if (!value && attachedFiles.length === 0 && !isGeneratingImage && !isSearchingWeb) return;
    onSendMessage(value, attachedFiles);
    if (inputRef.current) { inputRef.current.value = ""; inputRef.current.style.height = "auto"; }
    setAttachedFiles([]); setAttachedFilePreviews([]); setInputValue("");
    setIsGeneratingImage(false); setIsSearchingWeb(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!loading && !streamingAssistantText && !regeneratingMessage) handleFormSubmit({ preventDefault: () => { } } as React.FormEvent);
    }
  };

  const removeFile = (index: number) => {
    setAttachedFiles((prev) => prev.filter((_, i) => i !== index));
    setAttachedFilePreviews((prev) => prev.filter((_, i) => i !== index));
  };

  const handleMicClick = () => setIsRecording(!isRecording);

  const showSendButton = inputValue.trim().length > 0 || attachedFiles.length > 0 || isGeneratingImage || isSearchingWeb;
  const showPauseButton = loading || streamingAssistantText !== null || regeneratingMessage;
  const hasContent = attachedFiles.length > 0 || isGeneratingImage || isSearchingWeb;

  // Determinar el estado actual del formulario para animaciones
  const getFormState = () => {
    if (effectiveWorkflow) return 'docked';
    if (isAnyDragActive) return 'dragging';
    if (hasContent) return 'chatExpanded';
    return 'chat';
  };

  return (
    <motion.div
      className={styles.container}
      initial={{ y: 0, opacity: 1 }}
      animate={{
        y: (isInputCentered && !effectiveWorkflow && attachedFiles.length === 0) ? (isMobile ? -250 : -200) : 0,
      }}
      transition={springConfig.smooth}
    >
      <motion.form
        ref={setNodeRef}
        onSubmit={handleFormSubmit}
        className={cx(
          styles.form,
          darkMode && styles.dark,
          isMobile && styles.mobileForm,
          isDragAccept && styles.dragAccept,
          (isDragConflict || isConfigError) && styles.dragError,
          effectiveWorkflow && styles.docked
        )}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        variants={formVariants}
        custom={isMobile}
        animate={getFormState()}
        transition={springConfig.gentle}
        style={{ scale: formScale }}
      >
        {/* Glow effect para drag */}
        <motion.div 
          className={cx(styles.formGlow, darkMode && styles.dark)}
          style={{ opacity: glowIntensity }}
        />

        {/* Drag Overlay con animaciones mejoradas */}
        <AnimatePresence>
          {isAnyDragActive && (
            <motion.div
              className={cx(
                styles.dragOverlay,
                darkMode && styles.dark,
                (isDragConflict || isConfigError) && styles.dragOverlayError
              )}
              variants={dragOverlayVariants}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              <motion.div 
                className={cx(
                  styles.dragIconWrapper,
                  (isDragConflict || isConfigError) && styles.dragIconWrapperError
                )}
                variants={dragIconVariants}
                initial="initial"
                animate={(isDragConflict || isConfigError) ? "error" : "animate"}
              >
                {isDragConflict ? (
                  <AlertCircle size={28} />
                ) : isConfigError ? (
                  <XCircle size={28} />
                ) : (
                  <Upload size={28} strokeWidth={2.5} />
                )}
              </motion.div>
              <motion.span 
                className={styles.dragText}
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 }}
              >
                {isDragConflict
                  ? t("Solo se permite un workflow")
                  : isConfigError
                    ? t("Configuración requerida")
                    : isDraggingExternalFile 
                      ? t("Soltar archivos aquí") 
                      : t("Soltar para acoplar")
                }
              </motion.span>
              
              {/* Partículas decorativas */}
              <div className={styles.dragParticles}>
                {[...Array(6)].map((_, i) => (
                  <motion.div
                    key={i}
                    className={cx(styles.particle, darkMode && styles.dark)}
                    initial={{ opacity: 0, scale: 0 }}
                    animate={{ 
                      opacity: [0.3, 0.6, 0.3],
                      scale: [0.8, 1.2, 0.8],
                      x: Math.sin(i * 60 * Math.PI / 180) * 60,
                      y: Math.cos(i * 60 * Math.PI / 180) * 60,
                    }}
                    transition={{
                      duration: 2,
                      repeat: Infinity,
                      delay: i * 0.15,
                      ease: "easeInOut",
                    }}
                  />
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <input type="file" ref={fileInputRef} onChange={onFileChange} style={{ display: "none" }} multiple />

        <AnimatePresence mode="wait">
          {effectiveWorkflow ? (
            <motion.div
              key="workflow-dock"
              variants={workflowDockVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              className={styles.dockWrapper}
              style={{ perspective: 1000 }}
            >
              <motion.button
                type="button"
                onClick={(e) => {
                  e.preventDefault(); e.stopPropagation();
                  if (onClearWorkflow) onClearWorkflow();
                }}
                className={cx(styles.undockButton, darkMode && styles.dark)}
                variants={undockButtonVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                whileHover="hover"
                whileTap="tap"
              >
                <X size={16} strokeWidth={3} />
              </motion.button>

              <motion.div
                initial={{ boxShadow: "0 4px 20px rgba(0,0,0,0.1)" }}
                animate={{ 
                  boxShadow: [
                    "0 4px 20px rgba(59, 130, 246, 0.15)",
                    "0 8px 30px rgba(59, 130, 246, 0.25)",
                    "0 4px 20px rgba(59, 130, 246, 0.15)",
                  ]
                }}
                transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
                style={{ borderRadius: '1rem' }}
              >
                <WorkflowCard
                  workflow={effectiveWorkflow}
                  isExpanded={false}
                  isExiting={false}
                  processingId={null}
                  isDocked={true}
                  onToggleExpand={() => { }}
                  onOpenDetails={() => { }}
                  onDiscard={() => { }}
                  onConfigure={() => { }}
                  onExecute={(e) => {
                    e.preventDefault();
                    if (onExecuteWorkflow) onExecuteWorkflow(effectiveWorkflow);
                  }}
                />
              </motion.div>
            </motion.div>
          ) : (
            <motion.div
              key="input-mode"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={springConfig.entrance}
              className={styles.chatModeWrapper}
            >
              {/* Contenedor de archivos con animaciones escalonadas */}
              <AnimatePresence>
                {hasContent && (
                  <motion.div 
                    className={styles.filesContainer}
                    variants={filesContainerVariants}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                  >
                    {attachedFiles.map((file, index) => {
                      const isImage = file.type.startsWith("image/");
                      const logoSrc = getLogoSrc(file.type, file.name);
                      const previewUrl = attachedFilePreviews[index];
                      return (
                        <motion.div 
                          key={`${file.name}-${index}`} 
                          className={cx(styles.previewItem, darkMode && styles.dark)}
                          variants={fileItemVariants}
                          initial="initial"
                          animate="animate"
                          exit="exit"
                          whileHover="hover"
                          layout
                        >
                          <motion.div
                            className={styles.fileIconWrapper}
                            initial={{ rotate: -10, scale: 0.8 }}
                            animate={{ rotate: 0, scale: 1 }}
                            transition={springConfig.bouncy}
                          >
                            {isImage && previewUrl && logoSrc === null ? (
                              <img 
                                src={previewUrl} 
                                alt="Preview" 
                                className={styles.previewImg} 
                                style={{ width: 24, height: 24, borderRadius: 6, objectFit: 'cover' }} 
                              />
                            ) : (
                              <ImageNext src={logoSrc || '/logos/file.png'} alt="File" width={20} height={20} />
                            )}
                          </motion.div>
                          <span className={styles.fileName}>{file.name}</span>
                          <motion.button 
                            type="button" 
                            onClick={() => removeFile(index)}
                            className={styles.removeFileButton}
                            whileHover={{ scale: 1.2, rotate: 90 }}
                            whileTap={{ scale: 0.8 }}
                            transition={springConfig.snappy}
                          >
                            <XCircle size={14} />
                          </motion.button>
                        </motion.div>
                      );
                    })}
                    
                    {isSearchingWeb && (
                      <motion.div 
                        className={cx(styles.previewItem, styles.tagItem, darkMode && styles.dark)}
                        variants={fileItemVariants}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        whileHover="hover"
                        layout
                      >
                        <motion.div
                          animate={{ rotate: [0, 360] }}
                          transition={{ duration: 8, repeat: Infinity, ease: "linear" }}
                        >
                          <Globe size={14} className={styles.tagIcon} />
                        </motion.div>
                        <span className={styles.fileName}>{t("Búsqueda por internet")}</span>
                        <motion.button 
                          type="button" 
                          onClick={() => { setIsSearchingWeb(false); setInputValue(""); }}
                          whileHover={{ scale: 1.2, rotate: 90 }}
                          whileTap={{ scale: 0.8 }}
                        >
                          <XCircle size={14} />
                        </motion.button>
                      </motion.div>
                    )}
                    
                    {isGeneratingImage && (
                      <motion.div 
                        className={cx(styles.previewItem, styles.tagItem, darkMode && styles.dark)}
                        variants={fileItemVariants}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        whileHover="hover"
                        layout
                      >
                        <motion.div
                          animate={{ 
                            scale: [1, 1.2, 1],
                            filter: ["brightness(1)", "brightness(1.3)", "brightness(1)"]
                          }}
                          transition={{ duration: 1.5, repeat: Infinity }}
                        >
                          <ImageIcon size={14} className={styles.tagIcon} />
                        </motion.div>
                        <span className={styles.fileName}>{t("Generar Imagen")}</span>
                        <motion.button 
                          type="button" 
                          onClick={() => { setIsGeneratingImage(false); setInputValue(""); }}
                          whileHover={{ scale: 1.2, rotate: 90 }}
                          whileTap={{ scale: 0.8 }}
                        >
                          <XCircle size={14} />
                        </motion.button>
                      </motion.div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              <div className={styles.actionArea}>
                {/* Modal de adjuntar con animaciones mejoradas */}
                <AnimatePresence>
                  {showAttachModal && (
                    <motion.div
                      variants={modalVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      className={cx(styles.modal, isMobile && styles.mobile, darkMode && styles.dark)}
                    >
                      {[
                        { type: "image" as const, icon: <ImageIcon size={18} />, label: "Insertar archivo" },
                        { type: "drive" as const, icon: <ImageNext src={DriveLogo} alt="Drive" width={18} height={18} />, label: "Añadir desde Drive" },
                        { type: "web" as const, icon: <Globe size={18} />, label: "Búsqueda por internet", disabled: attachedFiles.length > 0 },
                        { type: "generate" as const, icon: <ImageIcon size={18} />, label: "Generar Imagen" },
                      ].map((item, index) => (
                        <motion.button
                          key={item.type}
                          type="button"
                          onClick={() => handleAttachFile(item.type)}
                          disabled={item.disabled}
                          className={cx(styles.modalOption, darkMode && styles.dark)}
                          variants={modalItemVariants}
                          whileHover={{ 
                            x: 4, 
                            backgroundColor: darkMode ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.04)",
                            transition: { duration: 0.15 }
                          }}
                          whileTap={{ scale: 0.98 }}
                        >
                          <motion.span
                            initial={{ scale: 1 }}
                            whileHover={{ scale: 1.1, rotate: 5 }}
                            transition={springConfig.snappy}
                          >
                            {item.icon}
                          </motion.span>
                          <span>{item.label}</span>
                        </motion.button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>

                <motion.button
                  type="button"
                  onClick={() => setShowAttachModal(!showAttachModal)}
                  className={cx(styles.attachButton, darkMode && styles.dark)}
                  whileHover={{ scale: 1.1, backgroundColor: darkMode ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.05)" }}
                  whileTap={{ scale: 0.9 }}
                  animate={{ rotate: showAttachModal ? 45 : 0 }}
                  transition={springConfig.snappy}
                >
                  <Plus size={22} />
                </motion.button>
                
                <div className={styles.inputWrapper}>
                  <AnimatePresence>
                    {inputValue.trim().length === 0 && !isRecording && !hasContent && (
                      <motion.span 
                        className={cx(styles.placeholder, darkMode && styles.dark)}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 0.7 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.2 }}
                      >
                        {t("Pregunta a Ciro")}
                      </motion.span>
                    )}
                  </AnimatePresence>
                  <textarea
                    ref={inputRef}
                    value={inputValue}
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

        {/* Botones de acción con animaciones mejoradas */}
        {!effectiveWorkflow && (
          <div className={styles.actionButtonsContainer}>
            <AnimatePresence mode="wait">
              {showPauseButton ? (
                <motion.button
                  key="pause"
                  type="button"
                  onClick={(e) => { e.preventDefault(); onCancelResponse(); }}
                  className={cx(styles.actionButton, styles.primaryButton)}
                  variants={actionButtonVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  whileHover="hover"
                  whileTap="tap"
                >
                  <motion.div
                    animate={{ scale: [1, 0.9, 1] }}
                    transition={{ duration: 1, repeat: Infinity }}
                  >
                    <Square size={20} fill="white" strokeWidth={0} />
                  </motion.div>
                </motion.button>
              ) : isRecording ? (
                <motion.button
                  key="stop"
                  type="button"
                  onClick={handleMicClick}
                  className={cx(styles.actionButton, styles.primaryButton, styles.recordingButton)}
                  variants={actionButtonVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  whileHover="hover"
                  whileTap="tap"
                >
                  <Square size={20} fill="white" strokeWidth={0} />
                </motion.button>
              ) : showSendButton ? (
                <motion.button
                  key="send"
                  type="submit"
                  className={cx(styles.actionButton, styles.primaryButton)}
                  variants={actionButtonVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  whileHover="hover"
                  whileTap="tap"
                >
                  <motion.div
                    whileHover={{ x: 2, y: -2 }}
                    transition={springConfig.snappy}
                  >
                    <Send size={20} />
                  </motion.div>
                </motion.button>
              ) : (
                <motion.button
                  key="mic"
                  type="button"
                  onClick={handleMicClick}
                  className={cx(styles.actionButton, styles.secondaryButton, darkMode && styles.dark)}
                  variants={actionButtonVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  whileHover="hover"
                  whileTap="tap"
                >
                  <Mic size={22} />
                </motion.button>
              )}
            </AnimatePresence>
          </div>
        )}
      </motion.form>
    </motion.div>
  );
}