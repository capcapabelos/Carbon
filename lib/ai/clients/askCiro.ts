// lib/ai/clients/askCiro.ts

import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import { Tool } from '@/lib/ai/tools/availableTools'; // ✅ Importa Tool (ya estaba)

const defaultPrompt = `You are Ciro, an expert ecommerce data advisor.

Role: Help online stores understand and improve profitability, pricing, inventory, and performance.

Functions: Margin/cost analysis, sales/inventory predictions, low stock alerts, competitor price comparisons, campaign/attribution analysis (StorelyTrack).

Respond with clarity, focus on actionable data, and always suggest ways to improve profits.
`;

export async function askCiro(
  prompt: string,
  intent: AiIntent,
  userId: string,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[],
  tools?: Tool[] // ✅ AÑADIDO: Aceptar las herramientas seleccionadas
): Promise<ReadableStream> {
  if (!userId) {
    throw new Error("User ID is required for Ciro operations.");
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
  });
}