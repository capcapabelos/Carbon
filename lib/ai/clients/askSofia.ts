// lib/ai/clients/askSofia.ts

import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import { Tool } from '@/lib/ai/tools/availableTools'; // ✅ Importa Tool
// ⭐ Importar ActionModalState y ModifiedToolArgs ⭐
import type { ActionModalState } from '@/lib/ai/types';

// Interfaz para los argumentos modificados que vienen del frontend
interface ModifiedToolArgs {
  summary?: string;
  start_time?: string;
  end_time?: string;
  description?: string;
  location?: string;
  attendees?: string[];
  to?: string | string[];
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

const defaultPrompt = `You are Sofia, an AI marketing assistant for ecommerce stores.

Your expertise: product catalog (descriptions, titles, upload, translate), SEO, FAQs, size guides, review summaries, AI image enhancement.

Be clear, efficient, ecommerce-focused, and multilingual.
`;

// ⭐ MODIFICADO: Tipo de retorno y nuevos parámetros isModalConfirmation y confirmedAction ⭐
export async function askSofia(
  prompt: string,
  intent: AiIntent,
  userId: string,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[],
  tools?: Tool[], // ✅ AÑADIDO: Aceptar las herramientas seleccionadas
  isModalConfirmation?: boolean, // ⭐ NUEVO PARÁMETRO ⭐
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs | null; } // ⭐ NUEVO PARÁMETRO ⭐
): Promise<ReadableStream | ActionModalState> { // ⭐ MODIFICADO EL TIPO DE RETORNO ⭐
  if (!userId) {
    throw new Error("User ID is required for Sofia operations.");
  }

  return await askBaseAI({
    prompt,
    intent,
    systemPrompt,
    history,
    stream: true,
    files,
    tools: tools || [], // ✅ MODIFICADO: Pasa SOLO las herramientas seleccionadas (o un array vacío)
    userId,
    isModalConfirmation, // ⭐ PASA EL NUEVO PARÁMETRO ⭐
    confirmedAction, // ⭐ PASA EL NUEVO PARÁMETRO ⭐
  });
}