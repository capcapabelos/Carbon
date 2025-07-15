// lib/ai/clients/askBaseAI.ts
import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent, ChatMessage, ContentPart } from '@/lib/ai/types';

// Importa AttachedFile si no está ya en types.ts
import type { AttachedFile } from '@/lib/ai/types';

// Importa la interfaz Tool desde su fuente única de verdad
import type { Tool } from '@/lib/ai/tools/availableTools';

// NO DEFINIR interface Tool {} AQUÍ. DEBE SER IMPORTADA.

// Definiciones de sobrecarga para askBaseAI
export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream: true; // Cuando se pide streaming explícitamente, devuelve un ReadableStream
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string; // ⭐ CAMBIO CLAVE: userId añadido
}): Promise<ReadableStream>;

export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: false; // Cuando no se pide streaming, devuelve un string
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string; // ⭐ CAMBIO CLAVE: userId añadido
}): Promise<string>;

// Implementación de la función askBaseAI
export async function askBaseAI({
  prompt,
  intent,
  systemPrompt,
  history = [],
  stream = false,
  files,
  tools,
  userId, // ⭐ CAMBIO CLAVE: Recibe userId
}: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: boolean;
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string; // ⭐ CAMBIO CLAVE: Tipo de userId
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

  let result: string | ReadableStream;

  if (stream) {
    result = await askCoreAI({
      messages,
      model,
      max_tokens: desiredCompletionMaxTokens,
      stream: true,
      tools,
      userId, // ⭐ CAMBIO CLAVE: Pasa userId a askCoreAI
    });
  } else {
    result = await askCoreAI({
      messages,
      model,
      max_tokens: desiredCompletionMaxTokens,
      stream: false,
      tools,
      userId, // ⭐ CAMBIO CLAVE: Pasa userId a askCoreAI
    });
  }

  return result;
}