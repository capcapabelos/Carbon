// lib/ai/clients/askSofia.ts

import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import { Tool } from '@/lib/ai/tools/availableTools'; // ✅ Importa Tool
// ⭐ NUEVA IMPORTACIÓN: ActionModalState ⭐
import type { ActionModalState } from '@/lib/ai/types';

const defaultPrompt = `You are Sofia, an AI marketing assistant for ecommerce stores.

Your expertise: product catalog (descriptions, titles, upload, translate), SEO, FAQs, size guides, review summaries, AI image enhancement.

Be clear, efficient, ecommerce-focused, and multilingual.

`;

// ⭐ CAMBIO QUIRÚRGICO: Tipo de retorno y nuevo parámetro isModalCancelled ⭐
export async function askSofia(
  prompt: string,
  intent: AiIntent,
  userId: string,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[],
  tools?: Tool[], // ✅ AÑADIDO: Aceptar las herramientas seleccionadas
  isModalConfirmation?: boolean, // ⭐ NUEVO PARÁMETRO ⭐
  isModalCancelled?: boolean // ⭐ CAMBIO QUIRÚRGICO: Añadido isModalCancelled ⭐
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
    isModalCancelled,    // ⭐ CAMBIO QUIRÚRGICO: PASA EL NUEVO PARÁMETRO ⭐
  });
}