// '@/lib/ai/types.ts'

export type Role = 'system' | 'user' | 'assistant' | 'sofia';

// ⭐ CORRECTED ContentPart for Discriminated Union
export type ContentPart =
  | { type: 'text'; text: string; } // When type is 'text', 'text' must exist, 'image_url' must NOT.
  | {
      type: 'image_url'; // When type is 'image_url', 'image_url' must exist, 'text' must NOT.
      image_url: {
        url: string; // Puede ser una URL pública o una Base64 Data URL (ej. "data:image/png;base64,...")
        detail?: 'auto' | 'low' | 'high'; // Calidad de la imagen para modelos de visión (opcional)
      };
    };

// ⭐ ACTUALIZADO: ChatMessage ahora permite 'content' como string o un array de ContentPart
export type ChatMessage = {
  role: Role;
  content: string | ContentPart[];
};

// ⭐ ACTUALIZADO: AiIntent para incluir el nuevo modelo 'gpt-4o'
export type AiIntent = {
  tool: string;
  model?: 'gpt-4' | 'gpt-3.5-turbo' | 'gpt-4o'; // Añadimos 'gpt-4o' como una opción de modelo
};

// ⭐ NUEVO TIPO: Para el archivo adjunto que se envía desde el frontend
export interface AttachedFile {
  base64: string; // La cadena Base64 del archivo
  name: string;   // El nombre del archivo
  type: string;   // El tipo MIME del archivo (ej. 'image/png', 'application/pdf')
}