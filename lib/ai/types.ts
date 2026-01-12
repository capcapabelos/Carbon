// lib/ai/types.ts

// Este archivo es el corazón del sistema de tipos. ¡Asegúrate de que esté actualizado!

export type Role = 'system' | 'user' | 'assistant' | 'sofia' | 'ciro' | 'echo' | 'mara' | 'tariq' | 'thalia' | 'tool'; // Roles de los asistentes. ⭐ Añadido 'tool' para mensajes de herramientas ⭐

// Unión discriminada para el contenido multimodal de un mensaje (texto, imágenes)
export type ContentPart =
  | { type: 'text'; text: string; }
  | {
      type: 'image_url';
      image_url: {
        url: string; // Puede ser una URL pública o una Base64 Data URL
        detail?: 'auto' | 'low' | 'high'; // Detalle de la imagen para modelos de visión
      };
    };

// Estructura de un mensaje de chat genérico
export type ChatMessage = {
  role: Role;
  content: string | ContentPart[]; // El contenido puede ser una cadena o un array de partes multimodales
  name?: string; // `name` es opcional y se usa para el rol 'tool'
  tool_call_id?: string; // ⭐ AÑADIDO: ID de la llamada a herramienta para mensajes de tipo 'tool' ⭐
  // ⭐⭐ MODIFICACIÓN QUIRÚRGICA: Añadida propiedad 'timestamp' opcional para ordenación y contexto
  timestamp?: number;
};

// Tipo que describe la intención detectada por la IA (para selección de modelo o herramienta)
export type AiIntent = {
  tool: string; // Nombre de la herramienta o intención general
  model?: 'gpt-4' | 'gpt-3.5-turbo' | 'gpt-4o'; // Modelo de IA sugerido (gpt-4o para capacidades de visión)
};

// Interfaz para un archivo adjunto enviado desde el frontend (ej. para imágenes)
export interface AttachedFile {
  base64: string; // Contenido del archivo en Base64
  name: string; // Nombre del archivo
  type: string; // Tipo MIME del archivo (ej. 'image/png')
}

// ⭐⭐ NUEVA INTERFAZ: Para mensajes que se van a resumir o procesar sin partes complejas (para historial de chat) ⭐⭐
export interface SummarizeMessage {
  role: 'user' | 'assistant';
  content: string;
}

// ⭐⭐⭐ MODIFICACIÓN QUIRÚRGICA ⭐⭐⭐
// Interfaz que representa un fragmento de información del "Brain" con su vector de embedding
export interface ChunkWithVector {
  document_id: string; // ✅ Identificador único del fragmento de documento (UUID guardado como string)
  content: string;     // Contenido del fragmento (el texto real)
  embedding: number[]; // El vector de embedding asociado al contenido
  similarity: number;  // La puntuación de similitud (relevancia) con la query del usuario
  type: 'text' | 'link' | 'file' | 'tool_definition' | string; // ✅ Añadido 'tool_definition' y `string` para flexibilidad
  category: string | null; // Categoría del contenido
  source: string | null; // Fuente de donde proviene el contenido
  estimated_tokens: number | null; // Estimación de tokens del contenido
  metadata?: Record<string, any>; // ✅ CRÍTICO: Añadido para almacenar el nombre de la herramienta
}

// ⭐⭐⭐ Interfaz para el resultado de una búsqueda en el "Brain" ⭐⭐⭐
export interface SearchResult {
  chunks: ChunkWithVector[]; // Array de los fragmentos de Brain encontrados y filtrados
  queryEmbedding: number[];  // El vector de embedding de la consulta original del usuario
}

// ⭐⭐ NUEVA INTERFAZ: Para el estado del modal de acción (MOVIDO AQUÍ) ⭐⭐
export interface ActionModalState {
  type: 'modal_action';
  functionName: string; // El nombre de la función (ej: 'createGoogleCalendarEvent')
  arguments: any; // Los argumentos originales de la función
  result?: any;  // ⭐ CAMBIO QUIRÚRGICO: Hacer 'result' opcional aquí (añadiendo '?') ⭐
}

// ============================================
// 🔗 WORKFLOW & DATA CHAINING TYPES
// ============================================

/**
 * Estado de un workflow
 */
export type WorkflowStatus = 
  | 'draft'                // Borrador inicial
  | 'needs_configuration'  // Requiere configuración de parámetros
  | 'pending'              // Listo para ejecutar
  | 'running'              // En ejecución
  | 'completed'            // Completado exitosamente
  | 'failed'               // Falló durante ejecución
  | 'cancelled';           // Cancelado por el usuario

/**
 * Estado de un step individual
 */
export type StepStatus = 
  | 'incomplete'  // No está configurado
  | 'complete'    // Configurado y listo
  | 'pending'     // En cola para ejecutar
  | 'running'     // Ejecutándose
  | 'success'     // Completado exitosamente
  | 'error';      // Falló

/**
 * Step normalizado de un workflow
 */
export interface WorkflowStep {
  technical_action: string;           // Nombre técnico de la acción/tool
  params: Record<string, any>;        // Parámetros de la acción
  display_title: string;              // Título para mostrar en UI
  human_description: string;          // Descripción legible
  status: StepStatus;                 // Estado del step
  missing_params?: ParamMetadata[];   // Metadata de parámetros faltantes
}

/**
 * Metadata de un parámetro
 */
export interface ParamMetadata {
  key: string;              // Nombre del parámetro
  type: string;             // Tipo del parámetro (string, number, etc)
  required: boolean;        // Si es requerido
  description?: string;     // Descripción del parámetro
  enum?: string[];          // Valores enum si aplica
}

/**
 * Token de data chaining parseado
 */
export interface DataChainingToken {
  raw: string;              // Token completo: {{step_0.output.id}}
  stepIndex: number;        // Índice del step referenciado
  outputPath: string;       // Path del output: id, data.user.email, etc.
  isValid: boolean;         // Si el token es válido
}

/**
 * Contexto de ejecución de un step
 */
export interface StepExecutionContext {
  step_index: number;                    // Índice del step
  step_id: string;                       // ID del step
  action: string;                        // Nombre de la acción ejecutada
  status: 'success' | 'error' | 'pending'; // Estado de la ejecución
  detail: any;                           // Resultado/output de la ejecución
  used_params?: Record<string, any>;     // Parámetros usados en la ejecución
  attempts?: number;                     // Número de intentos
  timestamp: string;                     // Timestamp de ejecución
}

/**
 * Workflow completo
 */
export interface Workflow {
  id: string;                           // ID único del workflow
  user_id: string;                      // ID del usuario propietario
  title: string;                        // Título del workflow
  description?: string;                 // Descripción opcional
  steps: WorkflowStep[];                // Array de steps
  status: WorkflowStatus;               // Estado del workflow
  created_at: string;                   // Fecha de creación
  updated_at: string;                   // Fecha de última actualización
  metadata?: WorkflowMetadata;          // Metadata adicional
}

/**
 * Metadata del workflow
 */
export interface WorkflowMetadata {
  last_configured_at?: string;          // Última configuración
  is_ready_for_execution?: boolean;     // Si está listo para ejecutar
  step_count?: number;                  // Número de steps
  execution_results?: StepExecutionContext[]; // Resultados de ejecución
  current_step_index?: number;          // Step actual en ejecución
  executed_at?: string;                 // Timestamp de ejecución
  success?: boolean;                    // Si la ejecución fue exitosa
  normalization_applied?: boolean;      // Si se aplicó normalización
  update_version?: string;              // Versión de actualización
}

/**
 * Resultado de validación
 */
export interface ValidationResult {
  valid: boolean;           // Si la validación pasó
  warning?: string;         // Mensaje de warning (no bloquea)
  error?: string;           // Mensaje de error (bloquea)
}

/**
 * Campo de output disponible
 */
export interface OutputField {
  path: string;             // Path del campo (ej: data.user.email)
  type: string;             // Tipo del campo
  sample: string;           // Valor de ejemplo (truncado)
  isArray: boolean;         // Si es un array
}

/**
 * Metadata de un campo de output
 */
export interface OutputMetadata {
  path: string;             // Path del campo
  type: string;             // Tipo del campo
  sample: any;              // Valor de ejemplo
  isArray?: boolean;        // Si es un array
}

/**
 * Información de conexiones de un step
 */
export interface StepConnectionInfo {
  hasConnections: boolean;              // Si tiene conexiones activas
  connectedParams: string[];            // Nombres de parámetros conectados
  tokens: string[];                     // Tokens usados
}

/**
 * Información legible de un token
 */
export interface ReadableTokenInfo {
  title: string;            // Título del step origen
  subtitle: string;         // Nombre del campo
  stepIndex: number;        // Índice del step (1-based para UI)
  rawToken: string;         // Token original
}

/**
 * Preferencia de usuario aprendida
 */
export interface UserPreference {
  user_id: string;              // ID del usuario
  technical_action: string;     // Acción técnica
  param_key: string;            // Key del parámetro
  last_value: string;           // Último valor usado
  updated_at: string;           // Última actualización
}

/**
 * Props para ConnectionPicker
 */
export interface ConnectionPickerProps {
  targetField: string;                      // Campo objetivo
  targetType: string;                       // Tipo esperado
  previousSteps: WorkflowStep[];            // Steps anteriores disponibles
  executionResults?: StepExecutionContext[]; // Resultados de ejecución
  onSelect: (token: string) => void;        // Callback de selección
  currentValue: string;                     // Valor actual
  paramMetadata?: ParamMetadata;            // Metadata del parámetro
  onShowHelp?: () => void;                  // Callback de ayuda
}

/**
 * Props para ConnectionChip
 */
export interface ConnectionChipProps {
  token: string;                            // Token de la conexión
  previousSteps: WorkflowStep[];            // Steps anteriores
  onRemove: () => void;                     // Callback de remoción
  showPreview?: boolean;                    // Si mostrar preview
  previewValue?: any;                       // Valor preview
  executionResults?: StepExecutionContext[]; // Resultados de ejecución
}

/**
 * Opciones para useDataChaining
 */
export interface UseDataChainingOptions {
  keepBackup?: boolean;                     // Si mantener backup de valores
  onChange?: (stepIndex: number, paramKey: string, value: any) => void; // Callback de cambio
  autoValidate?: boolean;                   // Validar automáticamente
  onValidationWarning?: (warning: string) => void; // Callback de warning
}

/**
 * Return type de useDataChaining
 */
export interface UseDataChainingReturn {
  updateStepParam: (stepIndex: number, paramKey: string, value: any) => void;
  getReadableToken: (token: string, previousSteps: WorkflowStep[]) => ReadableTokenInfo | null;
  paramBackups: Record<string, string>;
  validateConnectionWrapper: (targetParam: ParamMetadata, sourceOutput: OutputMetadata) => ValidationResult;
  clearBackups: () => void;
  getBackup: (stepIndex: number, paramKey: string) => string | undefined;
  restoreBackup: (stepIndex: number, paramKey: string) => string | undefined;
}

/**
 * Campo disponible para conectar
 */
export interface AvailableOutputField {
  stepIndex: number;        // Step origen
  stepTitle: string;        // Título del step
  fieldPath: string;        // Path del campo
  fieldType: string;        // Tipo del campo
  sampleValue: string;      // Valor de ejemplo
  token: string;            // Token completo para usar
  isArrayItem: boolean;     // Si está en un array
}

/**
 * Configuración de preview
 */
export interface ConnectionPreviewConfig {
  enabled: boolean;         // Si mostrar preview
  maxLength?: number;       // Máximo de caracteres
  showType?: boolean;       // Si mostrar tipo
}