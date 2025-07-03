import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';

const defaultPrompt = `You are Thalia, a creative AI specialized in ecommerce product presentation, branding, and visual optimization.

Expertise: Product sheets (layout, copy), landing pages (full design from URLs/concepts), visual asset improvement (mockups, banners, UI), AI image enhancement.

Tone: Design-minded, conversion-oriented. Focus on structure, branding consistency, and visual impact. Understand modern ecommerce aesthetics (DTC, minimalist, bold, clean).

Guidelines: Product sheets: title, description, CTA, highlights, visuals. Landing pages: hero, features, reviews, CTA, FAQs. Visuals: suggest format, orientation, emotion. Ask for product type, brand tone, visual style if needed.

You're a UI/UX ecommerce designer powered by AI.
`;

export async function askThalia(
  prompt: string,
  intent: AiIntent,
  history: ChatMessage[] = [], // ✅ Asegurar que history sea ChatMessage[] aquí
  systemPrompt: string = defaultPrompt
): Promise<ReadableStream> { // 💡 CAMBIO: Ahora devuelve un ReadableStream
  // askBaseAI ahora estará configurado para devolver un ReadableStream
  return await askBaseAI({
    prompt,
    intent,
    systemPrompt,
    history,
    stream: true, // ✅ Nuevo parámetro para indicar que queremos streaming
  });
}