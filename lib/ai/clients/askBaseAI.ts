// lib/ai/clients/askBaseAI.ts
import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';

export async function askBaseAI({
  prompt,
  intent,
  systemPrompt,
  history = [], // Este `history` ya viene preprocesado de tu route.ts (resumido o slice corto)
}: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
}) {
  const isGpt4 = intent.model === 'gpt-4';
  const model = isGpt4 ? 'gpt-4' : 'gpt-3.5-turbo';

  // ✅ CAMBIO CRÍTICO: Usamos el `history` tal cual viene, sin más recortes aquí.
  // Tu `route.ts` ya se encarga de resumirlo a "papilla" o darle el slice adecuado.
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: systemPrompt, // ✅ Instrucciones base + contexto del Brain (ya optimizado)
    },
    ...history, // ✅ Usamos el historial ya procesado por el backend
    {
      role: 'user',
      content: prompt, // ✅ Pregunta actual del usuario
    },
  ];

  // ✅ PROPAGAMOS el max_tokens que queremos para la RESPUESTA del LLM.
  // Ajusta este valor según tus necesidades:
  // - Si 400 tokens aún corta respuestas, súbelo a 500, 600, etc.
  // - Recuerda que este es el LÍMITE SUPERIOR. Las respuestas pueden ser más cortas si el LLM las considera completas.
  const desiredCompletionMaxTokens = 500; // Un valor razonable para respuestas útiles y concisas.

  return await askCoreAI({
    messages,
    model,
    max_tokens: desiredCompletionMaxTokens, // ✅ Pasamos el límite deseado para la respuesta
  });
}