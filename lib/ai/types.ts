// lib/ai/types.ts
// Asegúrate de que este archivo esté SINCronizado con las últimas definiciones que usamos con Sofía.

export type Role = 'system' | 'user' | 'assistant' | 'sofia' | 'ciro'; // ⭐ Asegúrate de que 'ciro' esté aquí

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