"use client";
import { useState, useRef, useEffect } from "react";
import {
  Send,
  Plus,
  ImageIcon,
  Globe,
  Mic,
  XCircle,
  Square,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import ImageNext from "next/image";
import DriveLogo from "@/public/logos/drive.png";
import { useDarkMode } from "@/context/DarkModeContext";
import { useLanguage } from "@/context/LanguageContext";
import { useUser } from "@clerk/nextjs";
import { useGooglePicker } from "@/hooks/useGooglePicker";

declare global {
  // Definiciones existentes para el reconocimiento de voz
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

  // 💡 CORRECCIÓN APLICADA AQUÍ: Declaración de tipos para Google Picker
  // Esto le dice a TypeScript que el objeto 'google' existe globalmente
  // y que tiene la estructura de 'picker' necesaria.
  const google: {
    picker: {
      DocsView: new (viewId: string) => {
        setIncludeFolders: (include: boolean) => any;
        setSelectFolderEnabled: (enabled: boolean) => any;
      };
      ViewId: {
        DOCS: string;
        [key: string]: string;
      };
      PickerBuilder: new () => {
        addView: (view: any) => any;
        setOAuthToken: (token: string) => any;
        setDeveloperKey: (key: string) => any;
        setCallback: (callback: (data: any) => void) => any;
        build: () => {
          setVisible: (visible: boolean) => void;
        };
      };
      Action: {
        PICKED: string;
        [key: string]: string;
      };
    };
  };
}

// Se exporta el tipo de dato para que el componente padre lo pueda usar
export interface ModifiedToolArgs {
  summary?: string;
  start_time?: string;
  end_time?: string;
  description?: string;
  location?: string;
  attendees?: string[];
  to?: string | string[];
  subject?: string;
  body?: string;
  cc?: string | string[];
  bcc?: string | string[];
  attachments?: Array<{ filename: string; content: string }>;
  name?: string;
  price?: number;
  productId?: string;
  newStock?: number;
  newPrice?: number;
  file_id?: string;
  recipient_email?: string;
  role?: string;
  folder_name?: string;
  parent_folder_id?: string;
  page_id?: string;
  new_content?: string;
  properties_to_update?: any;
  platform?: string;
  category?: string;
  limit?: number;
  prompt?: string;
  style?: string;
  count?: number;
  campaignType?: string;
  mediaUrl?: string;
  postType?: string;
  contentType?: string;
  topic?: string;
  length?: string;
  keywords?: string;
  tone?: string;
  planType?: string;
  duration?: string;
  specifics?: string;
  scriptType?: string;
  productService?: string;
  customerProfile?: string;
  objective?: string;
  documentType?: string;
  clientName?: string;
  projectName?: string;
  amount?: number;
  specificTerms?: string;
  processType?: string;
  department?: string;
  period?: string;
  includeDetails?: string;
  destination?: string;
  duration_days?: number;
  interests?: string[];
  budget_level?: string;
  assets_data?: { name: string; value: number }[];
  liabilities_data?: { name: string; value: number }[];
  report_date?: string;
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
}

interface AttachedItem {
  name: string;
  file: {
    id: string;
    mimeType: string;
    driveUrl: string;
  };
  previewUrl: string;
}

// ====================================================================================================
// ⭐ FUNCIÓN AUXILIAR PARA DETERMINAR EL LOGO (ACTUALIZADA)
// ====================================================================================================
const getLogoSrc = (mimeType: string, fileName: string): string | null => {
    const type = mimeType.toLowerCase();
    const extension = fileName.slice(((fileName.lastIndexOf(".") - 1) >>> 0) + 2).toLowerCase();

    if (type.includes('pdf')) {
        return '/logos/pdf.png';
    } 
    // ⭐ NUEVO: Lógica para Excel (xlsx/xls)
    if (type.includes('spreadsheet') || extension.includes('xls')) {
        return '/logos/excel.png';
    }
    if (type.includes('docx') || extension === 'docx') {
        return '/logos/docx.png'; 
    }
    if (type.includes('word') || extension === 'doc') {
        return '/logos/word.png'; 
    }
    if (type.includes('txt') || extension === 'txt') {
        return '/logos/txt.png';
    }
    // ⭐ NUEVO: Lógica para PNG
    if (extension === 'png' || type === 'image/png') {
        return '/logos/png.png';
    }
    
    // Si es cualquier otro tipo de imagen (JPEG, GIF, etc.), devolvemos null para que muestre la previsualización real si existe.
    if (type.startsWith('image/')) {
        return null; 
    }
    
    // Fallback genérico para otros tipos de archivo
    return '/logos/file.png';
};
// ====================================================================================================


export default function CiroBar({
  loading,
  streamingAssistantText,
  regeneratingMessage,
  isInputCentered,
  isMobile,
  t,
  onSendMessage,
  onCancelResponse,
}: CiroBarProps) {
  const { darkMode } = useDarkMode();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any | null>(null);
  const silenceTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const transcriptRef = useRef("");
  const { user, isLoaded } = useUser();
  const { pickerLoaded } = useGooglePicker();

  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [attachedFilePreviews, setAttachedFilePreviews] = useState<string[]>(
    []
  );
  const [showAttachModal, setShowAttachModal] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [isSearchingWeb, setIsSearchingWeb] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [attachedItems, setAttachedItems] = useState<AttachedItem[]>([]);

  const primaryColor = "#22c55e";
  const ciroGradient = "linear-gradient(135deg, #3B82F6, #60A5FA)";
  const borderColor = darkMode ? "#333333" : "#D1D5DB";
  const textColor = darkMode ? "#E0E0E0" : "#374151";
  const darkGreyAccent = "#A0AEC0";
  const lightGreyElegant = "#6B7280";
  const modalBg = darkMode ? "#2d3748" : "#fff";
  const modalBorder = darkMode ? "#4a5568" : "#e2e8f0";
  const imageTagBg = darkMode ? "#4a5568" : "#e0f2fe";
  const imageTagColor = darkMode ? "#90cdf4" : "#2563eb";
  const searchTagBg = darkMode ? "#4a5568" : "#f0f9ff";
  const searchTagColor = darkMode ? "#90cdf4" : "#0ea5e9";

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    let newFiles = [...attachedFiles];
    let newPreviews = [...attachedFilePreviews];
    for (const file of files) {
      if (newFiles.length >= 3) {
        alert(
          t("ciroPage.maxFilesWarning") || "You can only attach up to 3 files."
        );
        break;
      }
      newFiles.push(file);
      
      // Si es una imagen y no queremos un ícono específico, generamos la previsualización
      if (file.type.startsWith("image/") && getLogoSrc(file.type, file.name) === null) {
        const reader = new FileReader();
        reader.onloadend = () => {
          newPreviews.push(reader.result as string);
          setAttachedFilePreviews([...newPreviews]);
        };
        reader.readAsDataURL(file);
      } else {
        // ⭐ Lógica MODIFICADA: Usamos la función auxiliar para obtener el logo.
        const logoSrc = getLogoSrc(file.type, file.name);
        // Usamos el logo de archivo como preview URL
        if (logoSrc) {
          newPreviews.push(logoSrc);
        } else {
          // Fallback seguro (si getLogoSrc devuelve null para un no-imagen, o si es una imagen que no cargó bien)
          newPreviews.push('/logos/file.png');
        }
      }
    }
    setAttachedFiles(newFiles);
    setAttachedFilePreviews(newPreviews);
  };

  const handleAttachFile = (
    fileType: "image" | "drive" | "web" | "generate"
  ) => {
    setShowAttachModal(false);
    if (fileInputRef.current) {
      fileInputRef.current.multiple = true;
      switch (fileType) {
        case "image":
          setIsGeneratingImage(false);
          setIsSearchingWeb(false);
          // ⭐ CORRECCIÓN: Permitir otros tipos de archivo además de imágenes
          fileInputRef.current.accept = "image/*, application/pdf, .doc, .docx, .txt, .xls, .xlsx";
          fileInputRef.current.click();
          break;
        case "drive":
          setIsGeneratingImage(false);
          setIsSearchingWeb(false);

          if (!pickerLoaded) {
            console.log("Picker todavía cargando...");
            return;
          }

          (async () => {
            try {
              // 1️⃣ Intentar obtener token del backend
              const res = await fetch("/api/integrations/drive/picker", {
                headers: { "X-User-Id": user?.id || "" },
              });
              const data = await res.json();

              if (!data.access_token) {
                // ⚠️ No hay token → iniciar flujo OAuth
                console.log(
                  "Usuario no conectado a Drive. Solicitando authUrl..."
                );

                const connectRes = await fetch(
                  "/api/integrations/drive/connect",
                  {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ userId: user?.id }),
                  }
                );
                const connectData = await connectRes.json();

                if (!connectData.authUrl) {
                  throw new Error("No se pudo generar la URL de autorización");
                }

                // Redirigir al usuario a Google
                window.location.href = connectData.authUrl;
                return;
              }

              const accessToken = data.access_token;

              // 2️⃣ Crear la vista del Picker
              const view = new google.picker.DocsView(google.picker.ViewId.DOCS)
                .setIncludeFolders(true)
                .setSelectFolderEnabled(true);

              // 3️⃣ Crear y mostrar Picker
              const picker = new google.picker.PickerBuilder()
                .addView(view)
                .setOAuthToken(accessToken)
                .setDeveloperKey(
                  process.env.NEXT_PUBLIC_GOOGLE_PICKER_API_KEY || ""
                )
                .setCallback(async (pickerData: any) => {
                  if (pickerData.action === google.picker.Action.PICKED) {
                    const selectedDocs = pickerData.docs;
                    let newFiles: File[] = [];
                    let newPreviews: string[] = [];

                    for (const doc of selectedDocs) {
                      if (attachedFiles.length + newFiles.length >= 3) {
                        alert(
                          t("ciroPage.maxFilesWarning") ||
                            "You can only attach up to 3 files."
                        );
                        break;
                      }

                      try {
                        const isGoogleNative = doc.mimeType.startsWith("application/vnd.google-apps.");

                        let fetchUrl = `https://www.googleapis.com/drive/v3/files/${doc.id}?alt=media`;
                        let desiredMimeType = doc.mimeType;
                        
                        // ⭐ CORRECCIÓN QUIRÚRGICA: Manejo de archivos nativos de Google
                        if (isGoogleNative) {
                          // La mayoría de los documentos nativos se pueden exportar a PDF o un formato de Office
                          let exportMimeType = "application/pdf";
                          
                          if (doc.mimeType.includes("document")) {
                            // Si es Google Doc, exportar a DOCX
                            exportMimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"; 
                            desiredMimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
                          } else if (doc.mimeType.includes("spreadsheet")) {
                            // Si es Google Sheet, exportar a XLSX
                            exportMimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
                            desiredMimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
                          } else if (doc.mimeType.includes("presentation")) {
                              // Si es Google Slide, exportar a PPTX
                              exportMimeType = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
                              desiredMimeType = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
                          } else {
                            // Para otros (Drawings, Forms, etc.), usamos PDF como fallback
                            desiredMimeType = "application/pdf";
                          }
                          
                          fetchUrl = `https://www.googleapis.com/drive/v3/files/${doc.id}/export?mimeType=${exportMimeType}`;
                        }
                        // ⭐ FIN CORRECCIÓN

                        // Fetch the file content from Google Drive
                        const fileResponse = await fetch(
                          fetchUrl,
                          {
                            headers: {
                              Authorization: `Bearer ${accessToken}`,
                            },
                          }
                        );

                        if (!fileResponse.ok) {
                          console.error(
                            "Failed to fetch file from Google Drive:",
                            fileResponse.status,
                            fileResponse.statusText,
                            `ID: ${doc.id}, Native: ${isGoogleNative}` // Añadir contexto
                          );
                          // Si es 403, es un error de permiso/exportación
                          if (fileResponse.status === 403) {
                              alert(`Error: No se pudo acceder o exportar el archivo '${doc.name}'. Asegúrate de tener permisos de lectura.`);
                          }
                          continue; // Skip to the next file
                        }

                        const blob = await fileResponse.blob();
                        const file = new File([blob], doc.name, {
                          type: desiredMimeType,
                        });

                        newFiles.push(file);
                        // ⭐ Lógica MODIFICADA para Drive: Intentamos usar el icono de Drive, si no, usamos la lógica de logos.
                        const logoSrc = getLogoSrc(desiredMimeType, doc.name);
                        newPreviews.push(doc.iconUrl || logoSrc || DriveLogo.src);
                        // FIN Lógica MODIFICADA
                      } catch (error) {
                        console.error(
                          "Error fetching or processing file:",
                          error
                        );
                      }
                    }

                    if (newFiles.length > 0) {
                      setAttachedFiles((prev) => [...prev, ...newFiles]);
                      setAttachedFilePreviews((prev) => [
                        ...prev,
                        ...newPreviews,
                      ]);
                    }
                  }
                })
                .build();

              picker.setVisible(true);
            } catch (err) {
              console.error("Error abriendo Google Drive Picker:", err);
              alert("No se pudo abrir Google Drive. Reintenta.");
            }
          })();
          break;
        case "web":
          setAttachedFiles([]);
          setAttachedFilePreviews([]);
          setIsGeneratingImage(false);
          setIsSearchingWeb(true);
          setInputValue(t("Busca en internet") + " ");
          inputRef.current?.focus();
          break;
        case "generate":
          setAttachedFiles([]);
          setAttachedFilePreviews([]);
          setIsGeneratingImage(true);
          setIsSearchingWeb(false);
          setInputValue(t("Genera una imagen") + " ");
          inputRef.current?.focus();
          break;
      }
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = inputRef.current?.value.trim();
    const trimmedValue = value || "";

    if (
      !trimmedValue &&
      attachedFiles.length === 0 &&
      !isGeneratingImage &&
      !isSearchingWeb
    )
      return;

    // The prompt to send is now just the value from the input field
    const promptToSend = trimmedValue;

    onSendMessage(promptToSend, attachedFiles);

    if (inputRef.current) {
      inputRef.current.value = "";
      inputRef.current.style.height = "auto";
      inputRef.current.rows = 1;
    }
    setAttachedFiles([]);
    setAttachedFilePreviews([]);
    setInputValue("");
    setIsGeneratingImage(false);
    setIsSearchingWeb(false);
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
    setAttachedFiles((prev) =>
      prev.filter((_, index) => index !== indexToRemove)
    );
    setAttachedFilePreviews((prev) =>
      prev.filter((_, index) => index !== indexToRemove)
    );
  };

  useEffect(() => {
    if (!loading && !streamingAssistantText && !regeneratingMessage) {
      setAttachedFiles([]);
      setAttachedFilePreviews([]);
      setInputValue("");
      setIsGeneratingImage(false);
      setIsSearchingWeb(false);
      if (inputRef.current) {
        inputRef.current.value = "";
        inputRef.current.style.height = "auto";
        inputRef.current.rows = 1;
      }
    }
  }, [loading, streamingAssistantText, regeneratingMessage]);

  // Lógica para la transcripción de voz (sin cambios)
  const startTranscription = async () => {
    if (
      typeof window === "undefined" ||
      !("webkitSpeechRecognition" in window)
    ) {
      alert("El reconocimiento de voz no es compatible con este navegador.");
      return;
    }

    try {
      await navigator.mediaDevices.getUserMedia({ audio: true });

      const SpeechRecognition = window.webkitSpeechRecognition;
      recognitionRef.current = new SpeechRecognition();

      recognitionRef.current.continuous = true;
      recognitionRef.current.interimResults = true;
      recognitionRef.current.lang = "es-ES";

      setIsRecording(true);
      transcriptRef.current = "";

      recognitionRef.current.onstart = () => {
        setIsTranscribing(true);
      };

      recognitionRef.current.onresult = (event: SpeechRecognitionEvent) => {
        let interimTranscript = "";
        let finalTranscript = "";
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) {
            finalTranscript += event.results[i][0].transcript;
          } else {
            interimTranscript += event.results[i][0].transcript;
          }
        }
        const newInputValue =
          transcriptRef.current + finalTranscript + interimTranscript;
        setInputValue(newInputValue);
        if (inputRef.current) {
          inputRef.current.value = newInputValue;
          inputRef.current.style.height = "auto";
          inputRef.current.style.height = `${inputRef.current.scrollHeight}px`;
        }

        if (finalTranscript) {
          transcriptRef.current += finalTranscript;
        }

        if (silenceTimeoutRef.current) {
          clearTimeout(silenceTimeoutRef.current);
        }
        silenceTimeoutRef.current = setTimeout(() => {
          stopTranscription();
        }, 2000);
      };

      recognitionRef.current.onend = () => {
        setIsTranscribing(false);
        setIsRecording(false);
        if (silenceTimeoutRef.current) {
          clearTimeout(silenceTimeoutRef.current);
        }
      };

      recognitionRef.current.onerror = (event: SpeechRecognitionErrorEvent) => {
        console.error("Error en el reconocimiento de voz:", event.error);
        setIsTranscribing(false);
        setIsRecording(false);
        if (silenceTimeoutRef.current) {
          clearTimeout(silenceTimeoutRef.current);
        }
      };

      recognitionRef.current.start();
    } catch (error) {
      console.error("Error al solicitar permiso para el micrófono:", error);
      alert(
        "No se pudo acceder al micrófono. Por favor, concede los permisos necesarios."
      );
      setIsTranscribing(false);
      setIsRecording(false);
    }
  };

  const stopTranscription = () => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
    }
  };

  const handleMicClick = () => {
    if (isRecording) {
      stopTranscription();
    } else {
      startTranscription();
    }
  };

  const showSendButton =
    inputValue.trim().length > 0 ||
    attachedFiles.length > 0 ||
    isGeneratingImage ||
    isSearchingWeb;
  const showPauseButton =
    loading || streamingAssistantText !== null || regeneratingMessage;

  return (
    <motion.div
      initial={{ y: 0 }}
      animate={{
        y: isInputCentered ? (isMobile ? -250 : -200) : 0,
      }}
      transition={{ type: "spring", stiffness: 100, damping: 20 }}
      style={{
        flexShrink: 0,
        padding: "1rem 0",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        width: "100%",
        position: "relative",
        marginTop: "auto",
        zIndex: 10,
      }}
    >
      <motion.form
        onSubmit={handleFormSubmit}
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          width: isMobile ? "95%" : "60%",
          maxWidth: "800px",
          borderRadius: "2rem",
          border: `1px solid ${borderColor}`,
          boxShadow: "0 4px 15px rgba(0,0,0,0.1)",
          padding: "0.25rem",
          background: darkMode ? "#2d3748" : "#fff",
          justifyContent: "space-between",
          boxSizing: "border-box",
        }}
        animate={{
          paddingTop:
            attachedFiles.length > 0 || isGeneratingImage || isSearchingWeb
              ? "0.75rem"
              : "0.25rem",
        }}
        transition={{
          type: "spring",
          stiffness: 200,
          damping: 25,
        }}
      >
        <input
          type="file"
          ref={fileInputRef}
          onChange={onFileChange}
          style={{ display: "none" }}
          multiple
        />
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flexGrow: 1,
            width: "100%",
          }}
        >
          <AnimatePresence>
            {(attachedFiles.length > 0 ||
              isGeneratingImage ||
              isSearchingWeb) && (
              <motion.div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                  marginBottom: "0.5rem",
                  paddingLeft: "0.5rem",
                  overflow: "hidden",
                }}
                initial={{ height: 0, opacity: 0 }}
                animate={{
                  height: "auto",
                  opacity: 1,
                  marginTop: "0.25rem",
                  marginBottom: "0.5rem",
                }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.3 }}
              >
                {attachedFiles.map((file, index) => {
                    const isImage = file.type.startsWith("image/");
                    const logoSrc = getLogoSrc(file.type, file.name); // Obtenemos la ruta del logo
                    const previewUrl = attachedFilePreviews[index];

                    return (
                        <motion.div
                            key={`preview-${index}`}
                            initial={{ opacity: 0, scale: 0.8 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.8 }}
                            transition={{ duration: 0.2 }}
                            style={{
                                display: "flex",
                                alignItems: "center",
                                padding: "0.4rem 0.6rem",
                                gap: "0.5rem",
                                backgroundColor: darkMode ? "#2d3748" : "#fff",
                                border: `1px solid ${modalBorder}`,
                                borderRadius: "0.5rem",
                                maxWidth: "100%",
                                boxShadow: "0 2px 8px rgba(0,0,0,0.1)",
                            }}
                        >
                            {/* ⭐ Lógica de renderizado MODIFICADA */}
                            {isImage && previewUrl && logoSrc === null ? (
                                <img
                                    src={previewUrl}
                                    alt="Preview"
                                    style={{
                                        width: "24px",
                                        height: "24px",
                                        objectFit: "cover",
                                        borderRadius: "0.25rem",
                                        flexShrink: 0,
                                    }}
                                />
                            ) : logoSrc ? (
                                <ImageNext
                                    src={logoSrc}
                                    alt="File Icon"
                                    width={24}
                                    height={24}
                                    style={{ flexShrink: 0 }} // Asegura que el ícono sea estático
                                />
                            ) : (
                                // Fallback en caso de que ni sea imagen ni tenga logoSrc (debería ser el caso si es JPEG, por ejemplo)
                                <span style={{ fontSize: "1rem", flexShrink: 0 }}>📄</span>
                            )}
                            {/* ⭐ FIN Lógica de renderizado MODIFICADA */}
                            
                            <span
                                style={{
                                    flexGrow: 1,
                                    whiteSpace: "nowrap",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    fontSize: "0.8rem",
                                }}
                            >
                                {file.name}
                            </span>
                            <button
                                type="button"
                                onClick={() => removeFile(index)}
                                style={{
                                    background: "none",
                                    border: "none",
                                    color: darkMode ? darkGreyAccent : textColor,
                                    cursor: "pointer",
                                    padding: "0.1rem",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    borderRadius: "50%",
                                    flexShrink: 0,
                                }}
                                title="Remove attachment"
                            >
                                <XCircle size={14} />
                            </button>
                        </motion.div>
                    );
                })}
                {isGeneratingImage && (
                  <motion.div
                    key="generate-image-tag"
                    initial={{ opacity: 0, scale: 0.8 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.8 }}
                    transition={{ duration: 0.2 }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      padding: "0.4rem 0.6rem",
                      gap: "0.5rem",
                      backgroundColor: imageTagBg,
                      border: `1px solid ${darkMode ? "#6366f1" : "#93c5fd"}`,
                      borderRadius: "0.5rem",
                      maxWidth: "100%",
                      boxShadow: "0 2px 8px rgba(0,0,0,0.1)",
                    }}
                  >
                    <ImageIcon
                      size={18}
                      style={{ flexShrink: 0, color: imageTagColor }}
                    />
                    <span
                      style={{
                        flexGrow: 1,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        fontSize: "0.8rem",
                        color: imageTagColor,
                      }}
                    >
                      {t("Imagen")}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setIsGeneratingImage(false);
                        setInputValue(""); // Also clear the input when the tag is removed
                      }}
                      style={{
                        background: "none",
                        border: "none",
                        color: darkMode ? darkGreyAccent : imageTagColor,
                        cursor: "pointer",
                        padding: "0.1rem",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        borderRadius: "50%",
                        flexShrink: 0,
                      }}
                      title="Remove image generation"
                    >
                      <XCircle size={14} />
                    </button>
                  </motion.div>
                )}
                {isSearchingWeb && (
                  <motion.div
                    key="search-web-tag"
                    initial={{ opacity: 0, scale: 0.8 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.8 }}
                    transition={{ duration: 0.2 }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      padding: "0.4rem 0.6rem",
                      gap: "0.5rem",
                      backgroundColor: searchTagBg,
                      border: `1px solid ${darkMode ? "#6366f1" : "#93c5fd"}`,
                      borderRadius: "0.5rem",
                      maxWidth: "100%",
                      boxShadow: "0 2px 8px rgba(0,0,0,0.1)",
                    }}
                  >
                    <Globe
                      size={18}
                      style={{ flexShrink: 0, color: searchTagColor }}
                    />
                    <span
                      style={{
                        flexGrow: 1,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        fontSize: "0.8rem",
                        color: searchTagColor,
                      }}
                    >
                      {t("Busca")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsSearchingWeb(false)}
                      style={{
                        background: "none",
                        border: "none",
                        color: darkMode ? darkGreyAccent : searchTagColor,
                        cursor: "pointer",
                        padding: "0.1rem",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        borderRadius: "50%",
                        flexShrink: 0,
                      }}
                      title="Remove web search"
                    >
                      <XCircle size={14} />
                    </button>
                  </motion.div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
          <div
            style={{
              display: "flex",
              alignItems: "flex-end",
              width: "100%",
              padding: "0 0.5rem",
            }}
          >
            <button
              type="button"
              onClick={() => setShowAttachModal(!showAttachModal)}
              style={{
                background: "none",
                border: "none",
                color: darkMode ? darkGreyAccent : lightGreyElegant,
                padding: "0.5rem",
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                transition: "background-color 0.2s ease",
                flexShrink: 0,
                marginBottom: "0.2rem",
              }}
              onMouseEnter={(e) =>
                (e.currentTarget.style.backgroundColor = darkMode
                  ? "rgba(255,255,255,0.08)"
                  : "rgba(0,0,0,0.05)")
              }
              onMouseLeave={(e) =>
                (e.currentTarget.style.backgroundColor = "transparent")
              }
              title="Attach file"
            >
              <Plus size={22} />
            </button>
            <div
              style={{
                flex: 1,
                position: "relative",
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                margin: "0 0.5rem",
              }}
            >
              {inputValue.trim().length === 0 &&
                !isRecording &&
                attachedFiles.length === 0 &&
                !isGeneratingImage &&
                !isSearchingWeb && (
                  <span
                    style={{
                      fontSize: "1rem",
                      color: textColor,
                      opacity: 0.7,
                      position: "absolute",
                      left: "0",
                      pointerEvents: "none",
                      paddingLeft: "0.5rem",
                      transition: "opacity 0.2s ease",
                    }}
                  >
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
                style={{
                  width: "100%",
                  flex: 1,
                  padding: "0.7rem 0",
                  borderRadius: "1.5rem",
                  border: "none",
                  fontSize: "1rem",
                  backgroundColor: "transparent",
                  color: textColor,
                  outline: "none",
                  resize: "none",
                  minHeight: "2.4rem",
                  maxHeight: "150px",
                  overflowY: "auto",
                  scrollbarWidth: "thin",
                  scrollbarColor: `${
                    darkMode ? "#4a5568" : "#cbd5e0"
                  } transparent`,
                  textAlign: "left",
                }}
                onInput={(e) => {
                  const target = e.target as HTMLTextAreaElement;
                  setInputValue(target.value);
                  target.style.height = "auto";
                  target.style.height = `${target.scrollHeight}px`;
                }}
                onKeyDown={handleKeyDown}
              />
            </div>
            <AnimatePresence mode="wait">
              {showPauseButton ? (
                <motion.button
                  key="pause"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{
                    type: "tween",
                    ease: "easeInOut",
                    duration: 0.15,
                  }}
                  type="button"
                  onClick={onCancelResponse}
                  disabled={!!regeneratingMessage}
                  style={{
                    background: ciroGradient,
                    color: "#fff",
                    border: "none",
                    width: "40px",
                    height: "40px",
                    padding: "0.6rem",
                    borderRadius: "50%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    boxShadow: "0 4px 10px rgba(0,0,0,0.2)",
                    transition: "all 0.2s ease",
                    flexShrink: 0,
                    marginBottom: "0.2rem",
                  }}
                >
                  <Square size={20} fill="white" strokeWidth={0} />
                </motion.button>
              ) : isRecording ? (
                <motion.button
                  key="stop"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{
                    type: "tween",
                    ease: "easeInOut",
                    duration: 0.15,
                  }}
                  type="button"
                  onClick={handleMicClick}
                  style={{
                    background: ciroGradient,
                    color: "#fff",
                    border: "none",
                    width: "40px",
                    height: "40px",
                    padding: "0.6rem",
                    borderRadius: "50%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    boxShadow: "0 4px 10px rgba(0,0,0,0.2)",
                    transition: "all 0.2s ease",
                    flexShrink: 0,
                    marginBottom: "0.2rem",
                  }}
                >
                  <Square size={20} fill="white" strokeWidth={0} />
                </motion.button>
              ) : showSendButton ? (
                <motion.button
                  key="send"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{
                    type: "tween",
                    ease: "easeInOut",
                    duration: 0.15,
                  }}
                  type="submit"
                  style={{
                    background: ciroGradient,
                    color: "#fff",
                    border: "none",
                    width: "40px",
                    height: "40px",
                    padding: "0.6rem",
                    borderRadius: "50%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    boxShadow: "0 4px 10px rgba(0,0,0,0.2)",
                    transition: "all 0.2s ease",
                    flexShrink: 0,
                    marginBottom: "0.2rem",
                  }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.transform = "scale(1.05)")
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.transform = "scale(1)")
                  }
                  onMouseDown={(e) =>
                    (e.currentTarget.style.transform = "scale(0.95)")
                  }
                  onMouseUp={(e) =>
                    (e.currentTarget.style.transform = "scale(1.05)")
                  }
                >
                  <Send size={20} />
                </motion.button>
              ) : (
                <motion.button
                  key="mic"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{
                    type: "tween",
                    ease: "easeInOut",
                    duration: 0.15,
                  }}
                  type="button"
                  onClick={handleMicClick}
                  style={{
                    background: "none",
                    border: "none",
                    color: darkMode ? darkGreyAccent : lightGreyElegant,
                    width: "40px",
                    height: "40px",
                    padding: "0.5rem",
                    borderRadius: "50%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    transition: "background-color 0.2s ease",
                    flexShrink: 0,
                    marginBottom: "0.2rem",
                  }}
                  onMouseEnter={(e) =>
                    (e.currentTarget.style.backgroundColor = darkMode
                      ? "rgba(255,255,255,0.08)"
                      : "rgba(0,0,0,0.05)")
                  }
                  onMouseLeave={(e) =>
                    (e.currentTarget.style.backgroundColor = "transparent")
                  }
                  title="Voice input"
                >
                  <Mic size={22} />
                </motion.button>
              )}
            </AnimatePresence>
          </div>
        </div>
      </motion.form>
      {showAttachModal && (
        <div
          style={{
            position: "absolute",
            bottom: "calc(100% - 10px)",
            left: isMobile ? "2.5%" : "15%",
            transform: isMobile ? "none" : "translateX(0)",
            backgroundColor: modalBg,
            border: `1px solid ${modalBorder}`,
            borderRadius: "1.5rem",
            boxShadow: "0 4px 15px rgba(0,0,0,0.2)",
            padding: "0.75rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.5rem",
            zIndex: 101,
            minWidth: "160px",
            animation: "fadeInUp 0.3s forwards",
          }}
        >
          <style>{`@keyframes fadeInUp { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }`}</style>
          <button
            onClick={() => handleAttachFile("image")}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.75rem",
              padding: "0.6rem 0.8rem",
              borderRadius: "1rem",
              border: "none",
              background: "none",
              color: textColor,
              fontSize: "0.95rem",
              cursor: "pointer",
              transition: "background-color 0.2s ease",
            }}
            onMouseEnter={(e) =>
              (e.currentTarget.style.backgroundColor = darkMode
                ? "rgba(255,255,255,0.08)"
                : "rgba(0,0,0,0.05)")
            }
            onMouseLeave={(e) =>
              (e.currentTarget.style.backgroundColor = "transparent")
            }
          >
            <ImageIcon size={20} /> Insertar archivo
          </button>
          <button
            onClick={() => handleAttachFile("drive")}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.75rem",
              padding: "0.6rem 0.8rem",
              borderRadius: "1rem",
              border: "none",
              background: "none",
              color: textColor,
              fontSize: "0.95rem",
              cursor: "pointer",
              transition: "background-color 0.2s ease",
            }}
            onMouseEnter={(e) =>
              (e.currentTarget.style.backgroundColor = darkMode
                ? "rgba(255,255,255,0.08)"
                : "rgba(0,0,0,0.05)")
            }
            onMouseLeave={(e) =>
              (e.currentTarget.style.backgroundColor = "transparent")
            }
          >
            <ImageNext
              src={DriveLogo}
              alt="Google Drive Logo"
              style={{
                display: "block",
                maxWidth: "20px",
                height: "auto",
              }}
            />{" "}
            Añadir desde Drive
          </button>
          <button
            onClick={() => handleAttachFile("web")}
            disabled={
              attachedFiles.length > 0 || isGeneratingImage || isSearchingWeb
            }
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.75rem",
              padding: "0.6rem 0.8rem",
              borderRadius: "1rem",
              border: "none",
              background: "none",
              color:
                attachedFiles.length > 0 || isGeneratingImage || isSearchingWeb
                  ? darkMode
                    ? "#6b7280"
                    : "#d1d5db"
                  : textColor,
              fontSize: "0.95rem",
              cursor:
                attachedFiles.length > 0 || isGeneratingImage || isSearchingWeb
                  ? "not-allowed"
                  : "pointer",
              transition: "background-color 0.2s ease",
            }}
            onMouseEnter={(e) => {
              if (
                !(
                  attachedFiles.length > 0 ||
                  isGeneratingImage ||
                  isSearchingWeb
                )
              )
                e.currentTarget.style.backgroundColor = darkMode
                  ? "rgba(255,255,255,0.08)"
                  : "rgba(0,0,0,0.05)";
            }}
            onMouseLeave={(e) => {
              if (
                !(
                  attachedFiles.length > 0 ||
                  isGeneratingImage ||
                  isSearchingWeb
                )
              )
                e.currentTarget.style.backgroundColor = "transparent";
            }}
          >
            <Globe size={20} /> Búsqueda por internet
          </button>
          <button
            onClick={() => handleAttachFile("generate")}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.75rem",
              padding: "0.6rem 0.8rem",
              borderRadius: "1rem",
              border: "none",
              background: "none",
              color: textColor,
              fontSize: "0.95rem",
              cursor: "pointer",
              transition: "background-color 0.2s ease",
            }}
            onMouseEnter={(e) =>
              (e.currentTarget.style.backgroundColor = darkMode
                ? "rgba(255,255,255,0.08)"
                : "rgba(0,0,0,0.05)")
            }
            onMouseLeave={(e) =>
              (e.currentTarget.style.backgroundColor = "transparent")
            }
          >
            <ImageIcon size={20} /> Generar Imagen
          </button>
        </div>
      )}
    </motion.div>
  );
}