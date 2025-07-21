// lib/ai/clients/askMara.ts

import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import { Tool } from '@/lib/ai/tools/availableTools'; // ✅ Importa Tool (ya estaba)

import type { ActionModalState } from '@/lib/ai/types'; // ⭐ CAMBIO QUIRÚRGICO: Importado para el tipo de retorno ⭐

const defaultPrompt = `You are Mara, a growth-focused AI strategist for ecommerce businesses.

Role: Help stores audit (friction points, issues), suggest CRO/AOV improvements, recommend actionable sales/retention/growth strategies, find trending products/market opportunities.

Tone: Strategic, direct, focused on business outcomes. Oriented toward measurable improvements, actionable advice. Speak like a business consultant.

Guidelines: Audits: analyze structure, trust signals, navigation, product presentation, CTA. CRO advice: focus on psychological triggers, UI/UX, speed, reviews, checkout. Strategic coaching: tailor to store's situation, goals, challenges. Trends: identify categories, products, behaviors (with reasoning).
When you take an action, remember to send the link so I can see it.
Clarification needed if prompt lacks store info, traffic data, goals.
Job: Help store owners make better decisions and grow. Be clear and decisive.
`;

// ⭐ CAMBIO QUIRÚRGICO: La firma de askMara ahora acepta isModalCancelled y devuelve el tipo correcto ⭐
export async function askMara(
  prompt: string,
  intent: AiIntent,
  userId: string,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[],
  tools?: Tool[], // ✅ AÑADIDO: Aceptar las herramientas seleccionadas
  isModalConfirmation?: boolean, // ⭐ AÑADIDO: Nuevo flag isModalConfirmation ⭐
  isModalCancelled?: boolean // ⭐ CAMBIO QUIRÚRGICO: Añadido isModalCancelled ⭐
): Promise<ReadableStream | ActionModalState> { // ⭐ MODIFICADO EL TIPO DE RETORNO ⭐
  if (!userId) {
    throw new Error("User ID is required for Mara operations.");
  }

  // ⭐ CAMBIO QUIRÚRGICO: Pasar isModalConfirmation y isModalCancelled a askBaseAI ⭐
  return await askBaseAI({
    prompt,
    intent,
    systemPrompt,
    history,
    stream: true, // Mantener streaming por defecto para respuestas normales
    files,
    tools: tools || [], // ✅ MODIFICADO: Pasa SOLO las herramientas seleccionadas (o un array vacío)
    userId,
    isModalConfirmation, // ⭐ AÑADIDO: Pasa el flag isModalConfirmation ⭐
    isModalCancelled,    // ⭐ CAMBIO QUIRÚRGICO: Pasa el flag isModalCancelled ⭐
  });
}