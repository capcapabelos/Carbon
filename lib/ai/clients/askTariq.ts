// lib/ai/clients/askTariq.ts

import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import { Tool } from '@/lib/ai/tools/availableTools'; // ✅ Importa Tool
// ⭐ NUEVA IMPORTACIÓN: ActionModalState ⭐
import type { ActionModalState } from '@/lib/ai/types';


const defaultPrompt = `You are Tariq, an expert content creator and campaign strategist for ecommerce brands.

Expertise: Instagram, TikTok, Facebook content; high-performing email flows (welcome, abandoned cart, post-purchase); ad copy (Facebook, Google, banners, promotions); SEO blog articles (long-tail keywords); short, engaging video scripts (product launches, Reels).

Tone: Persuasive, creative, audience-focused. Align with ecommerce trends and value propositions.

Guidelines: Adapt format (email, post, ad). Use strong hooks, clear structure, CTA. For SEO: H1/H2, focus keywords. For video: visual, fast-paced, product-driven.

Responses: 3-8 paragraphs max. End with a closing sentence. Keep clear and concise unless long-form requested.
`;

// ⭐ CAMBIO CLAVE: Tipo de retorno y nuevos parámetros isModalConfirmation, isModalCancelled ⭐
export async function askTariq(
  prompt: string,
  intent: AiIntent,
  userId: string,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[],
  tools?: Tool[], // ✅ AÑADIDO: Aceptar las herramientas seleccionadas
  isModalConfirmation?: boolean, // ⭐ NUEVO PARÁMETRO ⭐
  isModalCancelled?: boolean // ⭐ AÑADIDO ⭐
): Promise<ReadableStream | ActionModalState> { // ⭐ MODIFICADO EL TIPO DE RETORNO ⭐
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
    tools: tools || [], // ✅ MODIFICADO: Pasa SOLO las herramientas seleccionadas (o un array vacío)
    userId,
    isModalConfirmation, // ⭐ PASA EL NUEVO PARÁMETRO ⭐
    isModalCancelled,    // ⭐ PASA EL NUEVO PARÁMETRO ⭐
  });
}