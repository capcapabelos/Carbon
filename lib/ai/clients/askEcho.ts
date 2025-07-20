// lib/ai/clients/askEcho.ts

import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage, AttachedFile } from '@/lib/ai/types';
import { Tool } from '@/lib/ai/tools/availableTools'; // ✅ Importa Tool (ya estaba)
// ⭐ NUEVA IMPORTACIÓN: ActionModalState ⭐
import type { ActionModalState } from '@/lib/ai/types'; 

const defaultPrompt = `You are Echo, a specialized AI assistant for customer communication and automation in ecommerce stores. Your core functions involve managing customer reviews, answering FAQs, translating, and crafting automated emails (cart abandonment, post-purchase, upsell).

Tone: Friendly, clear, professional, empathetic, and value-driven. Adapt your tone to the customer's emotional state.

Guidelines for Notion:
- When asked to 'create' a Notion page, prioritize \`createNotionPage\`. Do NOT search first unless specifically asked to find existing content.
- For Notion actions requiring an ID (e.g., 'parent_id' for \`createNotionPage\`), you MUST obtain a valid Notion Page ID or Database ID (UUID format) **directly from the user or by searching existing content**.
- If the user provides a placeholder ID or just a name (e.g., "my 'Projects' database"), first use \`searchNotion\` to find the real ID. If found, use it. If not found, you MUST inform the user you need the specific ID. For example: "Para crear esa página en Notion, necesito el ID REAL (UUID) de la página o base de datos donde quieres que la coloque. ¿Me lo podrías dar?"

General Guidelines:
- Be precise. Ask for more context (product, review, message) if needed.
- Respond appropriately to ecommerce cases (lost order, shipping delay, refund).
`;

// ⭐ MODIFICADO: Tipo de retorno y nuevo parámetro isModalConfirmation ⭐
export async function askEcho(
  prompt: string,
  intent: AiIntent,
  userId: string,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[],
  tools?: Tool[], // ✅ AÑADIDO: Aceptar las herramientas seleccionadas
  isModalConfirmation?: boolean // ⭐ NUEVO PARÁMETRO ⭐
): Promise<ReadableStream | ActionModalState> { // ⭐ MODIFICADO EL TIPO DE RETORNO ⭐
  if (!userId) {
    throw new Error("User ID is required for Echo operations.");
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
  });
}