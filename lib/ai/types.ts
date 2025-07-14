// lib/ai/types.ts

// Este archivo es el corazón del sistema de tipos. ¡Asegúrate de que esté actualizado!


export type Role = 'system' | 'user' | 'assistant' | 'sofia' | 'ciro' | 'echo' | 'mara' | 'tariq' | 'thalia'; // ⭐ ¡Añadido 'thalia' aquí!


// Unión discriminada para el contenido multimodal
export type ContentPart =
  | { type: 'text'; text: string; }
  | {
      type: 'image_url';
      image_url: {
        url: string; // Puede ser una URL pública o una Base64 Data URL
        detail?: 'auto' | 'low' | 'high';
      };
    };

// Estructura de un mensaje de chat
export type ChatMessage = {
  role: Role;
  content: string | ContentPart[]; // Puede ser string o array de ContentPart
};

// Intención de la IA, con el modelo gpt-4o para imágenes
export type AiIntent = {
  tool: string;
  model?: 'gpt-4' | 'gpt-3.5-turbo' | 'gpt-4o'; // gpt-4o es clave para visión
};

// Tipo para el archivo adjunto desde el frontend
export interface AttachedFile {
  base64: string;
  name: string;
  type: string;
}

// ⭐⭐⭐ CORRECCIÓN QUIRÚRGICA: Añadimos la interfaz ChunkWithVector aquí ⭐⭐⭐
// Esta interfaz representa un chunk de información de tu "Brain" junto con su vector de embedding.
// Asegura que la propiedad 'id' existe, que es necesaria para las restricciones de acceso.
export interface ChunkWithVector {
  id: string; // ✅ CRÍTICO: El ID del brain_item, debe ser string para los UUIDs de Supabase
  content: string;
  embedding: number[]; // El vector de embedding del chunk
  score?: number; // La puntuación de relevancia del chunk (opcional, calculada en searchRelevantChunks)
  // Añade aquí cualquier otra propiedad relevante que tus chunks del Brain tengan.
  // Por ejemplo: source?: string; type?: string; title?: string; etc.
  // Asegúrate de que las propiedades que usas de los chunks (como 'id') están definidas aquí.
}