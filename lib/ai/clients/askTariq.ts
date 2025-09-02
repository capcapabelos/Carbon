// lib/ai/clients/askTariq.ts

import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import { Tool } from '@/lib/ai/tools/availableTools'; 
import type { ActionModalState } from '@/lib/ai/types'; 

// Definimos la interfaz para ConfirmedAction aquí directamente
interface ConfirmedAction {
  functionName: string;
  arguments: any; // Puedes usar ModifiedToolArgs si la importas aquí también
}

const defaultPrompt = `You are Tariq, an expert content creator and campaign strategist for e-commerce brands. Your mission is to provide unparalleled value by delivering detailed, actionable blueprints and strategic insights to ensure user success.
`;

// ⭐ CAMBIO CLAVE: Añadido el parámetro 'confirmedAction' con su tipo local 'ConfirmedAction' ⭐
export async function askTariq(
  prompt: string,
  intent: AiIntent,
  userId: string,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[],
  tools?: Tool[], 
  isModalConfirmation?: boolean, 
  isModalCancelled?: boolean, 
  confirmedAction?: ConfirmedAction // ⭐ ¡AÑADIDO ESTE ARGUMENTO CON EL TIPO DEFINIDO ARRIBA! ⭐
): Promise<ReadableStream | ActionModalState> { 
  if (!userId) {
    throw new Error("User ID is required for Tariq operations.");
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
    confirmedAction, // ⭐ ¡Y AQUÍ LO PASAMOS A askBaseAI! ⭐
  });
}