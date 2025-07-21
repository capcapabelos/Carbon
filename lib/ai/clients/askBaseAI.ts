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

// Interfaz para los argumentos modificados que vienen del frontend
interface ModifiedToolArgs {
  summary?: string;
  start_time?: string;
  end_time?: string;
  description?: string;
  location?: string;
  attendees?: string[];
  to?: string | string[]; // Puede ser string o array de strings
  subject?: string;
  body?: string;
  cc?: string | string[];
  bcc?: string | string[];
  attachments?: Array<{ filename: string; content: string }>;
  name?: string;
  price?: number;
  productId?: string;
  newStock?: number;
  newPrice?: number;
  file_id?: string;
  recipient_email?: string;
  role?: string;
  folder_name?: string;
  parent_folder_id?: string;
  page_id?: string;
  new_content?: string;
  properties_to_update?: any;
  // Añade aquí todas las propiedades que puedan ser modificadas en CUALQUIER modal.
}


// ⭐ MODIFICADO: Definiciones de sobrecarga para askBaseAI (Permitir 'arguments: ModifiedToolArgs | null') ⭐
// La primera sobrecarga para cuando se pide streaming explícitamente
export async function askBaseAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream: true; // Aquí se espera 'true' literal
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
  // ⭐ CORRECCIÓN: 'arguments' puede ser ModifiedToolArgs o null ⭐
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; };
}): Promise<ReadableStream | ActionModalState>; // Tipo de retorno si 'stream' es true

// La segunda sobrecarga para cuando no se pide streaming (o se pide 'false')
export async function askBaseAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: false; // Aquí se espera 'false' literal o undefined
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
  // ⭐ CORRECCIÓN: 'arguments' puede ser ModifiedToolArgs o null ⭐
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; };
}): Promise<string | ActionModalState>; // Tipo de retorno si 'stream' es false o undefined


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
  confirmedAction, // ⭐ NUEVO: Recibe el confirmedAction ⭐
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
  // ⭐ CORRECCIÓN: 'arguments' puede ser ModifiedToolArgs o null en la implementación ⭐
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; };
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

  // ⭐⭐ CORRECCIÓN QUIRÚRGICA: Llamada a askCoreAI con literales de tipo 'stream' ⭐⭐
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
      confirmedAction, // ⭐ PASA EL NUEVO PARÁMETRO ⭐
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
      confirmedAction, // ⭐ PASA EL NUEVO PARÁMETRO ⭐
    });
  }
  // ⭐⭐ FIN CORRECCIÓN QUIRÚRGICA ⭐⭐

  return result;
}