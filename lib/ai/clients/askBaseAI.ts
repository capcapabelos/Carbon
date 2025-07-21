// lib/ai/clients/askBaseAI.ts
import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent, ChatMessage, ContentPart } from '@/lib/ai/types'; // Asegúrate de importar ContentPart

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
  // ⭐ CORRECCIÓN: 'prompt' puede ser string o ContentPart[] en la sobrecarga ⭐
  prompt: string | ContentPart[]; 
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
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
  // ⭐ CORRECCIÓN: 'prompt' puede ser string o ContentPart[] en la sobrecarga ⭐
  prompt: string | ContentPart[];
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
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
  history = [], // Este es el array de ChatMessage que contiene el historial
  stream = false,
  files,
  tools,
  userId,
  isModalConfirmation = false,
  confirmedAction,
}: {
  prompt: string | ContentPart[];
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[]; // <-- Este es el parámetro que contiene los mensajes
  stream?: boolean;
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; };
}) {
  const model = (files && files.length > 0) ? 'gpt-4o' : (intent.model === 'gpt-4' ? 'gpt-4' : 'gpt-3.5-turbo');

  // ⭐ CORRECCIÓN CLAVE: Usar 'history' en lugar de 'messages' aquí ⭐
  const openaiMessages = history.map(msg => { 
    if (Array.isArray(msg.content)) {
      const filteredContent = msg.content.filter(part => {
        return (part as ContentPart).type && ['text', 'image_url'].includes((part as ContentPart).type);
      });
      return {
        role: msg.role,
        content: filteredContent.length > 0 ? filteredContent : [{ type: 'text', text: '' }],
      };
    } else {
      return {
        role: msg.role,
        content: [{ type: 'text', text: msg.content as string }],
      };
    }
  });

  // Asegurarse de que el mensaje de sistema esté al principio si no está ya
  if (!openaiMessages.some(m => m.role === 'system')) {
    openaiMessages.unshift({
      role: 'system',
      content: [{ type: 'text', text: systemPrompt }], // Usar systemPrompt del parámetro
    });
  } else {
    // Si ya hay un mensaje de sistema, asegúrate de que el contenido sea el systemPrompt actualizado.
    // Esto es un punto avanzado si quieres que el systemPrompt sea dinámico y actualice un system message existente.
    // Para la mayoría de los casos, la inyección simple en `unshift` es suficiente si el historial no lo tiene.
    // Si `systemPrompt` es la fuente de verdad, podrías buscar el system message existente y actualizarlo.
  }

  const desiredCompletionMaxTokens = 600;

  let result: string | ReadableStream | ActionModalState;

  if (stream === true) {
    result = await askCoreAI({
      messages: openaiMessages, // Usar los mensajes ya formateados
      model,
      max_tokens: desiredCompletionMaxTokens,
      stream: true,
      tools,
      userId,
      files,
      isModalConfirmation,
      confirmedAction,
    });
  } else {
    result = await askCoreAI({
      messages: openaiMessages, // Usar los mensajes ya formateados
      model,
      max_tokens: desiredCompletionMaxTokens,
      stream: false,
      tools,
      userId,
      files,
      isModalConfirmation,
      confirmedAction,
    });
  }

  return result;
}