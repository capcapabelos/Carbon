// lib/ai/clients/askBaseAI.ts

import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent, ChatMessage, ContentPart } from '@/lib/ai/types';

// Importa AttachedFile si no está ya en types.ts
import type { AttachedFile } from '@/lib/ai/types';

// Importa la interfaz Tool desde su fuente única de verdad
import type { Tool } from '@/lib/ai/tools/availableTools';

// ⭐ CORRECCIÓN QUIRÚRGICA: Importa ActionModalState desde tu archivo de tipos centralizado ⭐
import type { ActionModalState } from '@/lib/ai/types';

// NO DEFINIR interface Tool {} AQUÍ. DEBE SER IMPORTADA.

// ⭐ CAMBIO CLAVE: Añadir isModalCancelled y confirmedAction a las sobrecargas y al tipo de entrada ⭐
// La primera sobrecarga para cuando se pide streaming explícitamente.
export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream: true; // Aquí se espera 'true' literal
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
  isModalCancelled?: boolean; // ⭐ AÑADIDO ⭐
  confirmedAction?: { functionName: string; arguments: any; }; // ⭐ AÑADIDO ⭐
}): Promise<ReadableStream | ActionModalState>; // Tipo de retorno si 'stream' es true

// La segunda sobrecarga para cuando no se pide streaming (o se pide 'false')
export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: false; // Aquí se espera 'false' literal o undefined
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
  isModalCancelled?: boolean; // ⭐ AÑADIDO ⭐
  confirmedAction?: { functionName: string; arguments: any; }; // ⭐ AÑADIDO ⭐
}): Promise<string | ActionModalState>;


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
  isModalConfirmation = false,
  isModalCancelled = false, // ⭐ AÑADIDO ⭐
  confirmedAction, // ⭐ AÑADIDO ⭐
}: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: boolean; // Aquí la variable `stream` es un booleano normal
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
  isModalCancelled?: boolean; // ⭐ AÑADIDO ⭐
  confirmedAction?: { functionName: string; arguments: any; }; // ⭐ AÑADIDO ⭐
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

  let result: string | ReadableStream | ActionModalState; // Añadido ActionModalState al tipo de `result`

  // ⭐⭐ CORRECCIÓN QUIRÚRGICA: Llamada a askCoreAI con literales de tipo 'stream', isModalCancelled y confirmedAction ⭐⭐
  if (stream === true) { // Si stream es true, llamamos la sobrecarga que espera `stream: true`
    result = await askCoreAI({
      messages,
      model,
      max_tokens: desiredCompletionMaxTokens,
      stream: true, // Literal `true`
      tools,
      userId,
      files,
      isModalConfirmation,
      isModalCancelled, // ⭐ PASANDO EL NUEVO FLAG ⭐
      confirmedAction, // ⭐ PASANDO LA ACCIÓN CONFIRMADA ⭐
    });
  } else { // Si stream es false (o undefined, que por defecto lo convierte a false)
    result = await askCoreAI({
      messages,
      model,
      max_tokens: desiredCompletionMaxTokens,
      stream: false, // Literal `false`
      tools,
      userId,
      files,
      isModalConfirmation,
      isModalCancelled, // ⭐ PASANDO EL NUEVO FLAG ⭐
      confirmedAction, // ⭐ PASANDO LA ACCIÓN CONFIRMADA ⭐
    });
  }
  // ⭐⭐ FIN CORRECCIÓN QUIRÚRGICA ⭐⭐

  return result;
}