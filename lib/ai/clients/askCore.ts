// lib/ai/clients/askCore.ts
import OpenAI from 'openai';
import type { Role, ContentPart, ChatMessage } from '@/lib/ai/types';
// Importamos el tipo ChatCompletionTool
import type { ChatCompletionTool } from 'openai/resources/chat/completions'; // ⭐ NUEVA IMPORTACIÓN

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// Definiciones de sobrecarga para askCoreAI (ACTUALIZADAS)
export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream: true;
  tools?: ChatCompletionTool[]; // ⭐ NUEVO PARÁMETRO OPCIONAL
}): Promise<ReadableStream>;

export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: false;
  tools?: ChatCompletionTool[]; // ⭐ NUEVO PARÁMETRO OPCIONAL
}): Promise<string>;

export async function askCoreAI({
  messages,
  model,
  max_tokens,
  stream = false,
  tools, // ⭐ ACEPTAR EL PARÁMETRO TOOLS
}: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: boolean;
  tools?: ChatCompletionTool[]; // ⭐ ACEPTAR EL PARÁMETRO TOOLS
}) {
  try {
    const COMPLETION_MAX_TOKENS = max_tokens ?? 600;

    const openaiMessages = messages.map(msg => {
      const content = Array.isArray(msg.content)
        ? msg.content
        : [{ type: 'text', text: msg.content }];

      return {
        role: msg.role,
        content: content,
      };
    });

    const commonParams = {
      model: model,
      messages: openaiMessages as any,
      temperature: 0.7,
      max_tokens: COMPLETION_MAX_TOKENS,
      tools: tools, // ⭐ PASAR LAS HERRAMIENTAS A LA API DE OPENAI
      tool_choice: tools && tools.length > 0 ? "auto" : undefined, // ⭐ INDICA AL LLM QUE USE HERRAMIENTAS SI ESTÁN DISPONIBLES
    };

    if (stream) {
      const response = await openai.chat.completions.create({
        ...commonParams,
        stream: true,
      });

      const readableStream = new ReadableStream({
        async start(controller) {
          for await (const chunk of response) {
            // Aquí es donde la lógica de tool_calls se volverá más compleja en un stream
            // Por ahora, solo pasamos el contenido de texto.
            // En un paso posterior, revisaremos cómo manejar tool_calls en streaming.
            const content = chunk.choices[0]?.delta?.content || '';
            // const toolCalls = chunk.choices[0]?.delta?.tool_calls; // Podrías capturar esto aquí

            if (content) {
              controller.enqueue(content);
            }
            // Si hay toolCalls, tendrías que procesarlos y quizás emitir un JSON especial
            // para que el frontend o el siguiente paso del backend los detecte.
            // Por simplicidad inicial, asumimos que la herramienta se ejecutará en una sub-llamada.
          }
          controller.close();
        },
      });

      return readableStream;

    } else {
      const completion = await openai.chat.completions.create({
        ...commonParams,
        stream: false,
      });

      // En modo no-streaming, la respuesta puede contener tool_calls directamente
      if (completion.choices[0]?.message?.tool_calls) {
        // Este es el punto clave: el LLM decidió hacer una tool_call
        console.log("🛠️ askCoreAI: Tool call detected in non-streaming mode:", completion.choices[0].message.tool_calls);
        // Por ahora, devolveremos un objeto que indique la tool_call.
        // Más adelante, aquí es donde el backend ejecutará la herramienta.
        return JSON.stringify({ tool_calls: completion.choices[0].message.tool_calls });
      }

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