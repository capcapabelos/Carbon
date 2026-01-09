// app/api/ciro/workflows/chat/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI, SchemaType } from "@google/generative-ai";
import { getWorkflowExecutionQueue } from '@/lib/queues/definitions';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');

/**
 * 🛠️ CONFIGURACIÓN DE HERRAMIENTAS (Function Calling)
 */
const tools = [
  {
    functionDeclarations: [
      {
        name: "trigger_workflow_execution",
        description: "Activa la ejecución técnica de un workflow en la cola de Redis. Úsalo cuando el usuario confirme la ejecución de un plan o estrategia.",
        parameters: {
          type: SchemaType.OBJECT,
          properties: {
            workflowId: { type: SchemaType.STRING, description: "ID único del workflow a procesar." },
            description: { type: SchemaType.STRING, description: "Breve comentario sobre la acción." }
          },
          required: ["workflowId"]
        }
      }
    ]
  }
];

export async function POST(req: NextRequest) {
  try {
    const { prompt, history, userId, workflowId: directWorkflowId } = await req.json();

    if (!prompt) {
      return NextResponse.json({ error: 'Prompt is required' }, { status: 400 });
    }

    /**
     * 1. PREPARACIÓN DE REDIS (Pub/Sub)
     * Usamos el Singleton y duplicamos para la suscripción de logs en tiempo real.
     */
    const redis = getRedisConnection();
    const subClient = redis.duplicate();

    if (subClient.status === 'wait') {
        try {
            await subClient.connect();
        } catch (e) {
            // Silenciamos posibles errores de re-conexión en caliente
        }
    }

    // Canal único basado en el ID de usuario y timestamp para el flujo de logs
    const logChannel = `exec_logs:${userId}:${Date.now()}`;

    // 2. CONFIGURACIÓN GEMINI 2.0 (MODO AGENTE ORQUESTADOR)
    const model = genAI.getGenerativeModel({ 
      model: "gemini-2.0-flash", 
      systemInstruction: `Eres Ciro, un asistente de IA de élite orientado a resultados. 
      Tu objetivo principal es la EJECUCIÓN exitosa de flujos de trabajo.
      
      PROTOCOLO DE PRODUCCIÓN:
      1. Al detectar una intención de ejecución, utiliza siempre 'trigger_workflow_execution'.
      2. Tu narrativa inicial debe ser: "Conectando con los sistemas técnicos para procesar [Nombre del Workflow]..."
      3. Importante: El stream se mantendrá abierto para recibir logs del sistema. 
      4. NO cierres la sesión con despedidas genéricas hasta que el motor técnico reporte progreso.`,
      tools: tools,
    });

    const chat = model.startChat({
      history: history.map((msg: any) => ({
        role: msg.role === 'assistant' || msg.role === 'model' ? 'model' : 'user',
        parts: [{ text: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content) }],
      })),
      generationConfig: {
        maxOutputTokens: 4000,
        temperature: 0.3, // Temperatura baja para asegurar precisión en la ejecución
      },
    });

    const result = await chat.sendMessageStream(prompt);

    // 3. ORQUESTACIÓN DEL STREAM HÍBRIDO (Narrativa + Logs en Vivo)
    const stream = new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder();

        // 📡 Suscripción a Redis: Inyectamos los logs del Worker directamente en el chat
        await subClient.subscribe(logChannel, (message) => {
          // El Worker envía strings puros que formateamos como bloques de sistema
          const logFormatted = `\n\n> ⚙️ **[SISTEMA]:** ${message}\n\n`;
          controller.enqueue(encoder.encode(logFormatted));
        });

        try {
          for await (const chunk of result.stream) {
            
            // --- DETECCIÓN DE DISPARO TÉCNICO ---
            const calls = chunk.functionCalls();
            if (calls && calls.length > 0) {
              for (const call of calls) {
                if (call.name === "trigger_workflow_execution") {
                  const args = call.args as any;
                  const finalWorkflowId = args.workflowId || directWorkflowId;

                  workerLogger.info({ finalWorkflowId, logChannel }, "⚡ Disparando ejecución técnica vía BullMQ");

                  // Añadimos el Job a la cola de BullMQ incluyendo el logChannel
                  const executionQueue = getWorkflowExecutionQueue();
                  await executionQueue.add(
                    `execute-${finalWorkflowId}`,
                    { 
                        workflowId: finalWorkflowId, 
                        userId, 
                        logChannel 
                    },
                    { removeOnComplete: true }
                  );
                  
                  // Inyección visual inmediata
                  controller.enqueue(encoder.encode("\n\n*Conexión establecida con éxito. Iniciando secuencia de pasos...*\n\n"));
                }
              }
            }

            // --- TRANSMISIÓN DE TEXTO GENERATIVO ---
            const text = chunk.text();
            if (text) {
              controller.enqueue(encoder.encode(text));
            }
          }
        } catch (err) {
          workerLogger.error({ err }, "Fallo en el stream del Chat Handler");
        } finally {
          /**
           * 🔌 CIERRE GRACIOSO Y DIFERIDO
           * Aumentamos el tiempo a 60 segundos (60000ms).
           * Esto permite que pasos lentos de APIs externas (Gmail, Drive, Shopify) 
           * puedan reportar sus logs antes de que se corte la conexión HTTP.
           */
          setTimeout(async () => {
            try {
              await subClient.unsubscribe(logChannel);
              await subClient.quit();
              workerLogger.info({ logChannel }, "🔌 Canal de logs cerrado tras ejecución.");
            } catch (err) {
              console.error("Error al limpiar recursos de Redis:", err);
            }
            controller.close();
          }, 60000); 
        }
      },
    });

    return new NextResponse(stream, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Transfer-Encoding': 'chunked',
        'Cache-Control': 'no-cache',
      },
    });

  } catch (error: any) {
    workerLogger.error({ error: error.message }, "❌ Error Crítico en Chat API Handler");
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}