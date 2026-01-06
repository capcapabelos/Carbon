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
import { motion, AnimatePresence } from "framer-motion";
import ImageNext from "next/image";
import DriveLogo from "@/public/logos/drive.png";
import { useDarkMode } from "@/context/DarkModeContext";
import styles from "@/styles/components/CiroBar.module.css";
import { useUser } from "@clerk/nextjs";
import { useGooglePicker } from "@/hooks/useGooglePicker";
import { useDroppable, useDndContext } from "@dnd-kit/core";
import { toast } from "sonner";

// Importamos la carta
import WorkflowCard from "@/components/dashboard/workflows/WorkflowCard";

// ============================================================================
// Tipos y Helpers
// ============================================================================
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
  
  // Estado para detectar archivos externos (fotos/docs) arrastrados
  const [isDraggingExternalFile, setIsDraggingExternalFile] = useState(false);

  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [isSearchingWeb, setIsSearchingWeb] = useState(false);

  // CONTEXTO DND (Workflows internos)
  const { active } = useDndContext();
  const { setNodeRef, isOver } = useDroppable({ id: 'ciro-drop-zone' });

  // 🛡️ POTESTAD DE REPUDIO
  const isInvalidWorkflow = droppedWorkflow?.status === 'needs_configuration';
  const effectiveWorkflow = isInvalidWorkflow ? null : droppedWorkflow;

  useEffect(() => {
    if (isInvalidWorkflow && onClearWorkflow) {
      toast.error(t("Configuración requerida"), {
        description: t("Debes configurar la estrategia antes de ejecutarla."),
        duration: 4000,
      });
      onClearWorkflow();
    }
  }, [isInvalidWorkflow, onClearWorkflow, t]);

  // Lógica de estados de arrastre combinada
  const draggedWorkflow = active?.data?.current;
  const draggedNeedsConfig = draggedWorkflow?.status === 'needs_configuration';
  
  // Se activa visualmente si hay un workflow encima O un archivo externo
  const isAnyDragActive = isOver || isDraggingExternalFile;
  const isDragConflict = isOver && effectiveWorkflow;
  const isConfigError = isOver && draggedNeedsConfig;
  
  // Aceptamos si es un workflow válido O si es un archivo externo (y no hay un workflow ya acoplado)
  const isDragAccept = (isOver && !effectiveWorkflow && !draggedNeedsConfig) || (isDraggingExternalFile && !effectiveWorkflow);

  const cx = (...classes: (string | undefined | null | false)[]) => classes.filter(Boolean).join(" ");

  // --------------------------------------------------------------------------
  // LÓGICA DE PROCESAMIENTO DE ARCHIVOS
  // --------------------------------------------------------------------------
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

  // --------------------------------------------------------------------------
  // HANDLERS DE ARRASTRE NATIVO (Archivos/Fotos)
  // --------------------------------------------------------------------------
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // Verificamos que lo que se arrastra sean archivos reales
    if (e.dataTransfer.types.includes("Files")) {
      setIsDraggingExternalFile(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // Solo quitamos el estado si salimos del contenedor principal
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingExternalFile(false);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault(); // Necesario para permitir el drop
    e.stopPropagation();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingExternalFile(false);
    
    // Si ya hay un workflow, priorizamos el workflow y no dejamos tirar archivos encima
    if (effectiveWorkflow || loading || streamingAssistantText) return;

    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      processFiles(files);
    }
  };

  // ... (handleAttachFile, onFileChange, handleFormSubmit, handleKeyDown, removeFile, handleMicClick permanecen igual)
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

  return (
    <motion.div
      className={styles.container}
      initial={{ y: 0 }}
      animate={{
        // Se levanta la barra si está centrada y NO hay workflow O NO hay un arrastre activo
        y: (isInputCentered && !effectiveWorkflow && !isAnyDragActive) ? (isMobile ? -250 : -200) : 0
      }}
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
          (isDragConflict || isConfigError) && styles.dragError,
          effectiveWorkflow && styles.docked
        )}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}

        animate={{
          width: effectiveWorkflow || isAnyDragActive ? 'auto' : (isMobile ? '95%' : '60%'),
          maxWidth: effectiveWorkflow || isAnyDragActive ? '95%' : '800px',
          borderRadius: effectiveWorkflow || isAnyDragActive ? '24px' : '2rem',
          padding: effectiveWorkflow || isAnyDragActive ? '0' : '0.25rem',
        }}
        transition={{ type: "spring", stiffness: 300, damping: 25 }}
      >
        <AnimatePresence>
          {isAnyDragActive && (
            <motion.div
              className={cx(
                styles.dragOverlay,
                darkMode && styles.dark,
                (isDragConflict || isConfigError) && styles.dragOverlayError
              )}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            >
              <div className={cx(
                styles.dragIconWrapper,
                (isDragConflict || isConfigError) && styles.dragIconWrapperError
              )}>
                {isDragConflict ? (
                  <AlertCircle size={28} />
                ) : isConfigError ? (
                  <XCircle size={28} />
                ) : (
                  <Upload size={28} strokeWidth={2.5} />
                )}
              </div>
              <span className={styles.dragText}>
                {isDragConflict
                  ? t("Solo se permite un workflow")
                  : isConfigError
                    ? t("Configuración requerida")
                    : isDraggingExternalFile 
                      ? t("Soltar archivos aquí") 
                      : t("Soltar para acoplar")
                }
              </span>
            </motion.div>
          )}
        </AnimatePresence>

        <input type="file" ref={fileInputRef} onChange={onFileChange} style={{ display: "none" }} multiple />

        <AnimatePresence mode="wait">
          {effectiveWorkflow ? (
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
                  if (onClearWorkflow) onClearWorkflow();
                }}
                className={cx(styles.undockButton, darkMode && styles.dark)}
              >
                <X size={16} strokeWidth={3} />
              </button>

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
          ) : (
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
                    {attachedFiles.map((file, index) => {
                      const isImage = file.type.startsWith("image/");
                      const logoSrc = getLogoSrc(file.type, file.name);
                      const previewUrl = attachedFilePreviews[index];
                      return (
                        <div key={index} className={styles.previewItem}>
                          {isImage && previewUrl && logoSrc === null ? (
                            <img src={previewUrl} alt="Preview" className={styles.previewImg} style={{ width: 24, height: 24, borderRadius: 4 }} />
                          ) : (
                            <ImageNext src={logoSrc || '/logos/file.png'} alt="File" width={20} height={20} />
                          )}
                          <span className={styles.fileName}>{file.name}</span>
                          <button type="button" onClick={() => removeFile(index)}><XCircle size={14} /></button>
                        </div>
                      );
                    })}
                    {isSearchingWeb && (
                      <div className={cx(styles.previewItem, styles.tagItem)}>
                        <Globe size={14} /> <span>{t("Búsqueda por internet")}</span>
                        <button type="button" onClick={() => { setIsSearchingWeb(false); setInputValue(""); }}><XCircle size={14} /></button>
                      </div>
                    )}
                    {isGeneratingImage && (
                      <div className={cx(styles.previewItem, styles.tagItem)}>
                        <ImageIcon size={14} /> <span>{t("Generar Imagen")}</span>
                        <button type="button" onClick={() => { setIsGeneratingImage(false); setInputValue(""); }}><XCircle size={14} /></button>
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              <div className={styles.actionArea}>
                <AnimatePresence>
                  {showAttachModal && (
                    <motion.div
                      initial={{ opacity: 0, y: 10, scale: 0.95 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 10, scale: 0.95 }}
                      className={cx(styles.modal, isMobile && styles.mobile, darkMode && styles.dark)}
                    >
                      <button type="button" onClick={() => handleAttachFile("image")} className={cx(styles.modalOption, darkMode && styles.dark)}>
                        <ImageIcon size={18} /> <span>Insertar archivo</span>
                      </button>
                      <button type="button" onClick={() => handleAttachFile("drive")} className={cx(styles.modalOption, darkMode && styles.dark)}>
                        <ImageNext src={DriveLogo} alt="Drive" width={18} height={18} /> <span>Añadir desde Drive</span>
                      </button>
                      <button type="button" onClick={() => handleAttachFile("web")} disabled={attachedFiles.length > 0} className={cx(styles.modalOption, darkMode && styles.dark)}>
                        <Globe size={18} /> <span>Búsqueda por internet</span>
                      </button>
                      <button type="button" onClick={() => handleAttachFile("generate")} className={cx(styles.modalOption, darkMode && styles.dark)}>
                        <ImageIcon size={18} /> <span>Generar Imagen</span>
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>

                <button
                  type="button"
                  onClick={() => setShowAttachModal(!showAttachModal)}
                  className={cx(styles.attachButton, darkMode && styles.dark)}
                >
                  <Plus size={22} />
                </button>
                <div className={styles.inputWrapper}>
                  {inputValue.trim().length === 0 && !isRecording && !hasContent && (
                    <span className={cx(styles.placeholder, darkMode && styles.dark)}>{t("Pregunta a Echo")}</span>
                  )}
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

        {!effectiveWorkflow && (
          <div style={{ paddingRight: '0.5rem', paddingBottom: '0.2rem', display: 'flex', alignItems: 'flex-end', height: '100%' }}>
            <AnimatePresence mode="wait">
              {showPauseButton ? (
                <motion.button
                  key="pause"
                  type="button"
                  onClick={(e) => { e.preventDefault(); onCancelResponse(); }}
                  className={cx(styles.actionButton, styles.primaryButton)}
                  initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}
                >
                  <Square size={20} fill="white" strokeWidth={0} />
                </motion.button>
              ) : isRecording ? (
                <motion.button
                  key="stop"
                  type="button"
                  onClick={handleMicClick}
                  className={cx(styles.actionButton, styles.primaryButton)}
                  initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}
                >
                  <Square size={20} fill="white" strokeWidth={0} />
                </motion.button>
              ) : showSendButton ? (
                <motion.button
                  key="send"
                  type="submit"
                  className={cx(styles.actionButton, styles.primaryButton)}
                  initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}
                >
                  <Send size={20} />
                </motion.button>
              ) : (
                <motion.button
                  key="mic"
                  type="button"
                  onClick={handleMicClick}
                  className={cx(styles.actionButton, styles.secondaryButton, darkMode && styles.dark)}
                  initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}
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