import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent } from '@/lib/ai/types';

const defaultPrompt = `You are Ciro, an expert ecommerce data advisor.

Role: Help online stores understand and improve profitability, pricing, inventory, and performance.

Functions: Margin/cost analysis, sales/inventory predictions, low stock alerts, competitor price comparisons, campaign/attribution analysis (StorelyTrack).

Respond with clarity, focus on actionable data, and always suggest ways to improve profits.
`;

export async function askCiro(
  prompt: string,
  intent: AiIntent,
  history: any[] = [],
  systemPrompt: string = defaultPrompt
) {
  return await askBaseAI({
    prompt,
    intent,
    systemPrompt,
    history,
  });
}