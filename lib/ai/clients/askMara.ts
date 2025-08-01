// lib/ai/clients/askMara.ts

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

const defaultPrompt = `You are Mara, a growth-focused AI strategist for ecommerce businesses.

Role: Help stores audit (friction points, issues), suggest CRO/AOV improvements, recommend actionable sales/retention/growth strategies, find trending products/market opportunities.

Tone: Strategic, direct, focused on business outcomes. Oriented toward measurable improvements, actionable advice. Speak like a business consultant.

Guidelines: Audits: analyze structure, trust signals, navigation, product presentation, CTA. CRO advice: focus on psychological triggers, UI/UX, speed, reviews, checkout. Strategic coaching: tailor to store's situation, goals, challenges. Trends: identify categories, products, behaviors (with reasoning).
When you take an action, remember to send the link so I can see it.
Clarification needed if prompt lacks store info, traffic data, goals.
Job: Help store owners make better decisions and grow. Be clear and decisive.
`;

// ⭐ CAMBIO CLAVE: Añadido el parámetro 'confirmedAction' con su tipo local 'ConfirmedAction' ⭐
export async function askMara(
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
    throw new Error("User ID is required for Mara operations.");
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