// lib/ai/clients/askCore.ts
import OpenAI from 'openai'; // ✅ NECESARIO: Importa la librería de OpenAI

// ✅ NECESARIO: Importa los tipos de datos relevantes para los mensajes y contenido
import type { Role, ContentPart, ChatMessage } from '@/lib/ai/types';

// ✅ NECESARIO: Inicializa el cliente de OpenAI globalmente en este módulo
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// ✅ NECESARIO: Define la interfaz para las Herramientas (Tools)
// Esta interfaz debe ser consistente con la definida en availableTools.ts
interface Tool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: object;
  };
}

// Definiciones de sobrecarga para askCoreAI (adaptadas para incluir 'tools')
// Permite que la función sea tipada correctamente si devuelve un ReadableStream o un string
export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream: true; // Cuando se pide streaming explícitamente
  tools?: Tool[]; // Herramientas opcionales
}): Promise<ReadableStream>;

export async function askCoreAI(input: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: false; // Cuando no se pide streaming, o se pide explícitamente false
  tools?: Tool[]; // Herramientas opcionales
}): Promise<string>;

// Implementación de la función principal askCoreAI
export async function askCoreAI({
  messages,
  model,
  max_tokens,
  stream = false, // Valor predeterminado para el streaming (puede ser anulado por la sobrecarga)
  tools, // Array de herramientas disponibles para el LLM
}: {
  messages: ChatMessage[];
  model: string;
  max_tokens: number;
  stream?: boolean;
  tools?: Tool[];
}) {
  try {
    const COMPLETION_MAX_TOKENS = max_tokens ?? 600; // Define el límite de tokens para la respuesta

    // Prepara los mensajes para la API de OpenAI
    const openaiMessages = messages.map(msg => {
      // Convierte el contenido del mensaje a un array de ContentPart si no lo es ya (para multimodal)
      const content = Array.isArray(msg.content)
        ? msg.content
        : [{ type: 'text', text: msg.content }];

      return {
        role: msg.role, // Rol del mensaje (system, user, assistant, tool)
        content: content, // Contenido multimodal o de texto
      };
    });

    const baseCompletionParams: OpenAI.Chat.Completions.ChatCompletionCreateParams = { // Usa CreateChatCompletionRequest directamente
      model: model, // Modelo de LLM a usar (ej. gpt-4o, gpt-3.5-turbo)
      messages: openaiMessages as any, // Los mensajes del historial y el actual
      temperature: 0.7, // Creatividad de la respuesta
      max_tokens: COMPLETION_MAX_TOKENS, // Límite de tokens de la respuesta
      // Añade las herramientas y la opción 'tool_choice' si hay herramientas disponibles
      ...(tools && tools.length > 0 && {
        tools: tools,
        tool_choice: "auto", // Permite al modelo decidir si usar una herramienta
      }),
    };

    // Paso 1: Realiza una llamada inicial al LLM para ver si sugiere una herramienta.
    // Esta llamada debe ser NO-STREAM para que 'tool_calls' esté disponible inmediatamente.
    const initialNonStreamingCompletion = await openai.chat.completions.create({
      ...baseCompletionParams,
      stream: false, // Forzamos no streaming para la primera llamada para detectar tool_calls
    });

    // Extrae las llamadas a herramientas que el LLM ha sugerido
    const toolCalls = initialNonStreamingCompletion.choices[0].message.tool_calls;

    if (toolCalls && toolCalls.length > 0) {
      // Si el modelo ha sugerido usar una o más herramientas
      console.log("⚙️ El modelo sugiere llamar a herramientas:", toolCalls);
      
      const toolCallResponses = []; // Array para almacenar las respuestas de las llamadas a herramientas
      for (const toolCall of toolCalls) {
        const functionName = toolCall.function.name; // Nombre de la función sugerida
        // Parsea los argumentos de la función del LLM (vienen como string JSON)
        const functionArgs = toolCall.function.arguments ? JSON.parse(toolCall.function.arguments) : {};

        console.log(`➡️ Intentando ejecutar la función: ${functionName} con argumentos:`, functionArgs);

        let toolResult: any; // Variable para almacenar el resultado de la ejecución de la herramienta
        try {
          // 🚨🚨🚨 AQUÍ ES DONDE SE AÑADIRÁ LA LÓGICA REAL PARA CADA FUNCIÓN DE TU API 🚨🚨🚨
          // Por ahora, usamos las simulaciones de conexión que ya hemos configurado.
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
            // ✅ FUTURO: Añade más casos aquí para tus funciones de API REALES
            // case "createShopifyProduct":
            //   const shopifyClient = new ShopifyAPIClient(userId, supabaseAdmin); // Necesitarás pasar userId
            //   toolResult = await shopifyClient.createProduct(functionArgs.title, functionArgs.price);
            //   break;
            default:
              toolResult = { status: "error", message: `Función de herramienta no reconocida: ${functionName}.` };
              break;
          }
          console.log(`Resultado simulado de la función ${functionName}:`, toolResult);

        } catch (apiError: any) {
          console.error(`❌ Error al ejecutar la API para ${functionName}:`, apiError);
          toolResult = { status: "error", message: `Error interno al intentar ejecutar la acción '${functionName}': ${apiError.message || 'Error desconocido'}` };
        }

        // Formatea la respuesta de la herramienta para enviarla de nuevo al LLM
        toolCallResponses.push({
          tool_call_id: toolCall.id, // ID de la llamada a la herramienta
          role: "tool", // Rol "tool" indica que es una respuesta de herramienta
          name: functionName, // Nombre de la herramienta ejecutada
          content: JSON.stringify(toolResult), // El resultado DEBE ser un string JSON
        });
      }

      // Paso 2: Realiza la segunda llamada al LLM con el resultado de la herramienta.
      // Esta llamada PUEDE ser streameada si el 'stream' original era true.
      const secondResponseMessages = [
        ...openaiMessages, // Incluye el historial de la conversación hasta la solicitud de la herramienta
        initialNonStreamingCompletion.choices[0].message, // El mensaje del LLM que solicitó la herramienta
        ...toolCallResponses, // Las respuestas de las herramientas ejecutadas
      ];

      const secondCompletion = await openai.chat.completions.create({
        model: model, // Usa el mismo modelo
        messages: secondResponseMessages as any, // El historial actualizado
        temperature: 0.7,
        max_tokens: COMPLETION_MAX_TOKENS,
        stream: stream, // ✅ Aquí se usa el valor ORIGINAL de 'stream' que viene de askBaseAI
      });

      if (stream) {
        // Si se pidió streaming, devuelve el ReadableStream de esta segunda llamada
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
        // Si no se pidió streaming, devuelve el string final de esta segunda llamada
        const finalContent = secondCompletion.choices[0]?.message?.content?.trim() ?? '';
        console.log("✅ Respuesta final del LLM después de la herramienta (NO streameada):", finalContent);
        return finalContent;
      }

    } else {
      // ⭐ CASO: El modelo NO sugirió ninguna herramienta en la primera llamada. ⭐
      // En este caso, la 'initialNonStreamingCompletion' ya contiene la respuesta.
      // Si el parámetro 'stream' original era true, debemos devolver un stream.
      // Si 'stream' era false, devolvemos el string directamente.

      if (stream) {
        // Si se pidió streaming, y no hubo tool_calls, ahora hacemos una llamada streameada
        // para la respuesta principal.
        console.log("No se sugiere herramienta. Generando respuesta streameada principal...");
        const finalStreamingCompletion = await openai.chat.completions.create({
          ...baseCompletionParams, // Usamos los mismos parámetros iniciales
          stream: true, // Forzamos streaming para la respuesta final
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
        // Si no se pidió streaming y no hubo tool_calls, devolvemos el contenido de la primera llamada
        const content = initialNonStreamingCompletion.choices[0]?.message?.content?.trim() ?? '';
        console.log("✅ Respuesta normal del LLM (NO streameada):", content);
        return content;
      }
    }
  } catch (err: any) {
    // Manejo de errores general para cualquier fallo en la comunicación con OpenAI
    console.error(`❌ [askCoreAI] Error usando modelo ${model}:`, err?.message || err);
    // Devuelve un stream de error o un string de error dependiendo de si se esperaba stream
    return new ReadableStream({ // Siempre devuelve un ReadableStream de error para consistencia
      start(controller) {
        controller.enqueue(`Lo siento, ocurrió un error al procesar tu solicitud: ${err?.message || 'Error desconocido'}`);
        controller.close();
      },
    });
  }
}