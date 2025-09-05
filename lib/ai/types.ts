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
  content: string;     // Contenido del fragmento (el texto real)
  embedding: number[]; // El vector de embedding asociado al contenido
  similarity: number;  // La puntuación de similitud (relevancia) con la query del usuario
  type: 'text' | 'link' | 'file' | 'tool_definition' | string; // ✅ Añadido 'tool_definition' y `string` para flexibilidad
  category: string | null; // Categoría del contenido
  source: string | null; // Fuente de donde proviene el contenido
  estimated_tokens: number | null; // Estimación de tokens del contenido
  metadata?: Record<string, any>; // ✅ CRÍTICO: Añadido para almacenar el nombre de la herramienta
}

// ⭐⭐⭐ Interfaz para el resultado de una búsqueda en el "Brain" ⭐⭐⭐
export interface SearchResult {
  chunks: ChunkWithVector[]; // Array de los fragmentos de Brain encontrados y filtrados
  queryEmbedding: number[];  // El vector de embedding de la consulta original del usuario
}

// ⭐⭐ NUEVA INTERFAZ: Para el estado del modal de acción (MOVIDO AQUÍ) ⭐⭐
export interface ActionModalState {
  type: 'modal_action';
  functionName: string; // El nombre de la función (ej: 'createGoogleCalendarEvent')
  arguments: any; // Los argumentos originales de la función
  result?: any;  // ⭐ CAMBIO QUIRÚRGICO: Hacer 'result' opcional aquí (añadiendo '?') ⭐
}