import { askCoreAI } from '@/lib/ai/clients/askCore';
import type { AiIntent, ChatMessage } from '@/lib/ai/types';

// ⭐ NUEVO TIPO PARA EL ARCHIVO ADJUNTO (replicado de askSofia.ts o centralizado si es posible)
interface AttachedFile {
  base64: string;
  name: string;
  type: string;
}

// Definiciones de sobrecarga
// 1. Cuando stream es true, retorna ReadableStream
export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream: true;
  file?: AttachedFile; // ⭐ AÑADIDO EL PARÁMETRO OPCIONAL file
}): Promise<ReadableStream>;

// 2. Cuando stream es false (o no se especifica), retorna string
export async function askBaseAI(input: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: false;
  file?: AttachedFile; // ⭐ AÑADIDO EL PARÁMETRO OPCIONAL file
}): Promise<string>;

// Implementación de la función (debe ser compatible con todas las sobrecargas)
export async function askBaseAI({
  prompt,
  intent,
  systemPrompt,
  history = [],
  stream = false,
  file, // ⭐ DESESTRUCTURAMOS EL PARÁMETRO file
}: {
  prompt: string;
  intent: AiIntent;
  systemPrompt: string;
  history: ChatMessage[];
  stream?: boolean;
  file?: AttachedFile; // ⭐ TIPADO DEL PARÁMETRO file
}) {
  // ⭐ LÓGICA CLAVE: Usar 'gpt-4o' si hay un archivo, o 'gpt-4' / 'gpt-3.5-turbo' si no.
  // 'gpt-4o' es el modelo multimodal más reciente y recomendado de OpenAI.
  const model = file ? 'gpt-4o' : (intent.model === 'gpt-4' ? 'gpt-4' : 'gpt-3.5-turbo');

  // ⭐ Construcción de los mensajes multimodales
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: systemPrompt,
    },
    ...history,
    {
      role: 'user',
      content: file ? [ // Si hay un archivo, el content es un array
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: file.base64 } } // Usamos file.base64 como URL
      ] : prompt, // Si no hay archivo, el content es solo el texto del prompt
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