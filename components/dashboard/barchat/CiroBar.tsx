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

// AÑADE ESTA LÍNEA para que TypeScript reconozca el objeto 'google'
declare const google: any;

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

// INTERFAZ CORREGIDA
// El componente padre ahora recibirá un array de AttachedItem[]
interface CiroBarProps {
  loading: boolean;
  streamingAssistantText: string | null;
  regeneratingMessage: { id: number; content: string } | null;
  isInputCentered: boolean;
  hasSentFirstMessage: boolean;
  isMobile: boolean;
  t: (key: string) => string;
  onSendMessage: (prompt: string, attachedItems: AttachedItem[]) => void;
  onCancelResponse: () => void;
}

// NUEVO TIPO DE DATO: Unifica la información de archivo y vista previa
interface AttachedItem {
  name: string;
  file: File | { id: string; mimeType: string; driveUrl: string }; // 'any' ya no es necesario
  previewUrl: string;
}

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

  // ESTADO CORREGIDO: Unificado para archivos y vistas previas
  const [attachedItems, setAttachedItems] = useState<AttachedItem[]>([]);

  const [showAttachModal, setShowAttachModal] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [isSearchingWeb, setIsSearchingWeb] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);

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

  // Lógica de archivo local que ahora usa el estado unificado
  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    let newItems: AttachedItem[] = [];

    for (const file of files) {
      if (attachedItems.length + newItems.length >= 3) {
        alert(
          t("ciroPage.maxFilesWarning") || "You can only attach up to 3 files."
        );
        break;
      }

      if (file.type.startsWith("image/")) {
        if (file instanceof Blob) {
          const reader = new FileReader();
          reader.onloadend = () => {
            setAttachedItems((prev) => [
              ...prev,
              {
                name: file.name,
                file: file,
                previewUrl: reader.result as string,
              },
            ]);
          };
          reader.readAsDataURL(file); // Aquí es correcto porque 'file' es un Blob
        } else {
          // Es un archivo de Drive, ya tenemos la previewUrl
          setAttachedItems((prev) => [
            ...prev,
            {
              name: file.name,
              file: file,
              previewUrl: file.previewUrl,
            },
          ]);
        }
      } else {
        newItems.push({ name: file.name, file: file, previewUrl: "" });
      }
    }
    if (newItems.length > 0) {
      setAttachedItems((prev) => [...prev, ...newItems]);
    }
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
          fileInputRef.current.accept =
            "image/png, image/jpeg, image/gif, image/webp";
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
                .setCallback((pickerData: any) => {
                  if (pickerData.action === google.picker.Action.PICKED) {
                    const selectedDocs = pickerData.docs;
                    let newItems: AttachedItem[] = [];

                    for (const doc of selectedDocs) {
                      if (attachedItems.length + newItems.length >= 3) {
                        alert(
                          t("ciroPage.maxFilesWarning") ||
                            "You can only attach up to 3 files."
                        );
                        break;
                      }

                      // CORREGIDO: Se añade directamente al estado unificado
                      newItems.push({
                        name: doc.name,
                        file: {
                          id: doc.id,
                          mimeType: doc.mimeType,
                          driveUrl: doc.url,
                        },
                        previewUrl: doc.iconUrl || DriveLogo.src,
                      });
                    }

                    if (newItems.length > 0) {
                      setAttachedItems((prev) => [...prev, ...newItems]);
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
          setIsGeneratingImage(false);
          setAttachedItems([]);
          setInputValue(t("Busca en internet") + " ");
          setIsSearchingWeb(true);
          inputRef.current?.focus();
          break;
        case "generate":
          setAttachedItems([]);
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
      attachedItems.length === 0 &&
      !isGeneratingImage &&
      !isSearchingWeb
    )
      return;

    // ✨ CORRECCIÓN CLAVE: Pasamos el array completo 'attachedItems'
    // en lugar de mapearlo para extraer solo la propiedad 'file'.
    // onSendMessage ahora debe manejar el array AttachedItem[].
    onSendMessage(trimmedValue, attachedItems);

    if (inputRef.current) {
      inputRef.current.value = "";
      inputRef.current.style.height = "auto";
      inputRef.current.rows = 1;
    }
    setAttachedItems([]);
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
    setAttachedItems((prev) =>
      prev.filter((_, index) => index !== indexToRemove)
    );
  };

  useEffect(() => {
    if (!loading && !streamingAssistantText && !regeneratingMessage) {
      setAttachedItems([]);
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

  // Lógica para la transcripción de voz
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
    attachedItems.length > 0 ||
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
            attachedItems.length > 0 || isGeneratingImage || isSearchingWeb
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
            {(attachedItems.length > 0 ||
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
                {attachedItems.map((item, index) => (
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
                    {item.previewUrl ? (
                      <img
                        src={item.previewUrl}
                        alt="Preview"
                        style={{
                          width: "24px",
                          height: "24px",
                          objectFit: "cover",
                          borderRadius: "0.25rem",
                          flexShrink: 0,
                        }}
                      />
                    ) : (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke={primaryColor}
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        style={{ flexShrink: 0 }}
                      >
                        <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"></path>
                        <polyline points="14 2 14 8 20 8"></polyline>
                      </svg>
                    )}
                    <span
                      style={{
                        flexGrow: 1,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        fontSize: "0.8rem",
                      }}
                    >
                      {item.name}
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
                ))}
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
                      {t("Genera una imagen")}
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
                attachedItems.length === 0 &&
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
            <ImageIcon size={20} /> Insertar imagen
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
              attachedItems.length > 0 || isGeneratingImage || isSearchingWeb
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
                attachedItems.length > 0 || isGeneratingImage || isSearchingWeb
                  ? darkMode
                    ? "#6b7280"
                    : "#d1d5db"
                  : textColor,
              fontSize: "0.95rem",
              cursor:
                attachedItems.length > 0 || isGeneratingImage || isSearchingWeb
                  ? "not-allowed"
                  : "pointer",
              transition: "background-color 0.2s ease",
            }}
            onMouseEnter={(e) => {
              if (
                !(
                  attachedItems.length > 0 ||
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
                  attachedItems.length > 0 ||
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
