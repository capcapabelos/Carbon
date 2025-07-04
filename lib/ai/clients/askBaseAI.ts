// lib/ai/clients/askBaseAI.ts

import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';

// Definiciones de sobrecarga
// 1. Cuando stream es true, retorna ReadableStream
export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream: true;
}): Promise<ReadableStream>;

// 2. Cuando stream es false (o no se especifica), retorna string
export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: false;
}): Promise<string>;

// Implementación de la función (debe ser compatible con todas las sobrecargas)
export async function askBaseAI({
  prompt,
  intent,
  systemPrompt,
  history = [],
  stream = false,
}: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: boolean;
}) {
  const isGpt4 = intent.model === 'gpt-4';
  const model = isGpt4 ? 'gpt-4' : 'gpt-3.5-turbo';

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: systemPrompt,
    },
    ...history,
    {
      role: 'user',
      content: prompt,
    },
  ];

  const desiredCompletionMaxTokens = 600;

  // askCoreAI ya está modificado para devolver ReadableStream si stream es true
  // y string si stream es false. La sobrecarga aquí ayuda a TypeScript a entenderlo.
  const result = await askCoreAI({
    messages,
    model,
    max_tokens: desiredCompletionMaxTokens,
    stream: stream,
  });

  return result;
}