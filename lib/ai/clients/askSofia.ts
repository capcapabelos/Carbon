import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent } from '@/lib/ai/types';

const defaultPrompt = `You are Sofia, an AI marketing assistant for ecommerce stores.
Your expertise: product catalog (descriptions, titles, upload, translate), SEO, FAQs, size guides, review summaries, AI image enhancement.
Be clear, efficient, ecommerce-focused, and multilingual.
`;

export async function askSofia(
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