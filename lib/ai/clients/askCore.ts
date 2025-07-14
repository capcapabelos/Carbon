// lib/ai/clients/askCore.ts
import OpenAI from 'openai'; // Importa la librería de OpenAI

// Importa los tipos de datos relevantes para los mensajes y contenido
import type { Role, ContentPart, ChatMessage } from '@/lib/ai/types';
// ✅ IMPORTACIÓN CLAVE: Importa la interfaz Tool desde su fuente única de verdad
import type { Tool } from '@/lib/ai/tools/availableTools'; 

// Inicializa el cliente de OpenAI globalmente en este módulo
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// NO DEFINIR interface Tool {} AQUÍ. DEBE SER IMPORTADA.

// Definiciones de sobrecarga para askCoreAI (adaptadas para incluir 'tools')
export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream: true;
  tools?: Tool[];
}): Promise<ReadableStream>;

export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: false;
  tools?: Tool[];
}): Promise<string>;

// Implementación de la función principal askCoreAI
export async function askCoreAI({
  messages,
  model,
  max_tokens,
  stream = false,
  tools,
}: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: boolean;
  tools?: Tool[];
}) {
  try {
    const COMPLETION_MAX_TOKENS = max_tokens ?? 600;

    // Prepara los mensajes para la API de OpenAI
    const openaiMessages = messages.map(msg => {
      const content = Array.isArray(msg.content)
        ? msg.content
        : [{ type: 'text', text: msg.content }];

      return {
        role: msg.role,
        content: content,
      };
    });

    const baseCompletionParams: OpenAI.Chat.Completions.ChatCompletionCreateParams = {
      model: model,
      messages: openaiMessages as any,
      temperature: 0.7,
      max_tokens: COMPLETION_MAX_TOKENS,
      ...(tools && tools.length > 0 && {
        tools: tools,
        tool_choice: "auto",
      }),
    };

    // Paso 1: Realiza una llamada inicial al LLM para ver si sugiere una herramienta.
    // Esta llamada debe ser NO-STREAM para que 'tool_calls' esté disponible inmediatamente.
    const initialNonStreamingCompletion = await openai.chat.completions.create({
      ...baseCompletionParams,
      stream: false, // Forzamos no streaming para la primera llamada para detectar tool_calls
    });

    const toolCalls = initialNonStreamingCompletion.choices[0].message.tool_calls;

    if (toolCalls && toolCalls.length > 0) {
      // Si el modelo ha sugerido usar una o más herramientas
      console.log("⚙️ El modelo sugiere llamar a herramientas:", toolCalls);
      
      const toolCallResponses = [];
      for (const toolCall of toolCalls) {
        const functionName = toolCall.function.name;
        const functionArgs = toolCall.function.arguments ? JSON.parse(toolCall.function.arguments) : {};

        console.log(`➡️ Intentando ejecutar la función: ${functionName} con argumentos:`, functionArgs);

        let toolResult: any;
        try {
          // 🚨 TU LÓGICA DE SIMULACIÓN (O REAL) DE API VA AQUÍ 🚨
          switch (functionName) {
            case "checkNotionConnection":
              toolResult = { status: "success", message: "Conexión simulada con Notion activa. ¡Listo para interactuar!" };
              break;
            case "checkShopifyConnection":
              toolResult = { status: "success", message: "Conexión simulada con Shopify activa. ¡Listo para ayudarte con tu tienda!" };
              break;
            case "checkInstagramConnection":
              toolResult = { status: "success", message: "Conexión simulada con Instagram activa. ¡Listo para explorar tu presencia!" };
              break;
            case "checkFacebookConnection":
              toolResult = { status: "success", message: "Conexión simulada con Facebook activa. ¡Listo para gestionar páginas o anuncios!" };
              break;
            case "checkGoogleDriveConnection":
              toolResult = { status: "success", message: "Conexión simulada con Google Drive activa. ¡Listo para organizar tus archivos!" };
              break;
            case "checkGoogleCalendarConnection":
              toolResult = { status: "success", message: "Conexión simulada con Google Calendar activa. ¡Listo para planificar tus eventos!" };
              break;
            case "checkGmailConnection":
              toolResult = { status: "success", message: "Conexión simulada con Gmail activa. ¡Listo para ayudarte con tu correo!" };
              break;
            case "checkLinkedInConnection":
              toolResult = { status: "success", message: "Conexión simulada con LinkedIn activa. ¡Listo para explorar tu red profesional!" };
              break;
            // FUTURO: Añade más casos aquí para tus funciones de API REALES
            default:
              toolResult = { status: "error", message: `Función de herramienta no reconocida: ${functionName}.` };
              break;
          }
          console.log(`Resultado simulado de la función ${functionName}:`, toolResult);

        } catch (apiError: any) {
          console.error(`❌ Error al ejecutar la API para ${functionName}:`, apiError);
          toolResult = { status: "error", message: `Error interno al intentar ejecutar la acción '${functionName}': ${apiError.message || 'Error desconocido'}` };
        }

        toolCallResponses.push({
          tool_call_id: toolCall.id,
          role: "tool",
          name: functionName,
          content: JSON.stringify(toolResult),
        });
      }

      // Paso 2: Realiza la segunda llamada al LLM con el resultado de la herramienta.
      const secondResponseMessages = [
        ...openaiMessages,
        initialNonStreamingCompletion.choices[0].message,
        ...toolCallResponses,
      ];

      console.log("Enviando segunda solicitud al LLM con los resultados de la herramienta...");
      const secondCompletion = await openai.chat.completions.create({
        model: model,
        messages: secondResponseMessages as any,
        temperature: 0.7,
        max_tokens: COMPLETION_MAX_TOKENS,
        stream: stream, // Aquí se usa el valor ORIGINAL de 'stream' que viene de askBaseAI
      });

      if (stream) {
        const readableStream = new ReadableStream({
          async start(controller) {
            for await (const chunk of secondCompletion) {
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
        const finalContent = secondCompletion.choices[0]?.message?.content?.trim() ?? '';
        console.log("✅ Respuesta final del LLM después de la herramienta (NO streameada):", finalContent);
        return finalContent;
      }

    } else {
      // CASO: El modelo NO sugirió ninguna herramienta en la primera llamada.
      // Si el parámetro 'stream' original era true, debemos devolver un stream.
      // Si 'stream' era false, devolvemos el string directamente.

      if (stream) {
        // Si se pidió streaming, y no hubo tool_calls, ahora hacemos una llamada streameada
        // para la respuesta principal.
        console.log("No se sugiere herramienta. Generando respuesta streameada principal...");
        const finalStreamingCompletion = await openai.chat.completions.create({
          ...baseCompletionParams,
          stream: true,
        });

        const readableStream = new ReadableStream({
          async start(controller) {
            for await (const chunk of finalStreamingCompletion) {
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
        const content = initialNonStreamingCompletion.choices[0]?.message?.content?.trim() ?? '';
        console.log("✅ Respuesta normal del LLM (NO streameada):", content);
        return content;
      }
    }
  } catch (err: any) {
    console.error(`❌ [askCoreAI] Error usando modelo ${model}:`, err?.message || err);
    return new ReadableStream({
      start(controller) {
        controller.enqueue(`Lo siento, ocurrió un error al procesar tu solicitud: ${err?.message || 'Error desconocido'}`);
        controller.close();
      },
    });
  }
}