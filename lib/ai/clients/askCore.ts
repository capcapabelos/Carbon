import OpenAI from 'openai';

// ⭐ ESTA LÍNEA DE IMPORTACIÓN HA SIDO ELIMINADA:

// import { OpenAIStream, StreamingTextResponse } from 'ai';



// Importamos los tipos desde tu archivo centralizado (lib/ai/types.ts)

// Asegúrate de que lib/ai/types.ts tenga las definiciones correctas para Role, ContentPart y ChatMessage

import type { Role, ContentPart, ChatMessage } from '@/lib/ai/types';



// Inicializa el cliente de OpenAI.

// Asegúrate de que OPENAI_API_KEY esté configurada en tus variables de entorno.

const openai = new OpenAI({

  apiKey: process.env.OPENAI_API_KEY,

});



// Definiciones de sobrecarga para askCoreAI

// 1. Cuando stream es true, retorna ReadableStream

export async function askCoreAI(input: {

  messages: ChatMessage[];

  model: string;

  max_tokens: number;

  stream: true;

}): Promise<ReadableStream>;



// 2. Cuando stream es false (o no se especifica), retorna string

export async function askCoreAI(input: {

  messages: ChatMessage[];

  model: string;

  max_tokens: number;

  stream?: false;

}): Promise<string>;



// Implementación de la función (debe ser compatible con todas las sobrecargas)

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

      const content = Array.isArray(msg.content)

        ? msg.content

        : [{ type: 'text', text: msg.content }];



      return {

        role: msg.role,

        content: content,

      };

    });



    if (stream) {

      const response = await openai.chat.completions.create({

        model: model,

        messages: openaiMessages as any, // Seguimos con 'any' temporalmente por la tipificación de OpenAI

        temperature: 0.7,

        max_tokens: COMPLETION_MAX_TOKENS,

        stream: true, // Habilitar streaming

      });



      // Crear un ReadableStream nativo, como lo tenías originalmente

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



      return readableStream; // Devolver el ReadableStream nativo



    } else {

      // Modo no-streaming

      const completion = await openai.chat.completions.create({

        model: model,

        messages: openaiMessages as any, // Seguimos con 'any' temporalmente

        temperature: 0.7,

        max_tokens: COMPLETION_MAX_TOKENS,

        stream: false,

      });



      const content = completion.choices[0]?.message?.content?.trim() ?? '';

      return content; // Devolver la cadena completa

    }

  } catch (err: any) {

    console.error(`❌ [askCoreAI] Error usando modelo ${model}:`, err?.message || err);

    // Si hay un error, maneja la respuesta del stream o el retorno de la cadena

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