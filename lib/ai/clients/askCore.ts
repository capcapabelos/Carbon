import OpenAI from 'openai';

import type { Role, ContentPart, ChatMessage } from '@/lib/ai/types';

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// Definiciones de sobrecarga para askCoreAI
export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream: true;
}): Promise<ReadableStream>;

export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: false;
}): Promise<string>;

// Implementación de la función
export async function askCoreAI({
  messages,
  model,
  max_tokens,
  stream = false,
}: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: boolean;
}) {
  try {
    const COMPLETION_MAX_TOKENS = max_tokens ?? 600;

    // La estructura de 'messages' para la API de OpenAI se mantiene:
    // Transforma ChatMessage[] a un formato compatible con la API de OpenAI.
    // 'content' puede ser una cadena de texto o un array de objetos de contenido (para texto, imágenes, etc.).
    const openaiMessages = messages.map(msg => {
      // Si msg.content ya es un array de ContentPart (como lo será ahora con imágenes), úsalo directamente.
      // Si es un string, conviértelo a [{ type: 'text', text: msg.content }].
      const content = Array.isArray(msg.content)
        ? msg.content
        : [{ type: 'text', text: msg.content }];

      return {
        role: msg.role,
        content: content, // Esto ahora contendrá los objetos {type: 'image_url', image_url: {url: 'data:...'}}
      };
    });

    if (stream) {
      const response = await openai.chat.completions.create({
        model: model,
        messages: openaiMessages as any, // Cast a 'any' temporalmente
        temperature: 0.7,
        max_tokens: COMPLETION_MAX_TOKENS,
        stream: true, // Habilitar streaming
      });

      const readableStream = new ReadableStream({
        async start(controller) {
          for await (const chunk of response) {
            const content = chunk.choices[0]?.delta?.content || '';
            if (content) {
              controller.enqueue(content);
            }
          }
          controller.close();
        },
      });

      return readableStream;

    } else {
      const completion = await openai.chat.completions.create({
        model: model,
        messages: openaiMessages as any, // Cast a 'any' temporalmente
        temperature: 0.7,
        max_tokens: COMPLETION_MAX_TOKENS,
        stream: false,
      });

      const content = completion.choices[0]?.message?.content?.trim() ?? '';
      return content;
    }
  } catch (err: any) {
    console.error(`❌ [askCoreAI] Error usando modelo ${model}:`, err?.message || err);
    if (stream) {
      return new ReadableStream({
        start(controller) {
          controller.enqueue(`Lo siento, ocurrió un error al procesar tu solicitud: ${err?.message || 'Error desconocido'}`);
          controller.close();
        },
      });
    } else {
      return 'Lo siento, ocurrió un error al procesar tu solicitud.';
    }
  }
}