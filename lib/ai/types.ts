// lib/ai/types.ts
// Este archivo es el corazón del sistema de tipos. ¡Asegúrate de que esté actualizado!

import type { ChatCompletionTool, ChatCompletionMessageToolCall } from 'openai/resources/chat/completions'; // ⭐ Mantenemos y usamos estos tipos

// ⭐ NUEVO ROL 'tool'
export type Role = 'system' | 'user' | 'assistant' | 'tool' | 'sofia' | 'ciro' | 'echo' | 'mara' | 'tariq' | 'thalia';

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

// Estructura de un mensaje de chat (ADAPTADA PARA TOOL_CALLS)
// Es crucial que esta estructura refleje lo que la API de OpenAI espera para los mensajes.
export type ChatMessage = {
  role: Role;
  // 'content' ahora puede ser 'null' si hay 'tool_calls' (en el rol 'assistant')
  // o si es un mensaje de 'tool'
  content: string | ContentPart[] | null; // ⭐ Permite 'null' o ContentPart[] para flexibilidad

  // ⭐ PROPIEDADES ESPECÍFICAS PARA TOOL_CALLS
  tool_calls?: ChatCompletionMessageToolCall[]; // Presente cuando role es 'assistant' y se invocan herramientas

  // ⭐ PROPIEDADES ESPECÍFICAS PARA RESPUESTAS DE HERRAMIENTAS
  tool_call_id?: string; // Presente cuando role es 'tool'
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

// Re-exportamos los tipos de OpenAI para facilitar el uso en otros archivos
export type { ChatCompletionTool, ChatCompletionMessageToolCall };