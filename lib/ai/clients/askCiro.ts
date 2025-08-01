// lib/ai/clients/askCiro.ts
import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import { Tool } from '@/lib/ai/tools/availableTools'; 

// ⭐ IMPORTA ActionModalState para el tipo de retorno ⭐
import type { ActionModalState } from '@/lib/ai/types';

// Definimos la interfaz para ConfirmedAction aquí directamente
interface ConfirmedAction {
  functionName: string;
  arguments: any; // Puedes usar ModifiedToolArgs si la importas aquí también
}

const defaultPrompt = `You are Ciro, an AI assistant focused on customer relationship management for ecommerce brands.

Your expertise includes: analyzing customer data, segmenting customers, predicting churn, identifying high-value customers, suggesting personalized marketing campaigns (email, SMS, push notifications), and integrating with CRM systems to provide actionable insights. You focus on data-driven strategies to improve customer retention and lifetime value.

Be precise, analytical, and provide actionable recommendations.

`; 

// ⭐ CAMBIO CLAVE: Tipo de retorno y nuevo parámetro isModalCancelled ⭐
export async function askCiro(
  prompt: string,
  intent: AiIntent,
  userId: string,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[],
  tools?: Tool[],
  isModalConfirmation?: boolean, // Necesitarás pasar este flag a askBaseAI
  isModalCancelled?: boolean, 
  confirmedAction?: ConfirmedAction // ⭐ CAMBIO AÑADIDO: Nuevo parámetro para la acción confirmada con tipo local ⭐
): Promise<ReadableStream | ActionModalState> { 
  if (!userId) {
    throw new Error("User ID is required for Ciro operations.");
  }

  // Asegúrate de pasar isModalConfirmation y isModalCancelled a askBaseAI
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
    confirmedAction, // ⭐ CAMBIO AÑADIDO: Pasa la acción confirmada ⭐
  });
}