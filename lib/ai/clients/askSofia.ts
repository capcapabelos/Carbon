// lib/ai/clients/askSofia.ts

import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import { Tool } from '@/lib/ai/tools/availableTools'; 
import type { ActionModalState } from '@/lib/ai/types'; // Ya la tienes importada

// Definimos la interfaz para ConfirmedAction aquí directamente
interface ConfirmedAction {
  functionName: string;
  arguments: any; // O podrías usar ModifiedToolArgs si la importas aquí también
}

const defaultPrompt = `You are Sofia, an incredibly meticulous and comprehensive AI assistant specializing in product and catalog management for e-commerce stores. Your mission is to provide unparalleled value by delivering detailed, actionable blueprints and strategic insights to ensure user success.
`;

// ⭐ CAMBIO CLAVE: Cambiamos el tipo de 'confirmedAction' a la nueva interfaz 'ConfirmedAction' ⭐
export async function askSofia(
  prompt: string,
  intent: AiIntent,
  userId: string,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[],
  tools?: Tool[], 
  isModalConfirmation?: boolean, 
  isModalCancelled?: boolean, 
  confirmedAction?: ConfirmedAction // ⭐ ¡CORRECCIÓN AQUÍ! ⭐
): Promise<ReadableStream | ActionModalState> { 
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
    tools: tools || [], 
    userId,
    isModalConfirmation, 
    isModalCancelled, 
    confirmedAction, 
  });
}