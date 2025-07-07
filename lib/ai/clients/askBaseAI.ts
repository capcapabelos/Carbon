// lib/ai/clients/askBaseAI.ts
import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';
import type { ChatCompletionTool } from 'openai/resources/chat/completions'; // ⭐ NUEVA IMPORTACIÓN

interface AttachedFile {
  base64: string;
  name: string;
  type: string;
}

// Definiciones de sobrecarga (ACTUALIZADAS)
export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream: true;
  file?: AttachedFile;
  tools?: ChatCompletionTool[]; // ⭐ NUEVO PARÁMETRO OPCIONAL
}): Promise<ReadableStream>;

export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: false;
  file?: AttachedFile;
  tools?: ChatCompletionTool[]; // ⭐ NUEVO PARÁMETRO OPCIONAL
}): Promise<string>;

export async function askBaseAI({
  prompt,
  intent,
  systemPrompt,
  history = [],
  stream = false,
  file,
  tools, // ⭐ ACEPTAR EL PARÁMETRO TOOLS
}: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: boolean;
  file?: AttachedFile;
  tools?: ChatCompletionTool[]; // ⭐ ACEPTAR EL PARÁMETRO TOOLS
}) {
  const model = file ? 'gpt-4o' : (intent.model === 'gpt-4' ? 'gpt-4' : 'gpt-3.5-turbo');
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: systemPrompt,
    },
    ...history,
    {
      role: 'user',
      content: file ? [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: file.base64 } }
      ] : prompt,
    },
  ];

  const desiredCompletionMaxTokens = 600;

  if (stream) {
    const result = await askCoreAI({
      messages,
      model,
      max_tokens: desiredCompletionMaxTokens,
      stream: true,
      tools, // ⭐ PASAR LAS HERRAMIENTAS A askCoreAI
    });
    return result;
  } else {
    const result = await askCoreAI({
      messages,
      model,
      max_tokens: desiredCompletionMaxTokens,
      stream: false,
      tools, // ⭐ PASAR LAS HERRAMIENTAS A askCoreAI
    });
    return result;
  }
}