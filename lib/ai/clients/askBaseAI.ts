// lib/ai/clients/askBaseAI.ts
import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent, ChatMessage, ContentPart } from '@/lib/ai/types';

// Interfaz para los archivos adjuntos (se asume que existe en '@/lib/ai/types' o similar)
// Si no existe, deberías definirla en un archivo de tipos común.
interface AttachedFile {
  base64: string;
  name: string;
  type: string;
}

// Interfaz para las herramientas (se asume que existe en '@/lib/ai/tools/availableTools' o similar)
// Si no existe, deberías definirla en un archivo de tipos común.
interface Tool {
  type: string;
  function: {
    name: string;
    description: string;
    parameters: object;
  };
}

// Definiciones de sobrecarga para askBaseAI (adaptadas para incluir 'files' y 'tools')
// Esto permite que TypeScript sepa el tipo de retorno según el parámetro 'stream'
export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream: true; // Cuando se pide streaming explícitamente, devuelve un ReadableStream
  files?: AttachedFile[];
  tools?: Tool[];
}): Promise<ReadableStream>;

export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: false; // Cuando no se pide streaming, devuelve un string
  files?: AttachedFile[];
  tools?: Tool[];
}): Promise<string>;

// Implementación de la función askBaseAI
export async function askBaseAI({
  prompt,
  intent,
  systemPrompt,
  history = [],
  stream = false, // Valor predeterminado para 'stream' (puede ser true/false)
  files, // Array de archivos adjuntos (opcional)
  tools, // Array de herramientas (opcional)
}: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: boolean;
  files?: AttachedFile[];
  tools?: Tool[];
}) {
  // Determina el modelo de LLM a usar basado en la presencia de archivos o la intención
  const model = (files && files.length > 0) ? 'gpt-4o' : (intent.model === 'gpt-4' ? 'gpt-4' : 'gpt-3.5-turbo');

  // Prepara el contenido del mensaje del usuario (puede ser multimodal)
  const userContentParts: ContentPart[] = [];

  // 1. Añadir el prompt de texto si existe
  if (prompt) {
    userContentParts.push({ type: 'text', text: prompt });
  }

  // 2. Añadir las imágenes adjuntas (si existen)
  if (files && files.length > 0) {
    for (const file of files) {
      if (file.type.startsWith('image/') && file.base64) {
        // Asegúrate de que la URL de la imagen Base64 incluye el prefijo completo
        const imageUrl = file.base64.startsWith('data:') ? file.base64 : `data:${file.type};base64,${file.base64}`;
        
        userContentParts.push({
          type: 'image_url',
          image_url: { url: imageUrl }
        });
      }
      // Para otros tipos de archivos, se podría añadir lógica aquí si el LLM puede procesarlos.
    }
  }

  // Si no hay contenido de usuario, añadir un mensaje de texto por defecto para evitar un 'content' vacío
  if (userContentParts.length === 0) {
      userContentParts.push({ type: 'text', text: prompt || 'Empty message' });
  }

  // Construye el array completo de mensajes para la conversación con el LLM
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: systemPrompt, // El prompt del sistema con el rol y contexto del asistente
    },
    ...history, // Historial previo de la conversación
    {
      role: 'user',
      content: userContentParts, // El mensaje actual del usuario (multimodal)
    },
  ];

  const desiredCompletionMaxTokens = 600; // Límite de tokens para la respuesta del LLM

  // Llama a askCoreAI con todos los parámetros. askCoreAI manejará la lógica de
  // Function Calling y streaming internamente, devolviendo el tipo correcto (ReadableStream o string).
  const result = await askCoreAI({
    messages,
    model,
    max_tokens: desiredCompletionMaxTokens,
    stream: stream, // Pasa el valor 'stream' recibido a askCoreAI
    tools, // Pasa las herramientas a askCoreAI
  });

  return result; // Retorna el resultado (ReadableStream o string)
}