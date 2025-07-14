// lib/ai/types.ts

// Este archivo es el corazón del sistema de tipos. ¡Asegúrate de que esté actualizado!


export type Role = 'system' | 'user' | 'assistant' | 'sofia' | 'ciro' | 'echo' | 'mara' | 'tariq' | 'thalia'; // Roles de los asistentes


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

// ⭐⭐⭐ Interfaz que representa un fragmento de información del "Brain" con su vector de embedding ⭐⭐⭐
// Es crucial que esta interfaz refleje las propiedades que recuperas de tu tabla 'brain_items'
export interface ChunkWithVector {
  document_id: string; // ✅ Identificador único del fragmento de documento (TEXTO, como en brain_items.id)
  content: string;     // Contenido del fragmento (el texto real)
  embedding: number[]; // El vector de embedding asociado al contenido
  similarity: number;  // La puntuación de similitud (relevancia) con la query del usuario
  type: string | null;   // Tipo de contenido (ej. 'text', 'link', 'file')
  category: string | null; // Categoría del contenido
  source: string | null; // Fuente de donde proviene el contenido
  estimated_tokens: number | null; // Estimación de tokens del contenido
  // Asegúrate de que si hay otras columnas en 'public.brain_items' que tu `searchRelevantChunks`
  // recupera y que vas a usar, estén incluidas aquí.
}

// ⭐⭐⭐ Interfaz para el resultado de una búsqueda en el "Brain" ⭐⭐⭐
// Combina los chunks encontrados y el embedding de la query
export interface SearchResult {
  chunks: ChunkWithVector[]; // Array de los fragmentos de Brain encontrados y filtrados
  queryEmbedding: number[];  // El vector de embedding de la consulta original del usuario
}