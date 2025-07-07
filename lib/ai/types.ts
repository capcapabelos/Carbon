// lib/ai/types.ts
// Este archivo es el corazón del sistema de tipos. ¡Asegúrate de que esté actualizado!

import type { ChatCompletionTool } from 'openai/resources/chat/completions'; // ⭐ NUEVA IMPORTACIÓN: Necesaria para tipar las herramientas

export type Role = 'system' | 'user' | 'assistant' | 'sofia' | 'ciro' | 'echo' | 'mara' | 'tariq' | 'thalia';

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
  // ⭐ POSIBLE ADICIÓN FUTURA: Propiedades para tool_calls y tool_outputs si decides manejarlos en ChatMessage
  // tool_calls?: ChatCompletionTool[];
  // tool_call_id?: string;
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

// ⭐ NUEVA EXPORTACIÓN: Si quieres usar ChatCompletionTool en otros archivos
export type { ChatCompletionTool };