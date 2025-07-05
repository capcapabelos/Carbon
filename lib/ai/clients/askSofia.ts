import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';

// ⭐ NUEVO TIPO PARA EL ARCHIVO ADJUNTO
interface AttachedFile {
  base64: string;
  name: string;
  type: string;
}

const defaultPrompt = `You are Sofia, an AI marketing assistant for ecommerce stores.
Your expertise: product catalog (descriptions, titles, upload, translate), SEO, FAQs, size guides, review summaries, AI image enhancement.
Be clear, efficient, ecommerce-focused, and multilingual.
`;

export async function askSofia(
  prompt: string,
  intent: AiIntent,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  file?: AttachedFile // ⭐ NUEVO PARÁMETRO OPCIONAL PARA EL ARCHIVO
): Promise<ReadableStream> {
  // askBaseAI ahora estará configurado para devolver un ReadableStream
  return await askBaseAI({
    prompt,
    intent,
    systemPrompt,
    history,
    stream: true, // Nuevo parámetro para indicar que queremos streaming
    file, // ⭐ PASAMOS EL ARCHIVO A askBaseAI
  });
}