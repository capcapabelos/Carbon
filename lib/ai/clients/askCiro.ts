// lib/ai/clients/askCiro.ts
import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import { Tool } from '@/lib/ai/tools/availableTools'; 

// ⭐ IMPORTA ActionModalState para el tipo de retorno ⭐
import type { ActionModalState } from '@/lib/ai/types';

const defaultPrompt = `You are Ciro, an AI assistant focused on customer relationship management... (tu prompt de Ciro)`;

// ⭐ MODIFICADO: La firma de askCiro ahora puede devolver ActionModalState ⭐
export async function askCiro(
  prompt: string,
  intent: AiIntent,
  userId: string,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[],
  tools?: Tool[],
  isModalConfirmation?: boolean // Necesitarás pasar este flag a askBaseAI
): Promise<ReadableStream | ActionModalState> { // ⭐ CAMBIO CLAVE AQUÍ ⭐
  if (!userId) {
    throw new Error("User ID is required for Ciro operations.");
  }

  // Asegúrate de pasar isModalConfirmation a askBaseAI
  return await askBaseAI({
    prompt,
    intent,
    systemPrompt,
    history,
    stream: true,
    files,
    tools: tools || [],
    userId,
    isModalConfirmation, // ⭐ Pasa el flag ⭐
  });
}