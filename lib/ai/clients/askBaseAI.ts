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
  prompt: string | ContentPart[]; 
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream: true;
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; };
}): Promise<ReadableStream | ActionModalState>;

// La segunda sobrecarga para cuando no se pide streaming (o se pide 'false')
export async function askBaseAI(input: {
  prompt: string | ContentPart[];
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: false;
  files?: AttachedFile[];
  tools?: Tool[];
  userId: string;
  isModalConfirmation?: boolean;
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; };
}): Promise<string | ActionModalState>;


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

  // ⭐ CORRECCIÓN CLAVE: Usar 'history' y asegurar el tipo literal 'text' para ContentPart ⭐
  const openaiMessages: ChatMessage[] = history.map(msg => { // Aseguramos que el array resultante sea ChatMessage[]
    if (Array.isArray(msg.content)) {
      // Mapear cada ContentPart para asegurar el tipo literal 'type'
      const mappedContent: ContentPart[] = msg.content.map(part => {
        if (part.type === 'text') {
          return { type: 'text', text: part.text }; // Asegurar literal 'text'
        } else if (part.type === 'image_url') {
          return { type: 'image_url', image_url: part.image_url }; // Asegurar literal 'image_url'
        }
        // Fallback o manejo de otros tipos si los hubiera
        return { type: 'text', text: '' }; // Fallback seguro
      });
      
      return {
        role: msg.role,
        content: mappedContent.length > 0 ? mappedContent : [{ type: 'text', text: '' }],
        name: msg.name, // Preservar name si existe
        tool_call_id: msg.tool_call_id // Preservar tool_call_id si existe
      };
    } else {
      // Si el contenido es un string simple, convertirlo a ContentPart literal
      return {
        role: msg.role,
        content: [{ type: 'text', text: msg.content as string }], // Asegurar tipo literal 'text'
        name: msg.name,
        tool_call_id: msg.tool_call_id
      };
    }
  });

  // Asegurarse de que el mensaje de sistema esté al principio si no está ya
  const existingSystemMessageIndex = openaiMessages.findIndex(m => m.role === 'system');
  if (existingSystemMessageIndex === -1) {
    openaiMessages.unshift({
      role: 'system',
      content: [{ type: 'text', text: systemPrompt }], // Asegurar tipo literal 'text'
    });
  } else {
    // Si ya existe un mensaje de sistema, puedes optar por actualizarlo o dejarlo.
    // Para una "precisión quirúrgica", si ya existe, asumimos que el más relevante ya está.
    // Opcional: openaiMessages[existingSystemMessageIndex].content = [{ type: 'text', text: systemPrompt }];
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
      // ⭐ CORRECCIÓN: Pasar confirmedAction tal cual, que ya incluye null en su tipo ⭐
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
      // ⭐ CORRECCIÓN: Pasar confirmedAction tal cual, que ya incluye null en su tipo ⭐
      confirmedAction,
    });
  }

  return result;
}