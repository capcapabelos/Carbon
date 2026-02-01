// app/api/chat/lib/index.ts
// ============================================================
// 📦 EXPORTS CENTRALIZADOS PARA EL SISTEMA DE CHAT.
// ============================================================

// ------------------------------------------------------------
// Types
// ------------------------------------------------------------
export * from './types';

// ------------------------------------------------------------
// RAG (Base de Conocimiento)
// ------------------------------------------------------------
export { 
  searchBrain, 
  formatRAGContext, 
  shouldSearchRAG,
  estimateRAGTokens,
  filterChunksByType,
} from './rag';

// ------------------------------------------------------------
// Files (Procesamiento de Archivos)
// ------------------------------------------------------------
export { 
  processAttachments, 
  prepareImagesForGemini,
  estimateFileTokens,
  isFileSupported,
  getSupportedFileTypes,
} from './files';

// ------------------------------------------------------------
// History (Gestión de Historial)
// ------------------------------------------------------------
export { 
  convertToPromptHistory, 
  compressHistory, 
  filterInternalMessages,
  calculateTokenBudget,
  generateHistorySummary,
  TOKEN_LIMITS,
} from './history';

// ------------------------------------------------------------
// Commands (Comandos Slash)
// ------------------------------------------------------------
export { 
  processCommands, 
  getAvailableCommands, 
  BUILTIN_COMMANDS,
  createPreset,
  deletePreset,
} from './commands';

// ------------------------------------------------------------
// Streaming (Gemini + Redis)
// ------------------------------------------------------------
export { 
  createUnifiedStream, 
  createSimpleStream,
  createLogChannel, 
  triggerWorkflow, 
  stringToStream,
  isStreamActive,
  STREAM_HEADERS,
} from './streaming';

// ------------------------------------------------------------
// Prompts (System Prompts + Clasificación)
// ------------------------------------------------------------
export {
  buildSystemPrompt,
  classifyIntentFast,
  getThinkingConfig,
  buildFinalPrompt,
  selectModel,
  getTemperature,
  getMaxOutputTokens,
} from './prompts';
