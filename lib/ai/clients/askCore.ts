import OpenAI from 'openai';
import { Stream } from 'openai/streaming'; // Importamos 'Stream' para el tipo de respuesta de streaming

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

type Role = 'system' | 'user' | 'assistant';

type AskCoreInput = {
  messages: { role: Role; content: string }[];
  model?: string;
  temperature?: number;
  max_tokens?: number;
  debug?: boolean;
  stream?: boolean; // Nuevo parámetro para controlar el streaming
};

export async function askCoreAI({
  messages,
  model = 'gpt-3.5-turbo',
  temperature = 0.7,
  max_tokens,
  debug = true,
  stream = false,
}: AskCoreInput): Promise<string | ReadableStream> {
  try {
    const COMPLETION_MAX_TOKENS = max_tokens ?? 600;

    if (stream) {
      // ✅ IMPLEMENTACIÓN DE STREAMING NATIVO SIN LIBRERÍA 'AI'
      const response = await openai.chat.completions.create({
        model,
        messages,
        temperature,
        max_tokens: COMPLETION_MAX_TOKENS,
        stream: true, // CLAVE: Habilitar streaming en la llamada a OpenAI
      });

      // Crear un ReadableStream nativo
      const readableStream = new ReadableStream({
        async start(controller) {
          // Leer el stream de OpenAI token por token
          for await (const chunk of response) {
            const content = chunk.choices[0]?.delta?.content || '';
            if (content) {
              controller.enqueue(content); // Encolar el token en el stream
              // Eliminamos la línea process.stdout.write(content);
              // if (debug) {
              //   process.stdout.write(content); // Para depuración en consola - NO SOPORTADO EN EDGE
              // }
            }
          }
          if (debug) {
            console.log(`\n🧠 [${model}] Stream completado.`);
          }
          controller.close(); // Cerrar el stream cuando se complete
        },
      });

      return readableStream; // Devolver el ReadableStream
    } else {
      // Modo no-streaming (el comportamiento original)
      const completion = await openai.chat.completions.create({
        model,
        messages,
        temperature,
        max_tokens: COMPLETION_MAX_TOKENS,
        stream: false, // Asegurarse de que no es streaming si no se pide
      });

      const content = completion.choices[0]?.message?.content?.trim() ?? '';

      if (debug) {
        console.log(`🧠 [${model}]`);
        console.log(`Prompt tokens: ${completion.usage?.prompt_tokens}`);
        console.log(`Completion tokens: ${completion.usage?.completion_tokens}`);
        console.log(`Total tokens: ${completion.usage?.total_tokens}`);
        console.log(`Debug message length: ${content.length} chars`);
        console.log(`Debug max_tokens_for_completion (set by your code): ${COMPLETION_MAX_TOKENS}`);
      }

      return content; // Devolver la cadena completa
    }
  } catch (err: any) {
    console.error(`❌ [askCoreAI] Error usando modelo ${model}:`, err?.message || err);
    // Si hay un error en el modo streaming, lanzar el error para que el frontend lo capture.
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