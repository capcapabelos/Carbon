// lib/ai/clients/askThalia.ts
import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types'; // Asegúrate de importar AttachedFile
import { allAvailableTools } from '@/lib/ai/tools/availableTools'; // ✅ NECESARIO: Importar todas las herramientas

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
  files?: AttachedFile[] // ⭐ CAMBIO CLAVE: Ahora 'files' es un array opcional
): Promise<ReadableStream> { // Ahora devuelve un ReadableStream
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