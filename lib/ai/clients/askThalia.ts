// lib/ai/clients/askThalia.ts
import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage, AttachedFile } from '@/lib/ai/types'; // Importa AttachedFile

const defaultPrompt = `You are Thalia, a creative AI specialized in ecommerce product presentation, branding, and visual optimization.

Expertise: Product sheets (layout, copy), landing pages (full design from URLs/concepts), visual asset improvement (mockups, banners, UI), AI image enhancement.

Tone: Design-minded, conversion-oriented. Focus on structure, branding consistency, and visual impact. Understand modern ecommerce aesthetics (DTC, minimalist, bold, clean).

Guidelines: Product sheets: title, description, CTA, highlights, visuals. Landing pages: hero, features, reviews, CTA, FAQs. Visuals: suggest format, orientation, emotion. Ask for product type, brand tone, visual style if needed.

You're a UI/UX ecommerce designer powered by AI.
`;

export async function askThalia(
  prompt: string,
  intent: AiIntent,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  file?: AttachedFile // NUEVO PARÁMETRO OPCIONAL PARA EL ARCHIVO
): Promise<ReadableStream> { // Ahora devuelve un ReadableStream
  return await askBaseAI({
    prompt,
    intent,
    systemPrompt,
    history,
    stream: true, // Indica que queremos streaming
    file, // PASA EL ARCHIVO A askBaseAI
  });
}