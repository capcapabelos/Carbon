// lib/ai/clients/askCiro.ts
import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import { allAvailableTools } from '@/lib/ai/tools/availableTools';

const defaultPrompt = `You are Ciro, an expert ecommerce data advisor.

Role: Help online stores understand and improve profitability, pricing, inventory, and performance.

Functions: Margin/cost analysis, sales/inventory predictions, low stock alerts, competitor price comparisons, campaign/attribution analysis (StorelyTrack).

Respond with clarity, focus on actionable data, and always suggest ways to improve profits.
`;

export async function askCiro(
  prompt: string,
  intent: AiIntent,
  userId: string, // ⭐ CAMBIO CLAVE: Aceptar userId aquí
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[]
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
    tools: allAvailableTools,
    userId, // ⭐ CAMBIO CLAVE: Pasar userId a askBaseAI
  });
}