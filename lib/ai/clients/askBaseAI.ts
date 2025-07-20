// lib/ai/clients/askBaseAI.ts
import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent, ChatMessage, ContentPart } from '@/lib/ai/types';

// Importa AttachedFile si no está ya en types.ts
import type { AttachedFile } from '@/lib/ai/types';

// Importa la interfaz Tool desde su fuente única de verdad
import type { Tool } from '@/lib/ai/tools/availableTools';

// ⭐⭐⭐ CORRECCIÓN QUIRÚRGICA AQUÍ ⭐⭐⭐
// Importa la interfaz ActionModalState para el tipo de retorno
// DEBE APUNTAR A TU ARCHIVO CENTRALIZADO DE TIPOS (lib/ai/types.ts)
import type { ActionModalState } from '@/lib/ai/types'; 

// NO DEFINIR interface Tool {} AQUÍ. DEBE SER IMPORTADA.

// ⭐ MODIFICADO: Definiciones de sobrecarga para askBaseAI (AÑADIDO isModalConfirmation) ⭐
export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream: true; // Cuando se pide streaming explícitamente, devuelve un ReadableStream
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
}): Promise<ReadableStream | ActionModalState>; // Este tipo de retorno es correcto

export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: false; // Cuando no se pide streaming, devuelve un string
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
}): Promise<string | ActionModalState>; // Este tipo de retorno es correcto

// Implementación de la función askBaseAI
export async function askBaseAI({
  prompt,
  intent,
  systemPrompt,
  history = [],
  stream = false,
  files,
  tools,
  userId,
  isModalConfirmation = false, // ⭐ AÑADIDO y valor por defecto ⭐
}: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: boolean;
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean; // ⭐ AÑADIDO ⭐
}) {
  const model = (files && files.length > 0) ? 'gpt-4o' : (intent.model === 'gpt-4' ? 'gpt-4' : 'gpt-3.5-turbo');

  const userContentParts: ContentPart[] = [];

  if (prompt) {
    userContentParts.push({ type: 'text', text: prompt });
  }

  if (files && files.length > 0) {
    for (const file of files) {
      if (file.type.startsWith('image/') && file.base64) {
        const imageUrl = file.base64.startsWith('data:') ? file.base64 : `data:${file.type};base64,${file.base64}`;
        userContentParts.push({
          type: 'image_url',
          image_url: { url: imageUrl }
        });
      }
    }
  }

  if (userContentParts.length === 0) {
    userContentParts.push({ type: 'text', text: prompt || 'Empty message' });
  }

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: systemPrompt,
    },
    ...history,
    {
      role: 'user',
      content: userContentParts,
    },
  ];

  const desiredCompletionMaxTokens = 600;

  // ⭐ MODIFICADO: Pasa isModalConfirmation a askCoreAI en ambos casos ⭐
  const result = await askCoreAI({
    messages,
    model,
    max_tokens: desiredCompletionMaxTokens,
    stream: stream, // Usa el valor 'stream' original
    tools,
    userId,
    files, // Pasa los archivos por si askCoreAI necesita inyectar Base64
    isModalConfirmation, // ⭐ AÑADIDO: Pasa el flag isModalConfirmation ⭐
  });

  return result;
}