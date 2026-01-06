"use client";
import { useState, useRef, useEffect, useCallback } from "react";
import {
  Send,
  Plus,
  ImageIcon,
  Globe,
  Mic,
  XCircle,
  Square,
  Upload,
  Play, // Nuevo icono para ejecutar
  X,    // Para cancelar el workflow droppeado
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import ImageNext from "next/image";
import DriveLogo from "@/public/logos/drive.png";
import { useDarkMode } from "@/context/DarkModeContext";
import styles from "@/styles/components/CiroBar.module.css";
import { useUser } from "@clerk/nextjs";
import { useGooglePicker } from "@/hooks/useGooglePicker";
import { useDroppable } from "@dnd-kit/core"; // Dnd Kit

// Importamos la carta para renderizarla dentro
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

export interface ModifiedToolArgs {
  summary?: string;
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
  
  // 🔥 NUEVAS PROPS PARA EL WORKFLOW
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
  droppedWorkflow,     // <--- Recibimos el workflow
  onExecuteWorkflow,   // <--- Función para ejecutarlo
  onClearWorkflow      // <--- Función para cancelar
}: CiroBarProps) {
  const { darkMode } = useDarkMode();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any | null>(null);
  const silenceTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const transcriptRef = useRef("");
  const { user } = useUser();
  const { pickerLoaded } = useGooglePicker();

  // Estados
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [attachedFilePreviews, setAttachedFilePreviews] = useState<string[]>([]);
  const [showAttachModal, setShowAttachModal] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [isSearchingWeb, setIsSearchingWeb] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  
  // Estado Drag (archivos locales)
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Hook DnD Kit (para detectar drop de WorkflowCard)
  const { setNodeRef, isOver } = useDroppable({
    id: 'ciro-drop-zone',
  });

  const cx = (...classes: (string | undefined | null | false)[]) => classes.filter(Boolean).join(" ");

  // --------------------------------------------------------------------------
  // LÓGICA DE PROCESAMIENTO DE ARCHIVOS
  // --------------------------------------------------------------------------
  const processFiles = useCallback((incomingFiles: File[]) => {
    let newFiles = [...attachedFiles];
    let newPreviews = [...attachedFilePreviews];
    const remainingSlots = 3 - newFiles.length;
    
    if (remainingSlots <= 0) {
       alert(t("ciroPage.maxFilesWarning") || "You can only attach up to 3 files.");
       return;
    }
    if (incomingFiles.length > remainingSlots) {
       alert(t("ciroPage.maxFilesWarning") || "Solo puedes adjuntar hasta 3 archivos.");
    }

    const filesToProcess = incomingFiles.slice(0, remainingSlots);

    for (const file of filesToProcess) {
      newFiles.push(file);
      if (file.type.startsWith("image/") && getLogoSrc(file.type, file.name) === null) {
        const reader = new FileReader();
        reader.onloadend = () => {
          setAttachedFilePreviews(prev => [...prev, reader.result as string]);
        };
        reader.readAsDataURL(file);
      } else {
        const logoSrc = getLogoSrc(file.type, file.name);
        newPreviews.push(logoSrc || '/logos/file.png');
      }
    }
    setAttachedFiles(newFiles);
    if (newPreviews.length > attachedFilePreviews.length) {
        setAttachedFilePreviews(newPreviews);
    }
  }, [attachedFiles, attachedFilePreviews, t]);

  // --------------------------------------------------------------------------
  // HANDLERS
  // --------------------------------------------------------------------------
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
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation();
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation();
    setIsDraggingFile(false);
    if (loading || streamingAssistantText) return;
    const files = Array.from(e.dataTransfer.files);
    if (files && files.length > 0) processFiles(files);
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
                    // Lógica Drive omitida por brevedad (igual que original)
                  }
                }).build();
              picker.setVisible(true);
            } catch (err) { console.error("Error Drive Picker:", err); alert("No se pudo abrir Drive."); }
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

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    // 🟢 1. LÓGICA DE EJECUCIÓN DE WORKFLOW (Si hay uno droppeado)
    if (droppedWorkflow) {
        if (onExecuteWorkflow) {
            onExecuteWorkflow(droppedWorkflow);
        }
        return; // Detenemos aquí para que no envíe como mensaje de texto
    }

    // 2. Lógica normal de texto
    const value = inputRef.current?.value.trim() || "";
    if (!value && attachedFiles.length === 0 && !isGeneratingImage && !isSearchingWeb) return;
    onSendMessage(value, attachedFiles);
    if (inputRef.current) {
      inputRef.current.value = "";
      inputRef.current.style.height = "auto";
      inputRef.current.rows = 1;
    }
    setAttachedFiles([]); setAttachedFilePreviews([]); setInputValue("");
    setIsGeneratingImage(false); setIsSearchingWeb(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!loading && !streamingAssistantText && !regeneratingMessage) {
        handleFormSubmit({ preventDefault: () => {} } as React.FormEvent);
      }
    }
  };

  const removeFile = (indexToRemove: number) => {
    setAttachedFiles((prev) => prev.filter((_, index) => index !== indexToRemove));
    setAttachedFilePreviews((prev) => prev.filter((_, index) => index !== indexToRemove));
  };

  useEffect(() => {
    if (!loading && !streamingAssistantText && !regeneratingMessage) {
      setAttachedFiles([]); setAttachedFilePreviews([]); setInputValue("");
      setIsGeneratingImage(false); setIsSearchingWeb(false);
      if (inputRef.current) {
        inputRef.current.value = ""; inputRef.current.style.height = "auto"; inputRef.current.rows = 1;
      }
    }
  }, [loading, streamingAssistantText, regeneratingMessage]);

  // Voice logic
  const startTranscription = async () => {
    if (typeof window === "undefined" || !("webkitSpeechRecognition" in window)) {
      alert("Navegador no compatible."); return;
    }
    try {
      await navigator.mediaDevices.getUserMedia({ audio: true });
      const SpeechRecognition = window.webkitSpeechRecognition;
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = true; recognitionRef.current.interimResults = true; recognitionRef.current.lang = "es-ES";
      setIsRecording(true); transcriptRef.current = "";
      recognitionRef.current.onstart = () => setIsTranscribing(true);
      recognitionRef.current.onresult = (event: SpeechRecognitionEvent) => {
        let interimTranscript = ""; let finalTranscript = "";
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) finalTranscript += event.results[i][0].transcript;
          else interimTranscript += event.results[i][0].transcript;
        }
        const newInputValue = transcriptRef.current + finalTranscript + interimTranscript;
        setInputValue(newInputValue);
        if (inputRef.current) {
          inputRef.current.value = newInputValue; inputRef.current.style.height = `${inputRef.current.scrollHeight}px`;
        }
        if (finalTranscript) transcriptRef.current += finalTranscript;
        if (silenceTimeoutRef.current) clearTimeout(silenceTimeoutRef.current);
        silenceTimeoutRef.current = setTimeout(stopTranscription, 2000);
      };
      recognitionRef.current.onend = () => { setIsTranscribing(false); setIsRecording(false); if (silenceTimeoutRef.current) clearTimeout(silenceTimeoutRef.current); };
      recognitionRef.current.onerror = () => { setIsTranscribing(false); setIsRecording(false); };
      recognitionRef.current.start();
    } catch { alert("Sin permisos de micrófono."); setIsTranscribing(false); setIsRecording(false); }
  };
  const stopTranscription = () => recognitionRef.current?.stop();
  const handleMicClick = () => isRecording ? stopTranscription() : startTranscription();

  const showSendButton = inputValue.trim().length > 0 || attachedFiles.length > 0 || isGeneratingImage || isSearchingWeb || droppedWorkflow; // Si hay workflow, mostramos botón
  const showPauseButton = loading || streamingAssistantText !== null || regeneratingMessage;
  const hasContent = attachedFiles.length > 0 || isGeneratingImage || isSearchingWeb;

  // Lógica combinada de Drag visual
  const isDraggingAny = isDraggingFile || isOver;

  return (
    <motion.div
      className={styles.container}
      initial={{ y: 0 }}
      animate={{ y: isInputCentered ? (isMobile ? -250 : -200) : 0 }}
      transition={{ type: "spring", stiffness: 100, damping: 20 }}
    >
      <motion.form
        // 🟢 Ref de DropZone de DndKit
        ref={setNodeRef}
        onSubmit={handleFormSubmit}
        className={cx(
          styles.form,
          darkMode && styles.dark,
          isMobile && styles.mobileForm,
          isDraggingAny && styles.dragging,
          droppedWorkflow && styles.docked // 🔥 Clase para dilatación horizontal
        )}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        
        animate={{
            paddingTop: hasContent ? "0.75rem" : "0.25rem",
            scale: isDraggingAny ? 1.02 : 1,
            // Animamos el ancho cuando entra el workflow
            width: droppedWorkflow ? 'auto' : (isMobile ? '95%' : '60%'), 
            maxWidth: droppedWorkflow ? '95%' : '800px',
        }}
        transition={{ type: "spring", stiffness: 200, damping: 25 }}
      >
        {/* OVERLAY DE DRAG & DROP */}
        <AnimatePresence>
          {isDraggingAny && (
            <motion.div
              className={cx(styles.dragOverlay, darkMode && styles.dark)}
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
            >
              <div className={styles.dragIconWrapper}>
                <Upload size={28} strokeWidth={2.5} />
              </div>
              <span className={styles.dragText}>
                {isOver ? t("Soltar Workflow para alojar") : t("Soltar para adjuntar")}
              </span>
            </motion.div>
          )}
        </AnimatePresence>

        <input type="file" ref={fileInputRef} onChange={onFileChange} style={{ display: "none" }} multiple />
        
        {/* 🟢 ZONA PRINCIPAL DE CONTENIDO */}
        <div style={{ display: "flex", flexDirection: "column", flexGrow: 1, width: "100%" }}>
          
          <AnimatePresence mode="wait">
            
            {/* OPCIÓN A: MODO WORKFLOW ACOPLADO */}
            {droppedWorkflow ? (
                <motion.div
                    key="workflow-dock"
                    initial={{ opacity: 0, y: 10, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    className={styles.workflowDockContainer}
                >
                    <div style={{ width: '100%', minWidth: '340px' }}>
                        {/* Renderizamos la Card, desactivando expansión para que quede compacta si quieres */}
                        <WorkflowCard 
                            workflow={droppedWorkflow}
                            isExpanded={false}
                            isExiting={false}
                            processingId={null}
                            onToggleExpand={() => {}} // No expandir en la barra
                            onOpenDetails={() => {}}
                            onDiscard={(e) => {
                                e.stopPropagation();
                                if(onClearWorkflow) onClearWorkflow();
                            }}
                            onConfigure={() => {}}
                            onExecute={() => {
                                if(onExecuteWorkflow) onExecuteWorkflow(droppedWorkflow);
                            }}
                        />
                    </div>
                </motion.div>
            ) : (
            
            /* OPCIÓN B: MODO INPUT DE TEXTO NORMAL */
            <motion.div
                key="input-mode"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                style={{ width: "100%" }}
            >
                 <AnimatePresence>
                    {hasContent && (
                      <motion.div
                        className={styles.filesContainer}
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1, marginTop: "0.25rem", marginBottom: "0.5rem" }}
                        exit={{ height: 0, opacity: 0 }}
                      >
                        {attachedFiles.map((file, index) => {
                          const isImage = file.type.startsWith("image/");
                          const logoSrc = getLogoSrc(file.type, file.name);
                          const previewUrl = attachedFilePreviews[index];
                          return (
                            <motion.div
                              key={`preview-${index}`}
                              className={cx(styles.previewItem, darkMode && styles.dark)}
                              initial={{ opacity: 0, scale: 0.8 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.8 }}
                            >
                              {isImage && previewUrl && logoSrc === null ? (
                                <img src={previewUrl} alt="Preview" className={styles.previewImg} />
                              ) : logoSrc ? (
                                <ImageNext src={logoSrc} alt="File Icon" width={24} height={24} style={{ flexShrink: 0 }} />
                              ) : ( <span style={{ fontSize: "1rem", flexShrink: 0 }}>📄</span> )}
                              <span className={styles.fileName}>{file.name}</span>
                              <button type="button" onClick={() => removeFile(index)} className={styles.removeButton}>
                                <XCircle size={14} />
                              </button>
                            </motion.div>
                          );
                        })}
                        {/* Tags de Generate/Search omitidos por brevedad pero van aquí igual que antes */}
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div className={styles.actionArea}>
                    <button type="button" onClick={() => setShowAttachModal(!showAttachModal)} className={cx(styles.attachButton, darkMode && styles.dark)}>
                      <Plus size={22} />
                    </button>

                    <div className={styles.inputWrapper}>
                      {inputValue.trim().length === 0 && !isRecording && !hasContent && (
                        <span className={cx(styles.placeholder, darkMode && styles.dark)}>
                          {t("Pregunta a Echo")}
                        </span>
                      )}
                      <textarea
                        ref={inputRef}
                        name="msg"
                        placeholder=""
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
        </div>

        {/* 🟢 BOTÓN DE ACCIÓN DINÁMICO (Derecha) */}
        <div style={{ paddingRight: '0.5rem', paddingBottom: '0.2rem', display: 'flex', alignItems: 'flex-end', height: '100%' }}>
            <AnimatePresence mode="wait">
              {showPauseButton ? (
                <motion.button
                  key="pause"
                  initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }}
                  type="button" onClick={onCancelResponse} disabled={!!regeneratingMessage}
                  className={cx(styles.actionButton, styles.primaryButton)}
                >
                  <Square size={20} fill="white" strokeWidth={0} />
                </motion.button>
              ) : isRecording ? (
                <motion.button
                  key="stop"
                  initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }}
                  type="button" onClick={handleMicClick}
                  className={cx(styles.actionButton, styles.primaryButton)}
                >
                  <Square size={20} fill="white" strokeWidth={0} />
                </motion.button>
              
              /* 🟢 CASO: WORKFLOW DOCKED -> Botón Verde Play */
              ) : droppedWorkflow ? (
                <motion.button
                    key="execute"
                    initial={{ opacity: 0, scale: 0.8, rotate: -90 }} 
                    animate={{ opacity: 1, scale: 1, rotate: 0 }} 
                    exit={{ opacity: 0, scale: 0.8 }}
                    type="submit" // Trigger onSubmit
                    className={cx(styles.actionButton, styles.executeButton)} // Clase verde nueva
                    title="Ejecutar Workflow"
                >
                    <Play size={20} fill="currentColor" style={{ marginLeft: '2px' }} />
                </motion.button>

              ) : showSendButton ? (
                <motion.button
                  key="send"
                  initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }}
                  type="submit"
                  className={cx(styles.actionButton, styles.primaryButton)}
                >
                  <Send size={20} />
                </motion.button>
              ) : (
                <motion.button
                  key="mic"
                  initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }}
                  type="button" onClick={handleMicClick}
                  className={cx(styles.actionButton, styles.secondaryButton, darkMode && styles.dark)}
                >
                  <Mic size={22} />
                </motion.button>
              )}
            </AnimatePresence>
        </div>
      </motion.form>

      {showAttachModal && (
        <div className={cx(styles.modal, isMobile && styles.mobile, darkMode && styles.dark)}>
          <button onClick={() => handleAttachFile("image")} className={cx(styles.modalOption, darkMode && styles.dark)}>
            <ImageIcon size={20} /> Insertar archivo
          </button>
          <button onClick={() => handleAttachFile("drive")} className={cx(styles.modalOption, darkMode && styles.dark)}>
            <ImageNext src={DriveLogo} alt="Drive" style={{ width: "20px", height: "auto" }} /> Añadir desde Drive
          </button>
          <button onClick={() => handleAttachFile("web")} disabled={hasContent} className={cx(styles.modalOption, darkMode && styles.dark)}>
            <Globe size={20} /> Búsqueda por internet
          </button>
          <button onClick={() => handleAttachFile("generate")} className={cx(styles.modalOption, darkMode && styles.dark)}>
            <ImageIcon size={20} /> Generar Imagen
          </button>
        </div>
      )}
    </motion.div>
  );
}