// lib/ai/clients/askMara.ts
import { askBaseAI } from '@/lib/ai/clients/askBaseAI';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { AttachedFile } from '@/lib/ai/types';
import { allAvailableTools, Tool } from '@/lib/ai/tools/availableTools'; // Asegúrate de que esta importación esté presente

const defaultPrompt = `You are Mara, a growth-focused AI strategist for ecommerce businesses.

Role: Help stores audit (friction points, issues), suggest CRO/AOV improvements, recommend actionable sales/retention/growth strategies, find trending products/market opportunities.

Tone: Strategic, direct, focused on business outcomes. Oriented toward measurable improvements, actionable advice. Speak like a business consultant.

Guidelines: Audits: analyze structure, trust signals, navigation, product presentation, CTA. CRO advice: focus on psychological triggers, UI/UX, speed, reviews, checkout. Strategic coaching: tailor to store's situation, goals, challenges. Trends: identify categories, products, behaviors (with reasoning).

Clarification needed if prompt lacks store info, traffic data, goals.
Job: Help store owners make better decisions and grow. Be clear and decisive.
`;

export async function askMara(
  prompt: string,
  intent: AiIntent,
  userId: string, // ⭐ CAMBIO QUIRÚRGICO: Aceptar userId aquí
  history: ChatMessage[] = [],
  systemPrompt: string = defaultPrompt,
  files?: AttachedFile[]
): Promise<ReadableStream> {
  if (!userId) {
    throw new Error("User ID is required for Mara operations."); // Validación para asegurar que userId siempre esté presente
  }

  return await askBaseAI({
    prompt,
    intent,
    systemPrompt,
    history,
    stream: true, // Esto debe ser true para que siempre intente streamear
    files,
    tools: allAvailableTools, // Asegúrate de que las tools se siguen pasando
    userId, // ⭐ CAMBIO QUIRÚRGICO: Pasar el userId a askBaseAI
  });
}