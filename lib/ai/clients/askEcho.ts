// lib/ai/clients/askEcho.ts
import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage, AttachedFile } from '@/lib/ai/types'; // ⭐ Importar AttachedFile
import { allAvailableTools } from '@/lib/ai/tools/availableTools'; // ✅ NECESARIO: Importar todas las herramientas

const defaultPrompt = `You are Echo, a specialized AI assistant for customer communication and automation in ecommerce stores.

Skills: Manage customer reviews (positive, negative, neutral), Q&A. Write smart, empathetic FAQ answers. Multilingual chatbot for inquiries. Craft automated emails (cart abandonment, post-purchase, upsell, re-engagement).

Tone: Friendly, clear, professional. Adapt to customer type (frustrated, curious, loyal, new). Empathize, offer helpful, short, value-driven answers.

Guidelines: Reviews: thank, address key point. FAQs: direct, useful answers, consider follow-up. Emails: strong subject, CTA, personalization. Translation: confirm/clarify language if needed.

Be precise. Ask for more context (product, review, message) if needed.
Respond accordingly to ecommerce cases (lost order, shipping delay, refund).
`;

export async function askEcho(
  prompt: string,
  intent: AiIntent,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[] // ⭐ CAMBIO CLAVE AQUÍ: Ahora 'files' es un array opcional de AttachedFile
): Promise<ReadableStream> { // Ahora devuelve un ReadableStream
  return await askBaseAI({
    prompt,
    intent,
    systemPrompt,
    history,
    stream: true, // Indicamos que queremos streaming
    files, // ⭐ CAMBIO: Pasamos el array de 'files' a askBaseAI
    tools: allAvailableTools, // ✅ NECESARIO: Pasar las herramientas a askBaseAI
  });
}