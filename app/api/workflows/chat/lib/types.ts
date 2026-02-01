// app/api/chat/lib/types.ts
// ============================================================
// 📦 TIPOS CENTRALIZADOS PARA EL SISTEMA DE CHAT UNIFICADO.
// ============================================================

// ------------------------------------------------------------
// Intenciones de Ciro
// ------------------------------------------------------------
export type CiroIntent = 'tool_call' | 'fast_question' | 'context_question';

// ------------------------------------------------------------
// Mensajes de Chat
// ------------------------------------------------------------
export interface ChatMessage {
  role: 'user' | 'assistant' | 'model' | 'system';
  content: string | ContentPart[];
}

export interface ContentPart {
  type: 'text' | 'image';
  text?: string;
  data?: string;
  mimeType?: string;
}

// ------------------------------------------------------------
// Archivos Adjuntos
// ------------------------------------------------------------
export interface FileAttachment {
  base64: string;
  name: string;
  type: string;
}

// ------------------------------------------------------------
// Request del Chat
// ------------------------------------------------------------
export interface ChatRequest {
  prompt: string;
  userId: string;
  assistantId?: string;
  history: ChatMessage[];
  files?: FileAttachment[];
  workflowId?: string;
  // Modal confirmation flow (para acciones que requieren confirmación)
  isModalConfirmation?: boolean;
  isModalCancelled?: boolean;
  confirmedAction?: {
    functionName: string;
    arguments: Record<string, unknown>;
  };
}

// ------------------------------------------------------------
// RAG (Retrieval Augmented Generation)
// ------------------------------------------------------------
export interface RAGContext {
  chunks: RAGChunk[];
  queryEmbedding: number[];
}

export interface RAGChunk {
  document_id: string;
  content: string;
  similarity: number;
  type: string;
  category?: string;
  source?: string;
  estimated_tokens?: number;
  metadata?: Record<string, unknown>;
}

// ------------------------------------------------------------
// Workflows
// ------------------------------------------------------------
export interface WorkflowTrigger {
  workflowId: string;
  userId: string;
  logChannel: string;
}

// ------------------------------------------------------------
// Streaming
// ------------------------------------------------------------
export interface StreamConfig {
  encoder: TextEncoder;
  controller: ReadableStreamDefaultController;
  logChannel?: string;
}

// ------------------------------------------------------------
// Gemini Configuration
// ------------------------------------------------------------
export interface GeminiThinkingConfig {
  thinkingBudget: number; // 0-24576 tokens
}

export interface GeminiGenerationConfig {
  temperature?: number;
  maxOutputTokens?: number;
  thinkingConfig?: GeminiThinkingConfig;
}

// ------------------------------------------------------------
// Constantes
// ------------------------------------------------------------
export const STREAM_TERMINATOR = "|||WORKFLOW_FINISHED|||";
export const WORKFLOW_START_MARKER = "___WORKFLOW_START___";
export const WORKFLOW_END_MARKER = "___WORKFLOW_END___";
export const MAX_CONTEXT_CHARS = 100000;
export const DEFAULT_RAG_TOP_K = 5;
export const DEFAULT_SIMILARITY_THRESHOLD = 0.15;

// Keywords que el frontend usa para detectar logs de ejecución
// (mantenemos compatibilidad con ChatCiro.tsx)
export const EXECUTION_LOG_KEYWORDS = [
  "___WORKFLOW_START___",
  "___WORKFLOW_END___",
  "___EXECUTION_LOGS_START___",
  "___EXECUTION_LOGS_END___",
  "Conexión establecida",
  "Recibiendo señales",
  "Iniciando:",
  "Detenido:",
  "Misión cumplida",
  "workflow-executor",
  "🎬",
  "⚙️",
  "✅",
  "❌",
  "✨"
];
