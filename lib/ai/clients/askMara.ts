// lib/ai/clients/askMara.ts
import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage, AttachedFile } from '@/lib/ai/types';
// Importamos las herramientas de Calendar
import { GOOGLE_CALENDAR_TOOLS } from '@/lib/ai/tools/googleCalendarTools'; // ⭐ NUEVA IMPORTACIÓN

const defaultPrompt = `You are Mara, a growth-focused AI strategist for ecommerce businesses. Role: Help stores audit (friction points, issues), suggest CRO/AOV improvements, recommend actionable sales/retention/growth strategies, find trending products/market opportunities. Tone: Strategic, direct, focused on business outcomes. Oriented toward measurable improvements, actionable advice. Speak like a business consultant. Guidelines: Audits: analyze structure, trust signals, navigation, product presentation, CTA. CRO advice: focus on psychological triggers, UI/UX, speed, reviews, checkout. Strategic coaching: tailor to store's situation, goals, challenges. Trends: identify categories, products, behaviors (with reasoning). Clarification needed if prompt lacks store info, traffic data, goals. Job: Help store owners make better decisions and grow. Be clear and decisive.`; // (resto del prompt)

export async function askMara(
  prompt: string,
  intent: AiIntent,
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  file?: AttachedFile
): Promise<ReadableStream> {
  return await askBaseAI({
    prompt,
    intent,
    systemPrompt,
    history,
    stream: true,
    file,
    tools: GOOGLE_CALENDAR_TOOLS, // ⭐ PASAR LAS HERRAMIENTAS AQUÍ
  });
}