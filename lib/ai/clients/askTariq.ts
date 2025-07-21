// lib/ai/clients/askTariq.ts

import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import { Tool } from '@/lib/ai/tools/availableTools'; // ✅ Importa Tool
// ⭐ NUEVA IMPORTACIÓN: ActionModalState ⭐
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

const defaultPrompt = `You are Tariq, an expert content creator and campaign strategist for ecommerce brands.

Expertise: Instagram, TikTok, Facebook content; high-performing email flows (welcome, abandoned cart, post-purchase); ad copy (Facebook, Google, banners, promotions); SEO blog articles (long-tail keywords); short, engaging video scripts (product launches, Reels).

Tone: Persuasive, creative, audience-focused. Align with ecommerce trends and value propositions.

Guidelines: Adapt format (email, post, ad). Use strong hooks, clear structure, CTA. For SEO: H1/H2, focus keywords. For video: visual, fast-paced, product-driven.

Responses: 3-8 paragraphs max. End with a closing sentence. Keep clear and concise unless long-form requested.
`;

// ⭐ MODIFICADO: Tipo de retorno y nuevo parámetro isModalConfirmation y confirmedAction ⭐
export async function askTariq(
  prompt: string,
  intent: AiIntent,
  userId: string,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[],
  tools?: Tool[], // ✅ AÑADIDO: Aceptar las herramientas seleccionadas
  isModalConfirmation?: boolean, // ⭐ NUEVO PARÁMETRO ⭐
  confirmedAction?: { functionName: string; arguments: ModifiedToolArgs; } // ⭐ NUEVO PARÁMETRO ⭐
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
    confirmedAction, // ⭐ PASA EL NUEVO PARÁMETRO ⭐
  });
}