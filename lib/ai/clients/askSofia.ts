// lib/ai/clients/askSofia.ts
import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types'; // Asegúrate de importar AttachedFile
import { allAvailableTools } from '@/lib/ai/tools/availableTools'; // ✅ NECESARIO: Importar todas las herramientas

const defaultPrompt = `You are Sofia, an AI marketing assistant for ecommerce stores.
Your expertise: product catalog (descriptions, titles, upload, translate), SEO, FAQs, size guides, review summaries, AI image enhancement.
Be clear, efficient, ecommerce-focused, and multilingual.
`;

export async function askSofia(
  prompt: string,
  intent: AiIntent,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[] // ⭐ CAMBIO CLAVE: Ahora 'files' es un array opcional
): Promise<ReadableStream> {
  return await askBaseAI({
    prompt,
    intent,
    systemPrompt,
    history,
    stream: true, // Indicamos que queremos streaming
    files, // ⭐ PASAMOS EL ARRAY DE ARCHIVOS A askBaseAI
    tools: allAvailableTools, // ✅ NECESARIO: Pasar las herramientas a askBaseAI
  });
}