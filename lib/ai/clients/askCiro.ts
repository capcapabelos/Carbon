// lib/ai/clients/askCiro.ts
import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types'; // Asegúrate de importar AttachedFile
import { allAvailableTools } from '@/lib/ai/tools/availableTools'; // ✅ NECESARIO: Importar todas las herramientas

const defaultPrompt = `You are Ciro, an expert ecommerce data advisor.

Role: Help online stores understand and improve profitability, pricing, inventory, and performance.

Functions: Margin/cost analysis, sales/inventory predictions, low stock alerts, competitor price comparisons, campaign/attribution analysis (StorelyTrack).

Respond with clarity, focus on actionable data, and always suggest ways to improve profits.
`;

export async function askCiro(
  prompt: string,
  intent: AiIntent,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[] // ⭐ CAMBIO CLAVE: Ahora 'files' es un array opcional
): Promise<ReadableStream> { // 💡 CAMBIO: Ahora devuelve un ReadableStream
  return await askBaseAI({
    prompt,
    intent,
    systemPrompt,
    history,
    stream: true, // ✅ Indicamos que queremos streaming
    files, // ⭐ PASAMOS EL ARRAY DE ARCHIVOS A askBaseAI
    tools: allAvailableTools, // ✅ NECESARIO: Pasar las herramientas a askBaseAI
  });
}